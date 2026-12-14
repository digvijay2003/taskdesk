// Website logins one item per approval, the Mac's end (Mac mode, used by macagent.ts; itemlogins.ts has the idea,
// itemsonmac.ts the server's end). This Mac is the only reader and writer of the person's item vaults:
// - its tokens: one read+write 1Password service account per vault, in the login Keychain (the logins helper's
//   token-put/token-get; ~/.taskdesk/logins-tokens.json only lists the vaults), written by
//   `scripts/logins-setup.ts --item`. They never leave this Mac.
// - sync: every SYNC_MS (and after a change) the vaults' lists (title, URLs, username, a card's last 4; no secrets)
//   go to the server, so agents can name what they need. No secret ever goes along: the iPhone reads 1Password itself
//   (its own tokens, the same SDK code, ios/Taskdesk/OnePassword.swift).
// - 1Password through the official SDK (vaultsdk.ts + vaultops.cjs, the code the iPhone runs too), no `op` here.
// - live reads and changes: only for a request the iPhone signed (Face ID; checked here with the trusted key and this
//   Mac's clock, each signature once) or that the person approved here with Touch ID (the helper's "confirm").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { type ItemChange, type ReleaseItem, changeLines, cleanChange, readChange, readRelease, sameItem } from './itemlogins.ts';
import { hostMatch, siteOf } from './sitelogins.ts';
import { type CardMeta, type CardSecrets, type ItemMeta, type ItemSecrets, slugOf } from './onepass.ts';
import * as vs from './vaultsdk.ts';
import { PAUSE_MS, limited, offline } from './vaulterrors.ts';
import { trustedPhoneKey } from './macguardmac.ts';
import { aadFor, seal } from './sealed.ts';
import { checkSigned } from './macguardsig.ts';
import { loginsHelperPath, loginsKeyFile } from './loginsmac.ts';
import { spawn } from 'node:child_process';

export const tokensFile = () => process.env.TASKDESK_LOGINS_TOKENS || path.join(os.homedir(), '.taskdesk', 'logins-tokens.json');
/** What this Mac already read and sent (per item its version and list entry; no secrets), kept across restarts: a
 *  restart must not read a whole vault again (family accounts allow 1,000 reads a day). */
export const seenFile = () => process.env.TASKDESK_LOGINS_SEEN || path.join(os.homedir(), '.taskdesk', 'logins-seen.json');
export const SYNC_MS = 3 * 60_000;
/** 1Password's family accounts allow service accounts only 1,000 reads a day (business: 50,000), so their vaults
 *  sync once an hour; business vaults every SYNC_MS. A rate limit pauses that vault for an hour. */
export const FAMILY_SYNC_MS = 60 * 60_000;
const isFamily = (account: string) => /(^|\.)my\.1password\.(com|eu|ca)$/i.test(account);
const lastSync = new Map<string, number>();
/** Since when 1Password has not been reachable (null: it was at the last try). One log line per such stretch. */
let offlineSince: number | null = null;
const pausedUntil = new Map<string, number>();
/** A 1Password rate limit on a vault: no read of it (sync, a request's items) for an hour. Kept in the sync record, so
 *  a restart of the service (every update) does not start reading again at once and keep the limit going. */
function pause(slug: string) {
  pausedUntil.set(slug, Date.now() + PAUSE_MS);
  try {
    saveSeen();
  } catch {
    // only the record
  }
}
const pausedNote = (name: string, slug: string) => `${name}: 1Password rate limit: no reads until ${new Date(pausedUntil.get(slug) ?? 0).toTimeString().slice(0, 5)}`;

// The file lists the vaults (name, 1Password account); each token is in the login Keychain, where only the logins
// helper reads it without asking (native/loginskey.swift token-get). A command an agent runs on this Mac would get
// the Keychain's own prompt instead.
/** role item: synced to the server (one item per approval); free: the server reads it with its own read-only token,
 *  this Mac only makes the changes the person approves. */
/** `name`: as it was set up (its slug and Keychain entry come from it, so it never changes); `title`: the vault's name
 *  in 1Password now, when it was renamed there (read by the sync, sent to the server, accepted in signed texts). */
/** `addedAt`: when the setup put its token here (this computer's time; missing on setups from before): a vault the
 *  person removed afterwards is forgotten here (items-forget), one set up again since stays. */
type VaultRef = { name: string; account: string; role?: 'item' | 'free'; title?: string; addedAt?: number };
type VaultToken = VaultRef & { token: string };
type Saved = { vaults: VaultRef[] };
function loadVaults(): Saved {
  try {
    const v = JSON.parse(fs.readFileSync(tokensFile(), 'utf8')) as Saved;
    return { vaults: Array.isArray(v.vaults) ? v.vaults.filter((x) => typeof x?.name === 'string').map((x) => ({ name: x.name, account: String(x.account ?? ''), role: x.role === 'free' ? ('free' as const) : ('item' as const), ...(typeof x.title === 'string' && x.title && x.title !== x.name ? { title: x.title.slice(0, 100) } : {}), ...(typeof x.addedAt === 'number' ? { addedAt: x.addedAt } : {}) })) : [] };
  } catch {
    return { vaults: [] };
  }
}
function saveVaults(s: Saved) {
  fs.mkdirSync(path.dirname(tokensFile()), { recursive: true });
  const tmp = `${tokensFile()}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, tokensFile());
}
function helperCall(cmd: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let p;
    try {
      p = spawn(loginsHelperPath(), [cmd, '--file', loginsKeyFile()], { stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve({ ok: false, error: 'The logins helper is missing (scripts/install.sh builds it).' });
    }
    let out = '';
    p.stdout?.setEncoding('utf8').on('data', (d: string) => (out += d));
    p.on('error', () => resolve({ ok: false, error: 'The logins helper did not start.' }));
    p.on('close', () => {
      try {
        resolve(JSON.parse(out.split('\n')[0]) as Record<string, unknown>);
      } catch {
        resolve({ ok: false });
      }
    });
    p.stdin?.on('error', () => {}); // EPIPE when it exited first: never crash the service
    p.stdin?.end(JSON.stringify(input));
  });
}
// Vaults are known by account and name: two vaults of the same name in two 1Password accounts would share a slug (the
// server knows vaults by slug only), so the setup refuses the second one and a slug that is ambiguous anyway (an older
// list) is used for nothing. The Keychain entry is named "<account>/<slug>" (older setups: "<slug>").
const keychainName = (v: VaultRef) => `${v.account}/${slugOf(v.name)}`;
const sameSlug = (slug: string) => loadVaults().vaults.filter((x) => slugOf(x.name) === slug);
/** Adds or replaces a vault (the setup script): its token into the Keychain, its name into the list. */
export async function putToken(v: VaultToken): Promise<void> {
  const slug = slugOf(v.name);
  const clash = sameSlug(slug).find((x) => x.account !== v.account);
  if (clash) throw new Error(`"${clash.name}" (${clash.account}) is set up here already and has the same name as "${v.name}" (${v.account}). Taskdesk knows vaults by name: rename one of them in 1Password, then run the setup again.`);
  const r = await helperCall('token-put', { name: keychainName(v), token: v.token });
  if (r.ok !== true) throw new Error(String(r.error ?? 'The Keychain refused the token.'));
  const s = loadVaults();
  s.vaults = [...s.vaults.filter((x) => !(slugOf(x.name) === slug && x.account === v.account)), { name: v.name, account: v.account, role: v.role ?? 'item', addedAt: Date.now() }];
  saveVaults(s);
  tokens.delete(keychainName(v));
}
/** The person removed this vault (Settings › Passwords and keys; the server's items-forget, `before` = when): its token leaves
 *  this computer's Keychain and nothing reads it any more. A setup here after `before` keeps it (set up again). Deleting
 *  a Keychain item asks nothing. Returns whether one was forgotten. */
export async function forgetVault(slug: string, before: number): Promise<boolean> {
  const drop = sameSlug(slug).filter((v) => !(typeof v.addedAt === 'number' && v.addedAt > before));
  if (!drop.length) return false;
  for (const v of drop) {
    await helperCall('token-del', { name: keychainName(v) });
    await helperCall('token-del', { name: slugOf(v.name) }); // older setups
    tokens.delete(keychainName(v));
  }
  const s = loadVaults();
  s.vaults = s.vaults.filter((x) => !drop.some((d) => d.name === x.name && d.account === x.account));
  saveVaults(s);
  seen.delete(slug);
  lastSync.delete(slug);
  pausedUntil.delete(slug);
  try {
    saveSeen();
  } catch {
    // only the record
  }
  console.log(`[items] ${drop.map((v) => v.name).join(', ')}: removed in Settings › Passwords and keys, its token is gone from this computer`);
  return true;
}
export const hasItemVaults = () => loadVaults().vaults.length > 0;
/** The setup's `--phone`: this Mac's token for a vault (to seal it to the iPhone). */
export async function tokenForSetup(name: string, account: string): Promise<string | null> {
  const v = loadVaults().vaults.find((x) => slugOf(x.name) === slugOf(name) && x.account === account);
  return v ? getToken(v) : null;
}
/** The vaults this Mac can change (item and free), by slug: the server refuses a change in another one early. A slug
 *  two accounts share is left out. */
export const changeable = () => [...new Set(loadVaults().vaults.map((v) => slugOf(v.name)))].filter((s) => sameSlug(s).length === 1);
/** Tokens read from the Keychain, kept in this process's memory only. */
const tokens = new Map<string, string>();
let getToken = async (ref: VaultRef): Promise<string | null> => {
  const name = keychainName(ref);
  if (tokens.has(name)) return tokens.get(name)!;
  let r = await helperCall('token-get', { name });
  if (r.ok !== true) r = await helperCall('token-get', { name: slugOf(ref.name) });
  if (r.ok !== true || typeof r.token !== 'string') return null;
  tokens.set(name, r.token);
  return r.token;
};
export const _setGetToken = (fn: (slug: string, account: string) => Promise<string | null>) => void (getToken = (ref) => fn(slugOf(ref.name), ref.account));
/** The vault of this slug with its token. `label`: the vault a signed text names (name and account) must be this one. */
async function vaultOf(slug: string, label?: { name: string; account: string }): Promise<{ v?: VaultToken; error?: string }> {
  const vs = sameSlug(slug);
  if (!vs.length) return { error: noToken(slug) };
  if (vs.length > 1) return { error: `${slug} names vaults of ${vs.length} 1Password accounts on this computer: rename one of them in 1Password and run the setup again.` };
  const v = vs[0];
  if (label && ((label.name !== v.name && label.name !== v.title) || label.account !== v.account)) return { error: `${slug} is "${v.name}" (${v.account}) on this computer, not "${label.name}" (${label.account})` };
  const token = await getToken(v);
  return token ? { v: { ...v, token } } : { error: noToken(slug) };
}
async function tokenOf(slug: string): Promise<VaultToken | undefined> {
  return (await vaultOf(slug)).v;
}
/** The vault's name in 1Password now: kept next to the name it was set up with (which stays its id). */
function keepTitle(v: VaultRef, title: string) {
  const want = title === v.name ? undefined : title;
  if (want === v.title) return;
  const s = loadVaults();
  const x = s.vaults.find((y) => y.name === v.name && y.account === v.account);
  if (!x) return;
  if (want) x.title = want;
  else delete x.title;
  v.title = want;
  saveVaults(s);
}

/** `role`: only the vaults of that role. Each token read is a Keychain read (a prompt when the helper changed), so
 *  the sync reads only the item vaults' tokens, never the free ones it does not list. */
async function allTokens(role?: 'item' | 'free'): Promise<VaultToken[]> {
  const out: VaultToken[] = [];
  for (const v of loadVaults().vaults) {
    if (role && (v.role ?? 'item') !== role) continue;
    const slug = slugOf(v.name);
    if (sameSlug(slug).length > 1) {
      console.log(`[items] ${v.name} (${v.account}) shares its name with a vault of another account: not synced (rename one in 1Password)`);
      continue;
    }
    const t = await tokenOf(slug);
    if (t) out.push(t);
    else console.log(`[items] no Keychain token for ${v.name}: run the logins setup again`);
  }
  return out;
}

export const _resetSyncClock = () => (lastSync.clear(), pausedUntil.clear(), (offlineSince = null));

// ---------- the phone's key (from the server, checked here) ----------

let config: { person: string } | null = null;
/** items-config from the server: whose vaults these are (the person the server knows this Mac as). No iPhone is
 *  needed: the Mac reads and writes on its own; a paired iPhone only adds its signed requests (onRead, onChange). */
let configAt = 0;
export function setConfig(m: Record<string, unknown>): boolean {
  if (typeof m.person !== 'string' || m.person.length > 80) return false;
  const changed = config?.person !== m.person;
  config = { person: m.person };
  if (changed) loadSeen();
  return true;
}
/** The server sends the config at connect and again with each round while the iPhone lacks a copy: a new sync only
 *  when the last config is a while ago (the round's own sync already ran). */
export function configDue(now = Date.now()): boolean {
  const due = now - configAt > 60_000;
  configAt = now;
  return due;
}

// ---------- companion mode: this Mac's tokens for the paired iPhone ----------

/** The iPhone's logins key, taken only with the signature of the iPhone this Mac trusts (the Mac guard pairing). */
export function trustedLoginsKey(k: unknown): string | null {
  const trusted = trustedPhoneKey();
  const key = k as { publicKey?: unknown; text?: unknown; signature?: unknown } | null;
  if (!trusted || !key || typeof key.publicKey !== 'string' || typeof key.text !== 'string' || typeof key.signature !== 'string') return null;
  try {
    const o = JSON.parse(key.text) as Record<string, unknown>;
    if (o.kind !== 'logins-key' || o.key !== key.publicKey || o.v !== 1) return null;
  } catch {
    return null;
  }
  return checkSigned(trusted, key.text, key.signature) ? key.publicKey : null;
}
const shared = new Map<string, number>();
/** Companion mode: the vaults the iPhone has no copy of yet (`phoneNeeds` of items-config) get this Mac's own token,
 *  sealed to the iPhone's logins key (only the iPhone opens it, after Face ID). Then the iPhone reads, changes and
 *  lists them itself, also while this Mac is offline. Nothing goes to a key the trusted iPhone did not sign. */
export async function shareWithPhone(m: Record<string, unknown>, send: Send, now = Date.now()): Promise<number> {
  const key = trustedLoginsKey(m.key);
  const needs = Array.isArray(m.phoneNeeds) ? m.phoneNeeds.filter((x): x is string => typeof x === 'string') : [];
  if (!key || !config || !needs.length) return 0;
  const out: { name: string; account: string; sealed: unknown; addedAt?: number }[] = [];
  for (const slug of needs) {
    // One try per vault and key an hour (a refused copy is not sent again with every round).
    const k = `${slug}|${key}`;
    if (now - (shared.get(k) ?? 0) < 60 * 60_000) continue;
    const { v } = await vaultOf(slug);
    if (!v) continue;
    shared.set(k, now);
    out.push({ name: v.name, account: v.account, sealed: seal(key, v.token, aadFor('keep', config.person, slug)), ...(v.addedAt ? { addedAt: v.addedAt } : {}) });
  }
  if (out.length) send({ t: 'items-share', vaults: out });
  return out.length;
}
export const _resetShared = () => shared.clear();

// ---------- sync ----------

/** What this Mac knows of each item (its version and what the list shows), so only new or changed items are read. */
const seen = new Map<string, Map<string, Seen>>();
let syncing = false;
const again = new Set<string>();

type Seen = { version: number; meta: ItemMeta | CardMeta; kind: 'login' | 'card' };
const okSeen = (v: unknown): v is Seen => !!v && typeof (v as Seen).version === 'number' && ((v as Seen).kind === 'login' || (v as Seen).kind === 'card') && typeof (v as Seen).meta?.id === 'string';
/** The record is per person (what the lists show: titles, sites, usernames, a card's last 4; never a secret). */
function loadSeen() {
  seen.clear();
  try {
    const f = JSON.parse(fs.readFileSync(seenFile(), 'utf8')) as { person?: string; vaults?: Record<string, Record<string, unknown>> };
    if (!config || f.person !== config.person) return;
    const now = Date.now();
    for (const [slug, until] of Object.entries((f as { paused?: Record<string, unknown> }).paused ?? {})) if (typeof until === 'number' && until > now) pausedUntil.set(slug, Math.min(until, now + PAUSE_MS));
    for (const [slug, m] of Object.entries(f.vaults ?? {})) seen.set(slug, new Map(Object.entries(m).filter((e): e is [string, Seen] => okSeen(e[1]))));
  } catch {
    // none yet
  }
}
function saveSeen() {
  if (!config) return;
  const f = seenFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ person: config.person, vaults: Object.fromEntries([...seen].map(([slug, m]) => [slug, Object.fromEntries(m)])), paused: Object.fromEntries([...pausedUntil].filter(([, t]) => t > Date.now())) }), { mode: 0o600 });
  fs.renameSync(tmp, f);
}
type Send = (m: Record<string, unknown>) => void;

/** Reads the vaults and sends their lists (no secrets): titles and sites from 1Password's list, usernames and a
 *  card's last 4 read once per new or changed item (in batches). */
export async function syncNow(send: Send, only?: string): Promise<void> {
  if (!config || !hasItemVaults()) return;
  // One vault asked for while a round runs (a change made on the iPhone): read it right after that round.
  if (syncing) return void (only && again.add(only));
  syncing = true;
  try {
    for (const v of await allTokens('item')) {
      const slug = slugOf(v.name);
      if (only && only !== slug) continue;
      const t = Date.now();
      if ((pausedUntil.get(slug) ?? 0) > t) continue;
      if (!only && isFamily(v.account) && t - (lastSync.get(slug) ?? 0) < FAMILY_SYNC_MS) continue;
      const prev = lastSync.get(slug);
      lastSync.set(slug, t);
      try {
        const r = await vs.listing(v.token, v.name, Object.fromEntries(seen.get(slug) ?? new Map()));
        // A read that failed (a rate limit): those items are listed with what 1Password's list says, read next round.
        if (r.failed && limited(new Error(r.failed))) pause(slug);
        const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 100) : undefined;
        if (title) keepTitle(v, title);
        send({ t: 'items-sync', vaults: [{ name: v.name, account: v.account, ...(v.addedAt ? { addedAt: v.addedAt } : {}), ...(title ? { title } : {}), index: r.index, cards: r.cards, full: true }] });
        seen.set(slug, new Map(Object.entries(r.known)));
        try {
          saveSeen();
        } catch (e) {
          console.log(`[items] could not keep the sync record: ${(e as Error).message}`);
        }
        if (r.failed) console.log(`[items] ${v.name}: ${r.changed} new or changed item(s) not read, tried again next round (${r.failed.slice(0, 160)})`);
        if (offlineSince !== null) console.log(`[items] 1Password reachable again (unreachable since ${new Date(offlineSince).toTimeString().slice(0, 5)})`);
        offlineSince = null;
      } catch (e) {
        if (offline(e) && !limited(e)) {
          // Nothing was read (the Mac in Power Nap, before its network is back; or offline): the vault is due again at
          // the next round, also a family vault, instead of an hour later. One line per stretch, not one per round.
          if (prev === undefined) lastSync.delete(slug);
          else lastSync.set(slug, prev);
          if (offlineSince === null) console.log(`[items] 1Password not reachable (the computer sleeps or is offline): tried again every round (${(e as Error).message.slice(0, 160)})`);
          offlineSince ??= t;
          continue;
        }
        if (limited(e)) pause(slug);
        console.log(`[items] sync of ${v.name} failed${limited(e) ? ' (1Password rate limit: paused for an hour)' : ''}: ${(e as Error).message}`);
      }
    }
  } finally {
    syncing = false;
    const next = [...again][0];
    if (next) (again.delete(next), void syncNow(send, next));
  }
}

let timer: NodeJS.Timeout | null = null;
/** At connect: ask the server for the phone key, then sync now and every SYNC_MS. */
export function startItems(send: Send) {
  // Always: a vault set up later (logins-setup.ts --item) syncs at the next round without a restart.
  send({ t: 'items-hello', changeable: changeable() });
  if (timer) clearInterval(timer);
  // Each round also says which vaults this Mac holds tokens for (a setup run since shows up without a restart).
  timer = setInterval(() => (send({ t: 'items-sync', vaults: [], changeable: changeable() }), void syncNow(send)), SYNC_MS);
  timer.unref?.();
}
export function stopItems() {
  if (timer) clearInterval(timer);
  timer = null;
}

// ---------- reads and changes ----------

/** Each signature works once. */
const used = new Set<string>();
const once = (sig: string) => (used.has(sig) ? false : (used.add(sig), used.size > 2000 && used.clear(), true));

// Each change request runs once on this Mac, however it arrives (the iPhone's signed change, Touch ID here, again after
// a reconnect): its id is noted in a file before the change runs, with the result after.
export const doneFile = () => process.env.TASKDESK_LOGINS_DONE || path.join(os.homedir(), '.taskdesk', 'logins-done.json');
type Ran = { at: number; result?: { ok: boolean; item?: string; error?: string } };
function loadDone(): Record<string, Ran> {
  try {
    const o = JSON.parse(fs.readFileSync(doneFile(), 'utf8')) as Record<string, Ran>;
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}
function saveDone(o: Record<string, Ran>) {
  const now = Date.now();
  for (const [k, v] of Object.entries(o)) if (now - (v?.at ?? 0) > 3 * 24 * 3600_000) delete o[k];
  fs.mkdirSync(path.dirname(doneFile()), { recursive: true });
  const tmp = `${doneFile()}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 });
  fs.renameSync(tmp, doneFile());
}
const runningHere = new Set<string>();
/** Runs `fn` for this request id only the first time; later calls get the first result (or "is running"). */
export async function runOnce(grant: string, fn: () => Promise<{ ok: boolean; item?: string; error?: string }>): Promise<{ ok: boolean; item?: string; error?: string }> {
  const done = loadDone();
  if (runningHere.has(grant) || done[grant]) return done[grant]?.result ?? { ok: false, error: 'This change ran on the computer already (or is running).' };
  // Synchronous up to here: two calls at the same moment cannot both pass.
  runningHere.add(grant);
  done[grant] = { at: Date.now() };
  saveDone(done);
  try {
    const result = await fn();
    const after = loadDone();
    after[grant] = { at: Date.now(), result };
    saveDone(after);
    return result;
  } finally {
    runningHere.delete(grant);
  }
}

type Read = { vault: string; id: string; title?: string; host?: string; itemHost?: string; last4?: string };
type Shown = { title: string; hosts: string[]; last4?: string; vaultName: string };
async function readItems(items: Read[], labels?: Record<string, { name: string; account: string }>): Promise<{ items: Record<string, ItemSecrets | CardSecrets>; shown: Record<string, Shown>; errors: string[] }> {
  const out: Record<string, ItemSecrets | CardSecrets> = {};
  const shown: Record<string, Shown> = {};
  const errors: string[] = [];
  for (const i of items) {
    const { v, error } = await vaultOf(i.vault, labels?.[i.vault]);
    if (!v) {
      errors.push(error ?? `${i.vault}: this computer has no token for it`);
      continue;
    }
    // While 1Password limits this vault, ask it nothing: every call would only keep the limit going.
    if ((pausedUntil.get(i.vault) ?? 0) > Date.now()) {
      errors.push(pausedNote(v.name, i.vault));
      continue;
    }
    try {
      // The item must be the one that was signed or shown (id, title, site, a card's last 4), not only an id the server picked.
      const check = (meta: { id: string; title: string; hosts: string[] }) => i.title === undefined || sameItem({ id: i.id, title: i.title, host: i.host ?? '', ...(i.itemHost !== undefined ? { itemHost: i.itemHost } : {}) }, meta, hostMatch);
      const got = await vs.read(v.token, v.name, i.id);
      const key = `${i.vault}/${i.id}`;
      if (got?.kind === 'login') {
        if (check(got.meta) && i.last4 === undefined) ((out[key] = got.secrets), (shown[key] = { title: got.meta.title, hosts: got.meta.hosts, vaultName: v.name }));
        else errors.push(`${v.name}: ${i.id} is not "${i.title}"`);
      } else if (got?.kind === 'card') {
        // A card only for a request that names it as a card, with its last 4.
        if (check({ id: got.meta.id, title: got.meta.title, hosts: [] }) && i.last4 === got.meta.last4) ((out[key] = got.secrets), (shown[key] = { title: got.meta.title, hosts: [], last4: got.meta.last4, vaultName: v.name }));
        else errors.push(`${v.name}: ${i.id} is not "${i.title}"${i.last4 ? ` •••• ${i.last4}` : ''}`);
      } else errors.push(`${v.name}: ${i.id} is neither a login nor a card`);
    } catch (e) {
      if (limited(e)) pause(i.vault);
      errors.push(`${v.name}: ${(e as Error).message}`);
    }
  }
  return { items: out, shown, errors };
}

const noToken = (slug: string) => `This computer has no read+write token for ${slug}: run the logins setup on the computer again for this vault (--free or --item, docs/logins.md).`;

/** Before a change of an item: the item must still be the one that was signed or shown (its title, and the website
 *  and username the text shows as the old values). */
async function checkBefore(c: ItemChange, before: { title: string; url?: string; username?: string } | undefined): Promise<string | null> {
  if (!('item' in c)) return null;
  const v = await tokenOf(c.vault);
  if (!v) return noToken(c.vault);
  try {
    const got = await vs.read(v.token, v.name, c.item);
    if (!got || got.kind !== 'login' || got.meta.id !== c.item) return `${c.item} is not a login in ${v.name}`;
    const { meta, secrets } = got;
    if (!before || meta.title !== before.title) return `${c.item} in ${v.name} is "${meta.title}", not "${before?.title ?? ''}": nothing was changed`;
    if (before.url !== undefined && meta.hosts[0] !== before.url) return `${meta.title} in ${v.name} is for ${meta.hosts[0] ?? 'no website'}, not ${before.url}: nothing was changed`;
    if (before.username !== undefined && (secrets.username ?? '') !== before.username) return `${meta.title} in ${v.name} has another username than the one shown: nothing was changed`;
    return null;
  } catch (e) {
    return (e as Error).message.slice(0, 300);
  }
}

/** Runs one change through the SDK (vaultsdk.ts): no value on any command line, no temp file. */
export async function makeChange(c: ItemChange): Promise<{ ok: boolean; item?: string; error?: string }> {
  const vaults: Record<string, { token: string; name: string }> = {};
  for (const slug of [c.vault, ...(c.op === 'move' ? [c.to] : [])]) {
    const v = await tokenOf(slug);
    if (!v) return { ok: false, error: noToken(slug) };
    vaults[slug] = { token: v.token, name: v.name };
  }
  const f = 'fields' in c ? c.fields : {};
  return vs.change(c, vaults, { ...(f.password ? { password: f.password } : {}), ...(f.otp ? { otp: f.otp } : {}) });
}

/** items-read from the server: a release the iPhone signed (v2: it showed exactly this text). */
export async function onRead(m: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = trustedPhoneKey();
  if (!key || !config) return { ok: false, error: 'This computer has no paired phone or no logins config yet.' };
  const r = readRelease(key, m.text, m.signature);
  if (!r || r.person !== config.person || r.id !== m.grant || !once(String(m.signature))) return { ok: false, error: 'The signed release is not valid here (update Taskdesk on the phone if this keeps happening).' };
  const { items, errors } = await readItems(r.items, r.vaults);
  return { ok: Object.keys(items).length > 0, items, ...(errors.length ? { error: errors.join('; ').slice(0, 300) } : {}) };
}

/** items-change from the server: a change the iPhone signed (v2). The Mac runs exactly the signed change, in the
 *  vaults the text names (name and account), on the item the text names (its title), once. */
export async function onChange(m: Record<string, unknown>, send: Send): Promise<Record<string, unknown>> {
  const key = trustedPhoneKey();
  if (!key || !config) return { ok: false, error: 'This computer has no paired phone or no logins config yet.' };
  const r = readChange(key, m.text, m.signature, Date.now(), m.secrets);
  if (!r || r.payload.person !== config.person || r.payload.id !== m.grant) return { ok: false, error: 'The signed change is not valid here (update Taskdesk on the phone if this keeps happening).' };
  // Sent again (the answer got lost): the first result, nothing runs twice.
  const ran = loadDone()[r.payload.id];
  if (ran) return ran.result ?? { ok: false, error: 'This change ran on the computer already (or is running).' };
  if (!once(String(m.signature))) return { ok: false, error: 'The signed change was used already.' };
  for (const slug of [r.change.vault, ...(r.change.op === 'move' ? [r.change.to] : [])]) {
    const { error } = await vaultOf(slug, r.payload.vaults[slug]);
    if (error) return { ok: false, error };
  }
  const done = await runOnce(r.payload.id, async () => {
    const wrong = await checkBefore(r.change, r.payload.before ?? undefined);
    return wrong ? { ok: false, error: wrong } : makeChange(r.change);
  });
  void syncNow(send, r.change.vault);
  return done;
}

// ---------- the dialog here (Touch ID) ----------

/** 1Password's answer for an item that is archived or deleted. */
export const itemGone = (error: string) => /not in an active state|not found|does not exist/i.test(error);

type Ask = { grant: string; rev: number; person: string; taskTitle: string; reason: string; sites: string[]; kind: string; items: (ReleaseItem & { vaultName?: string })[]; change?: unknown; amount?: string | null; submit?: boolean; minutes: number };
/** What the dialog shows: drawn from this Mac's own reads (the items as 1Password has them, the vaults as this Mac
 *  names them), never from the server's words, except the task, the reason and a card's amount. */
export type AskShown = { kind: string; taskTitle: string; reason: string; minutes: number; items: Shown[]; lines?: string[]; amount?: string | null; submit?: boolean };
/** The open dialogs by request id, with the revision each shows (a newer one replaces it). */
const shown = new Map<string, { kill: () => void; rev: number }>();

function confirm(title: string, info: string, onStart: (kill: () => void) => void): Promise<boolean> {
  return new Promise((resolve) => {
    let p;
    try {
      p = spawn(loginsHelperPath(), ['confirm', '--file', loginsKeyFile()], { stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve(false);
    }
    onStart(() => p.kill('SIGTERM'));
    let out = '';
    p.stdout?.on('data', (d: Buffer) => (out += d.toString('utf8')));
    p.on('error', () => resolve(false));
    p.on('close', () => {
      try {
        resolve((JSON.parse(out.split('\n')[0]) as { ok?: boolean }).ok === true);
      } catch {
        resolve(false);
      }
    });
    p.stdin?.on('error', () => {}); // EPIPE when it exited first: never crash the service
    p.stdin?.end(JSON.stringify({ title, info }));
  });
}
let confirmer = confirm;
export const _setConfirm = (fn: typeof confirm) => void (confirmer = fn);

export function askText(a: AskShown): { title: string; info: string } {
  if (a.kind === 'change') return { title: 'Taskdesk: change your 1Password?', info: `${a.taskTitle}\n\n${(a.lines ?? []).join('\n')}\n\n${a.reason}\n\nThis Mac makes exactly this change; the agent never sees a password.` };
  const sites = [...new Set(a.items.flatMap((i) => i.hosts.map((h) => siteOf(h))))];
  const items = a.items.map((i) => `• ${i.title}${i.last4 ? ` •••• ${i.last4}` : ''} (${i.vaultName})${i.hosts.length ? ` · ${i.hosts.join(', ')}` : ''}`).join('\n');
  if (a.kind === 'card') return { title: 'Taskdesk: pay with a card?', info: `${a.taskTitle}\n\n${items}${a.amount ? `\nAmount (as the agent says): ${a.amount}` : ''}\n\n${a.reason}\n\nOne payment only; this card only.` };
  const hours = a.minutes % 60 === 0 ? `${a.minutes / 60} h` : `${a.minutes} min`;
  return { title: `Taskdesk: login for ${sites.join(', ')}?`, info: `${a.taskTitle}\n\n${items}\n\n${a.reason}\n\nOnly ${a.items.length === 1 ? 'this login goes' : 'these logins go'} to the server, for this task and these sites for ${hours}. The agent never sees them.` };
}

/** Changes approved here with Touch ID, by request id: run only when the server says this approval came first
 *  (items-run), and then exactly as shown. */
const approvedHere = new Map<string, { change: ItemChange; before?: { title: string; url?: string; username?: string }; at: number }>();
const APPROVED_MS = 10 * 60_000;

/** items-ask: reads what the request names itself, shows that; on Touch ID hands over exactly the items it showed
 *  (items-local), or for a change claims it (items-local claim) and runs it on items-run. */
export async function onAsk(m: Record<string, unknown>, send: Send) {
  const a = m as unknown as Ask;
  if (typeof a.grant !== 'string' || !config || a.person !== config.person) return;
  const rev = Number(a.rev) || 1;
  const had = shown.get(a.grant);
  // The same revision is shown already; a newer one (an item joined, the reason changed) replaces the dialog.
  if (had && had.rev >= rev) return;
  if (had) dismissAsk(a.grant);
  // This call's own entry: a newer ask for the same request replaces it, and then this call answers nothing.
  const mine = { kill: () => {}, rev };
  shown.set(a.grant, mine);
  const isMine = () => shown.get(a.grant) === mine;
  const drop = () => void (isMine() && shown.delete(a.grant));
  let view: AskShown;
  let change: ItemChange | null = null;
  let secrets: Record<string, ItemSecrets | CardSecrets> = {};
  let before: { title: string; url?: string; username?: string } | undefined;
  const base = { kind: a.kind, taskTitle: String(a.taskTitle ?? '').slice(0, 120), reason: String(a.reason ?? '').slice(0, 600), minutes: Math.max(1, Math.min(1440, Number(a.minutes) || 120)) };
  if (a.kind === 'change') {
    try {
      change = cleanChange(a.change);
    } catch {
      drop();
      return;
    }
    const names: Record<string, string> = {};
    for (const slug of [change.vault, ...(change.op === 'move' ? [change.to] : [])]) {
      const { v, error } = await vaultOf(slug);
      if (!v) return (drop(), console.log(`[items] ${a.grant}: not shown (${error})`));
      names[slug] = v.name;
    }
    if ('item' in change) {
      const v = (await vaultOf(change.vault)).v!;
      try {
        const got = await vs.read(v.token, v.name, change.item);
        if (!got || got.kind !== 'login') throw new Error('no such login');
        before = { title: got.meta.title, ...(got.meta.hosts[0] ? { url: got.meta.hosts[0] } : {}), ...(got.secrets.username ? { username: got.secrets.username } : {}) };
      } catch (e) {
        drop();
        const error = (e as Error).message.slice(0, 160);
        // The item is gone (archived or deleted already): neither device can make this change, so the server ends it
        // with the reason instead of leaving it open on the iPhone only.
        if (itemGone(error)) send({ t: 'items-cannot', grant: a.grant, gone: true, error });
        return console.log(`[items] ${a.grant}: not shown (${error})`);
      }
    }
    view = { ...base, items: [], lines: changeLines(change, before, (s) => names[s] ?? s) };
  } else {
    const want = (Array.isArray(a.items) ? a.items : []).slice(0, 20).map((i) => ({ vault: String(i.vault), id: String(i.id), title: String(i.title ?? ''), host: String(i.host ?? ''), ...(typeof i.last4 === 'string' && a.kind === 'card' ? { last4: i.last4 } : {}) }));
    const r = await readItems(want);
    secrets = r.items;
    if (!Object.keys(secrets).length) {
      drop();
      // Tell the server why, so the app says it instead of "the dialog is open" (a 1Password rate limit, most often).
      const error = r.errors.join('; ').slice(0, 300);
      send({ t: 'items-cannot', grant: a.grant, error, ...(r.errors.some((x) => limited(new Error(x))) ? { limited: true } : {}) });
      return console.log(`[items] ${a.grant}: not shown, nothing readable (${error.slice(0, 160)})`);
    }
    view = { ...base, items: Object.values(r.shown), ...(a.kind === 'card' ? { amount: typeof a.amount === 'string' ? a.amount.slice(0, 40) : null, submit: a.submit === true } : {}) };
  }
  if (!isMine()) return; // dismissed or replaced while reading
  const t = askText(view);
  const ok = await confirmer(t.title, t.info, (kill) => void (mine.kill = kill));
  const gone = !isMine();
  drop();
  if (gone) return;
  if (!ok) return send({ t: 'items-local', grant: a.grant, rev: a.rev, ok: false });
  if (change) {
    approvedHere.set(a.grant, { change, ...(before ? { before } : {}), at: Date.now() });
    return send({ t: 'items-local', grant: a.grant, rev: a.rev, ok: true, claim: true });
  }
  send({ t: 'items-local', grant: a.grant, rev: a.rev, ok: true, items: secrets });
}

/** items-run from the server: the change approved here came first. It runs exactly as it was shown, once. */
export async function onRun(m: Record<string, unknown>, send: Send): Promise<Record<string, unknown>> {
  const id = String(m.grant ?? '');
  const a = approvedHere.get(id);
  if (!a || Date.now() - a.at > APPROVED_MS) return { ok: false, error: 'This change was not approved on this computer (or the approval is too old): ask again.' };
  approvedHere.delete(id);
  const done = await runOnce(id, async () => {
    const wrong = await checkBefore(a.change, a.before);
    return wrong ? { ok: false, error: wrong } : makeChange(a.change);
  });
  void syncNow(send, a.change.vault);
  return done;
}

/** Answered on the iPhone (or over): the dialog here closes. */
export function dismissAsk(id: unknown) {
  const s = typeof id === 'string' ? shown.get(id) : undefined;
  if (!s) return;
  shown.delete(id as string);
  s.kill();
}
export { changeLines };

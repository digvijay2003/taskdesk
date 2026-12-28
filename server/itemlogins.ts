// Website logins one by one (docs/logins.md, "One item per approval"): the shared, pure part of the server, the
// person's Mac and (in Swift) the iPhone.
//
// A vault of the tier "item" has no token on the server at all. The person's Mac is its only reader and writer: it
// keeps a read+write 1Password service-account token for the vault in a file only it can read
// (~/.taskdesk/logins-tokens.json, macitemlogins.ts) and
//   - syncs the vault every few minutes: the item list (title, URLs, username; no secrets);
//   - reads an item live, or makes a change (create, edit, delete), only for a request the person approved: either
//     with Touch ID on the Mac itself, or with Face ID on the iPhone, which signs the request's exact text with its Mac
//     guard key (`releaseText` / `changeText`); the Mac checks that signature with the phone key it trusts
//     (mac-guard.json) and its own clock.
// An iPhone with its own token of the vault (sealed to it with the purpose "keep", sealed.ts) reads the approved items
// live itself, so an approval works while the Mac sleeps too.
// So the server never holds a token of such a vault, and an approval hands it exactly the approved items.
import { createHash } from 'node:crypto';
import { checkSigned } from './macguardsig.ts';
import type { ItemSecrets } from './onepass.ts';

/** How long a signed approval is good for (the Mac refuses it after that). */
export const SIGNED_MS = 10 * 60_000;
/** A signed change waits for a Mac that sleeps up to a day. */
export const CHANGE_SIGNED_MS = 24 * 3600_000;

/** `host`: the tab's host the request is for; `itemHost`: the item's own website host it matched (logins), checked
 *  exactly against the item; `last4`: a card's last 4 digits. */
export type ReleaseItem = { vault: string; id: string; title: string; host: string; itemHost?: string; last4?: string };
/** A vault as the signed texts name it: its name and 1Password account. The Mac checks both against its own list
 *  (a server cannot pass one vault off as another), the phone shows the name. */
export type VaultLabel = { name: string; account: string };
/** What the phone signs to release items, and everything it shows for it (v2): the phone renders the request only
 *  from this text, so what it shows is what it signs. */
export type ReleasePayload = {
  v: 2;
  kind: 'logins-release';
  id: string;
  rev: number;
  person: string;
  notAfter: number;
  task: string;
  reason: string;
  minutes: number;
  sites: string[];
  vaults: Record<string, VaultLabel>;
  items: ReleaseItem[];
  /** A card payment: the amount the agent named and whether Dreamshift presses pay. */
  card?: { amount: string; submit: boolean };
};

/** The fields a change may set. A password is either given (the agent made it, e.g. at a sign-up) or "generate". */
export type ChangeFields = { title?: string; url?: string; username?: string; password?: string; generate?: boolean; notes?: string; otp?: string };
export type ItemChange =
  | { op: 'create'; vault: string; fields: ChangeFields }
  | { op: 'edit'; vault: string; item: string; fields: ChangeFields }
  | { op: 'delete'; vault: string; item: string; archive: boolean }
  | { op: 'move'; vault: string; item: string; to: string };
/** The change as it is signed and shown: a given password and a one-time-code secret only as their hashes (the phone
 *  never gets them, the Mac checks that the values the server hands it are the signed ones). */
export type SignedFields = Omit<ChangeFields, 'password' | 'otp'> & { passwordSha256?: string; otpSha256?: string };
/** The secret values of a change, sent to the Mac next to the signed text. */
export type ChangeSecrets = { password?: string; otp?: string };
export type SignedChange =
  | { op: 'create'; vault: string; fields: SignedFields }
  | { op: 'edit'; vault: string; item: string; fields: SignedFields }
  | { op: 'delete'; vault: string; item: string; archive: boolean }
  | { op: 'move'; vault: string; item: string; to: string };
/** The item as it was when the change was asked for (title, website, username): signed, so the phone shows it and the
 *  Mac refuses to change an item whose title is not this one. */
export type Before = { title: string; url?: string; username?: string };
export type ChangePayload = {
  v: 2;
  kind: 'logins-change';
  id: string;
  rev: number;
  person: string;
  notAfter: number;
  task: string;
  reason: string;
  /** The canonical JSON of the SignedChange. */
  change: string;
  before: Before | null;
  vaults: Record<string, VaultLabel>;
};

/** The phone signs the byte 0xFF, this prefix and the text. Older iPhone builds signed whatever text the server sent
 *  (and showed the server's own lines); they sign only Swift strings, which are valid UTF-8 and so never hold 0xFF.
 *  So no such build can be made to sign what the Mac takes here, whatever text a server hands it. */
export const SHOWN_PREFIX = 'taskdesk-logins/shown/v2\n';
export const shownText = (text: string) => Buffer.concat([Buffer.from([0xff]), Buffer.from(SHOWN_PREFIX + text, 'utf8')]);
/** Whether a text is exactly its canonical form (sorted keys, no spaces, no duplicate keys): the phone and the Mac
 *  then read the same values from it. */
const isCanonical = (text: string) => {
  try {
    return canonical(JSON.parse(text)) === text;
  } catch {
    return false;
  }
};

const ID = /^[a-z0-9]{10,40}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined);

/** A change as the agent asked for it, checked (shape, sizes); throws with a text for the agent. */
export function cleanChange(raw: unknown): ItemChange {
  const c = (raw ?? {}) as Record<string, unknown>;
  const vault = String(c.vault ?? '');
  if (!SLUG.test(vault)) throw new Error('Name the vault (its slug from login_list).');
  const fieldsOf = (f: unknown): ChangeFields => {
    const o = (f ?? {}) as Record<string, unknown>;
    const out: ChangeFields = {};
    const title = str(o.title, 120);
    const url = str(o.url, 500);
    const username = str(o.username, 200);
    const password = str(o.password, 500);
    const notes = str(o.notes, 2000);
    const otp = str(o.otp, 500);
    if (title !== undefined) out.title = title;
    if (url !== undefined) {
      if (url && !/^https?:\/\//i.test(url)) throw new Error('The url must start with https://.');
      out.url = url;
    }
    if (username !== undefined) out.username = username;
    if (password !== undefined && password) out.password = password;
    if (o.generate === true) out.generate = true;
    if (out.password && out.generate) throw new Error('Either a password or generate: true, not both.');
    if (notes !== undefined) out.notes = notes;
    if (otp !== undefined && otp) {
      if (!/^otpauth:\/\/totp\//i.test(otp) && !/^[A-Z2-7= ]{16,}$/i.test(otp)) throw new Error('otp must be an otpauth://totp/ URL or a base32 secret.');
      out.otp = otp;
    }
    return out;
  };
  if (c.op === 'create') {
    const fields = fieldsOf(c.fields);
    if (!fields.title && !fields.url) throw new Error('A new login needs at least a title or a url.');
    return { op: 'create', vault, fields };
  }
  const item = String(c.item ?? '');
  if (!ID.test(item)) throw new Error('Name the item (its item_id from login_list).');
  if (c.op === 'edit') {
    const fields = fieldsOf(c.fields);
    if (!Object.keys(fields).length) throw new Error('Nothing to change: give the fields to set.');
    return { op: 'edit', vault, item, fields };
  }
  if (c.op === 'delete') return { op: 'delete', vault, item, archive: c.archive !== false };
  if (c.op === 'move') {
    const to = String(c.to ?? '');
    if (!SLUG.test(to) || to === vault) throw new Error('Name the vault to move it to (to).');
    return { op: 'move', vault, item, to };
  }
  throw new Error('op must be create, edit, delete or move.');
}

const sortKeys = (o: unknown): unknown => (Array.isArray(o) ? o.map(sortKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o as object).sort().map((k) => [k, sortKeys((o as Record<string, unknown>)[k])])) : o);
/** Canonical JSON (sorted keys, no spaces): the same text on the server, the Mac and the phone's checks. */
export const canonical = (o: unknown) => JSON.stringify(sortKeys(o));

/** The change as one canonical text (sorted keys). */
export function changeJson(c: ItemChange | SignedChange): string {
  return canonical(c);
}
export const changeHash = (c: ItemChange) => createHash('sha256').update(changeJson(c), 'utf8').digest('hex');
export const secretHash = (kind: 'password' | 'otp', v: string) => createHash('sha256').update(`taskdesk-logins/${kind}/v1\n${v}`, 'utf8').digest('hex');
export const passwordHash = (pw: string) => secretHash('password', pw);

/** The change as it is signed and shown: a given password and one-time-code secret replaced by their hashes. */
export function signedChangeOf(c: ItemChange): SignedChange {
  if (!('fields' in c)) return c;
  const { password, otp, ...rest } = c.fields;
  return { ...c, fields: { ...rest, ...(password ? { passwordSha256: secretHash('password', password) } : {}), ...(otp ? { otpSha256: secretHash('otp', otp) } : {}) } } as SignedChange;
}
/** The secret values of a change (for the Mac, next to the signed text). */
export const changeSecretsOf = (c: ItemChange): ChangeSecrets => ('fields' in c ? { ...(c.fields.password ? { password: c.fields.password } : {}), ...(c.fields.otp ? { otp: c.fields.otp } : {}) } : {});

/** The change a signed one names, with the secret values the server hands along (each must hash to the signed one). */
export function changeFromSigned(signed: unknown, secrets: unknown): ItemChange | null {
  const s = (signed ?? {}) as Record<string, unknown>;
  const given = (secrets && typeof secrets === 'object' ? secrets : {}) as Record<string, unknown>;
  const f = s.fields && typeof s.fields === 'object' ? { ...(s.fields as Record<string, unknown>) } : undefined;
  if (f) {
    for (const kind of ['password', 'otp'] as const) {
      const h = f[`${kind}Sha256`];
      delete f[`${kind}Sha256`];
      if (f[kind] !== undefined) return null; // a signed change never holds the value itself
      if (h === undefined) continue;
      const v = given[kind];
      if (typeof h !== 'string' || !HEX64.test(h) || typeof v !== 'string' || !v || secretHash(kind, v) !== h) return null;
      f[kind] = v;
    }
  }
  try {
    const c = cleanChange(f ? { ...s, fields: f } : s);
    return changeJson(signedChangeOf(c)) === canonical(signed) ? c : null;
  } catch {
    return null;
  }
}

export function releaseText(p: Omit<ReleasePayload, 'v' | 'kind'>): string {
  const items = p.items.map((i) => ({ vault: i.vault, id: i.id, title: i.title, host: i.host, ...(i.itemHost ? { itemHost: i.itemHost } : {}), ...(i.last4 ? { last4: i.last4 } : {}) }));
  return canonical({ v: 2, kind: 'logins-release', id: p.id, rev: p.rev, person: p.person, notAfter: p.notAfter, task: p.task, reason: p.reason, minutes: p.minutes, sites: p.sites, vaults: p.vaults, items, ...(p.card ? { card: { amount: p.card.amount, submit: p.card.submit } } : {}) });
}
export function changeText(p: Omit<ChangePayload, 'v' | 'kind'>): string {
  return canonical({ v: 2, kind: 'logins-change', id: p.id, rev: p.rev, person: p.person, notAfter: p.notAfter, task: p.task, reason: p.reason, change: p.change, before: p.before, vaults: p.vaults });
}

const cleanVaults = (raw: unknown): Record<string, VaultLabel> | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, VaultLabel> = {};
  for (const [slug, l] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    const o = (l ?? {}) as Record<string, unknown>;
    if (!SLUG.test(slug) || typeof o.name !== 'string' || typeof o.account !== 'string') return null;
    out[slug] = { name: o.name.slice(0, 100), account: o.account.slice(0, 200) };
  }
  return out;
};

function parse(keyB64: string, text: unknown, signature: unknown, now: number, maxMs = SIGNED_MS): Record<string, unknown> | null {
  if (typeof text !== 'string' || text.length > 20_000 || typeof signature !== 'string' || !isCanonical(text) || !checkSigned(keyB64, shownText(text), signature)) return null;
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    if (o.v !== 2 || typeof o.id !== 'string' || typeof o.rev !== 'number' || typeof o.person !== 'string' || typeof o.task !== 'string' || typeof o.reason !== 'string') return null;
    if (typeof o.notAfter !== 'number' || o.notAfter <= now || o.notAfter > now + maxMs + 2 * 60_000) return null;
    return o;
  } catch {
    return null;
  }
}

/** A release the phone signed (null when the signature, the form or the time is wrong). */
export function readRelease(keyB64: string, text: unknown, signature: unknown, now = Date.now()): ReleasePayload | null {
  const o = parse(keyB64, text, signature, now);
  if (!o || o.kind !== 'logins-release' || !Array.isArray(o.items) || !o.items.length || o.items.length > 20 || !Array.isArray(o.sites) || typeof o.minutes !== 'number') return null;
  const vaults = cleanVaults(o.vaults);
  if (!vaults) return null;
  const items = (o.items as Record<string, unknown>[]).map((i) => ({ vault: String(i?.vault ?? ''), id: String(i?.id ?? ''), title: String(i?.title ?? '').slice(0, 200), host: String(i?.host ?? '').slice(0, 253), ...(typeof i?.itemHost === 'string' ? { itemHost: i.itemHost } : {}), ...(typeof i?.last4 === 'string' ? { last4: i.last4 } : {}) }));
  const c = o.card as { amount?: unknown; submit?: unknown } | undefined;
  // Every item's vault is named (with its account) in the text, so the Mac can check it is the vault it means. A card
  // release names exactly one card with its last 4; a login release names each login's own host and no card.
  if (!items.every((i) => SLUG.test(i.vault) && ID.test(i.id) && i.title && vaults[i.vault] && (c ? i.last4 !== undefined && /^\d{4}$/.test(i.last4) : i.last4 === undefined && !!i.itemHost))) return null;
  if (c && items.length !== 1) return null;
  return { v: 2, kind: 'logins-release', id: o.id as string, rev: o.rev as number, person: o.person as string, notAfter: o.notAfter as number, task: o.task as string, reason: o.reason as string, minutes: o.minutes, sites: (o.sites as unknown[]).map((x) => String(x)), vaults, items, ...(c ? { card: { amount: String(c.amount ?? ''), submit: c.submit === true } } : {}) };
}

/** A change the phone signed: the change itself is in the text (canonical JSON), checked again; `secrets` are the
 *  password and one-time-code secret the server hands along (each must hash to the signed one). */
export function readChange(keyB64: string, text: unknown, signature: unknown, now = Date.now(), secrets?: unknown): { payload: ChangePayload; change: ItemChange } | null {
  const o = parse(keyB64, text, signature, now, CHANGE_SIGNED_MS);
  if (!o || o.kind !== 'logins-change' || typeof o.change !== 'string' || !isCanonical(o.change)) return null;
  const vaults = cleanVaults(o.vaults);
  if (!vaults) return null;
  const b = o.before as Record<string, unknown> | null | undefined;
  const before: Before | null = b && typeof b === 'object' && typeof b.title === 'string' ? { title: b.title, ...(typeof b.url === 'string' ? { url: b.url } : {}), ...(typeof b.username === 'string' ? { username: b.username } : {}) } : null;
  try {
    const change = changeFromSigned(JSON.parse(o.change), secrets);
    if (!change) return null;
    // Every vault the change touches is named in the text; an item's change names the item as it was.
    if (!vaults[change.vault] || (change.op === 'move' && !vaults[change.to])) return null;
    if ('item' in change && !before) return null;
    return { payload: { v: 2, kind: 'logins-change', id: o.id as string, rev: o.rev as number, person: o.person as string, notAfter: o.notAfter as number, task: o.task as string, reason: o.reason as string, change: o.change, before, vaults }, change };
  } catch {
    return null;
  }
}

/** One item as a snapshot holds it (JSON, sealed to the phone by the Mac): its secrets and what it is. The phone
 *  checks id, title and site after it opened the box, so a server cannot pass another item's box off as the one it
 *  showed (it can swap whole boxes, but not change what is inside one). */
export type Snapshot = ItemSecrets & { at: number; id: string; title: string; hosts: string[]; last4?: string };
/** Whether an item (as the Mac reads it, or a snapshot says) is the one a release names. */
export function sameItem(signed: { id: string; title: string; host: string; itemHost?: string }, item: { id: string; title: string; hosts: string[] }, hostMatch: (itemHost: string, tabHost: string) => number): boolean {
  // Exact: the id, the title, and (logins) the item's own host the text names; a prefix ("Google" for "Google Work")
  // or a missing title would let a server hand over a look-alike.
  if (signed.id !== item.id || !signed.title || signed.title !== item.title) return false;
  if (signed.itemHost !== undefined && !item.hosts.includes(signed.itemHost)) return false;
  return !signed.host || !item.hosts.length || item.hosts.some((h) => hostMatch(h, signed.host) > 0);
}
export function cleanSecrets(raw: unknown): ItemSecrets | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const out: ItemSecrets = {};
  if (typeof o.username === 'string') out.username = o.username.slice(0, 500);
  if (typeof o.password === 'string') out.password = o.password.slice(0, 2000);
  if (typeof o.otp === 'string') out.otp = o.otp.slice(0, 1000);
  return out.password || out.username || out.otp ? out : null;
}

/** What a change looks like for the person (phone sheet, Mac dialog): old → new, never a secret. */
export function changeLines(c: ItemChange | SignedChange, before?: { title?: string; url?: string; username?: string; vault?: string } | null, vaultName: (slug: string) => string = (s) => s): string[] {
  const f: SignedFields & { password?: string; otp?: string } = 'fields' in c ? c.fields : {};
  const pw = f.generate ? 'a new generated password' : f.password || f.passwordSha256 ? 'the password the agent gives' : null;
  const otp = f.otp || f.otpSha256;
  const row = (label: string, now?: string, was?: string) => (now === undefined ? null : was !== undefined && was !== now ? `${label}: ${was || '–'} → ${now || '–'}` : `${label}: ${now || '–'}`);
  if (c.op === 'create') return [`New login in ${vaultName(c.vault)}`, row('Title', f.title), row('Website', f.url), row('Username', f.username), pw && `Password: ${pw}`, otp && 'One-time code: set', f.notes !== undefined && 'Notes: set'].filter(Boolean) as string[];
  const name = before?.title ? `“${before.title}”` : c.item;
  if (c.op === 'delete') return [`${c.archive ? 'Archive' : 'Delete'} ${name} in ${vaultName(c.vault)}${c.archive ? ' (it can be restored from the archive)' : ' (30 days in Recently Deleted)'}`];
  if (c.op === 'move') return [`Move ${name} from ${vaultName(c.vault)} to ${vaultName(c.to)}`];
  return [`Change ${name} in ${vaultName(c.vault)}`, row('Title', f.title, before?.title), row('Website', f.url, before?.url), row('Username', f.username, before?.username), pw && `Password: ${pw}`, otp && 'One-time code: new', f.notes !== undefined && 'Notes: new'].filter(Boolean) as string[];
}

/** The lines of a signed change, drawn only from the signed text (what the Mac's dialog and the phone show; the
 *  phone has the same in Swift, WebLogins.swift `ShownChange`). */
export function changeLinesOf(p: Pick<ChangePayload, 'change' | 'before' | 'vaults'>): string[] {
  const c = JSON.parse(p.change) as SignedChange;
  return changeLines(c, p.before, (s) => p.vaults[s]?.name ?? s);
}

// A task's way to its person's protected connectors (vault.ts): /vaultmcp/<task>/<connector> on the 127.0.0.1 port,
// with the task's token like /mcp/<task>. Dreamshift passes it to the session in place of the connector (runner.ts).
//
// initialize, ping and tools/list go straight to the person's gateway (it answers them without any access). A tool
// call needs an approval of this task for this connector: read-only tools a read approval, the others one with
// writing. Without one, Dreamshift asks the person (vault.ts request: a push, the sheet when the app opens) and waits
// up to 45 s; then the call goes to the gateway with the approval's access token, and is logged for the phone.
// A kit connector at "Asks you" (vault.ts `kitAccountsOf`) is served the same way; its approval's token is Dreamshift's
// own, and the gateway runs the call with the key or sign-in the kit keeps. Its sign-in sealed to the person's devices
// (connseal.ts): the approval opened it on one of them, and Dreamshift hands it to the gateway once per approval
// (POST /u/<person>/grant, loopback, never in a header or a file); a gateway that restarted since asks for it again.
import { getPerson, isMultiplayer } from './people.ts';
import { getTask } from './store.ts';
import type { Task } from './store.ts';
import { kitText } from './kit.ts';
import { clip, clipDots } from '../shared/text/clip.ts';
import { checkHelperHeaders } from './mcpproxy.ts';
import { gatewayOwned } from './gatewayroute.ts';
// Sealed connectors link their requests to a key request on the person's devices (its hooks register on import).
import './connseal.ts';
import { type Account, type Cred, type Grant, type Mode, accessOf, getGrant, accountLabel, accountOfConnector, allAccountsOf, activeGrant, endForTask, logCall, onGrantChange, pendingGrant, request, revokeGrant, takeRestarted, waitFor } from './vault.ts';

type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Tool = { name: string; annotations?: { readOnlyHint?: boolean }; inputSchema?: Schema };
/** A tool's inputSchema, as far as the call's line reads it: the fields it declares, level by level. */
type Schema = { properties?: Record<string, Schema> };

/** Below the MCP client's own call timeout (about 60 s): past it the agent gets the waiting message, not a timeout. */
const WAIT_MS = 45_000;
/** The person's gateway key, from their kit (run as them), kept for 10 minutes. */
const keys = new Map<string, { key: string; at: number }>();
/** Tests: a person's gateway key without the kit (it runs as that person). */
export const _gatewayKey = (personId: string, key: string) => keys.set(personId, { key, at: Date.now() });
/** The tool lists the gateway gave, per person and connector: which tools only read. */
const toolLists = new Map<string, Tool[]>();

/** The person a task's protected connectors belong to ('' single-user). */
export const vaultPersonOf = (taskId: string) => (isMultiplayer() ? (getTask(taskId)?.owner ?? '') : '');

/** The connectors that ask first a task's session gets: the person's protected accounts that have one and are not at
 *  "Never for agents", and their kit connectors at "Asks you" (vault.ts kitAccountsOf). */
export function protectedConnectors(person: string): { name: string; account: Account }[] {
  return allAccountsOf(person)
    .filter((a) => a.connector && !a.off)
    .map((a) => ({ name: a.connector!, account: a }));
}

/** One protected connector a task may ask for: `name` is its MCP server name in the session (the connector itself
 *  for the owner's, `<connector>_<person>` for a teammate's: connector names never hold `_`, so it cannot clash), `person` whose account it is (and whose phone approves). */
export type TaskVault = { name: string; connector: string; person: string; account: Account };

/** The people whose protected connectors a task may ask for: its owner, and for a Bot its manager and team. Each
 *  approval still goes to the phone of the person whose account it is; nothing is copied to the owner. */
export function vaultPeople(task: Pick<Task, 'owner' | 'bot'> | undefined): string[] {
  if (!isMultiplayer() || !task?.owner) return [''];
  const out = [task.owner, ...(task.bot?.manager ? [task.bot.manager] : []), ...(task.bot?.team ?? [])];
  return [...new Set(out)].filter((p) => p === task.owner || getPerson(p));
}

/** Every protected connector a task's session gets, the owner's first. */
export function taskVaults(task: Pick<Task, 'owner' | 'bot'> | undefined): TaskVault[] {
  const owner = isMultiplayer() ? (task?.owner ?? '') : '';
  const out: TaskVault[] = [];
  const taken = new Set<string>();
  for (const person of vaultPeople(task)) {
    for (const c of protectedConnectors(person)) {
      const name = person === owner ? c.name : `${c.name}_${person}`.slice(0, 60);
      if (taken.has(name)) continue;
      taken.add(name);
      out.push({ name, connector: c.name, person, account: c.account });
    }
  }
  return out;
}

/** The title a request shows on the phone and in the push. A teammate's account: the server says whose Bot asks (the
 *  agent writes the task title and the reason, so it must not be able to pass for the account's own task). */
export function requestTitle(task: Pick<Task, 'owner' | 'title'>, person: string): string {
  if (!isMultiplayer() || !task.owner || person === task.owner) return task.title;
  return `${getPerson(task.owner)?.name ?? task.owner}'s Bot · ${task.title}`;
}

/** Ends the task's requests and accesses for accounts it may no longer use (someone left the Bot's team). */
export function dropStaleGrants(task: Pick<Task, 'id' | 'owner' | 'bot'>): number {
  const ok = new Set(taskVaults(task).map((v) => `${v.person}/${v.account.id}`));
  return endForTask(task.id, (person, account) => ok.has(`${person}/${account}`));
}

/** A task's protected connector by its server name, its connector name (the owner's first) or its email address. */
export function findTaskVault(task: Pick<Task, 'owner' | 'bot'> | undefined, ref: string): TaskVault | undefined {
  const r = ref.trim().toLowerCase();
  const all = taskVaults(task);
  return all.find((v) => v.name === r) ?? all.find((v) => v.connector === r) ?? all.find((v) => !!v.account.email && v.account.email === r);
}

async function gatewayKey(personId: string, connector: string, port?: number): Promise<string> {
  // The key goes only to the person's own gateway (root's systemd socket or their Linux user), never to another user
  // who took the port while it restarted (gatewayroute.ts gatewayOwned).
  if (port !== undefined && !gatewayOwned(port, getPerson(personId)?.linuxUser)) throw new Error('The connector gateway does not answer.');
  const hit = keys.get(personId);
  if (hit && Date.now() - hit.at < 600_000) return hit.key;
  const person = getPerson(personId);
  if (!person) throw new Error('No such person.');
  const out = await kitText(person, ['headers', connector, '--gateway']);
  const auth = checkHelperHeaders(connector, JSON.parse(out)).Authorization;
  if (!auth) throw new Error('No gateway key for this person.');
  keys.set(personId, { key: auth, at: Date.now() });
  return auth;
}

/** The approvals whose credential the gateway has (by gateway port and grant): handed over once. */
const handed = new Set<string>();
/** The gateway's answer to a call of a sealed connector whose credential it has not got (kit/lib/gateway.mjs). */
const CRED_MISSING = -32050;
/** Its answer when the access token the approving device minted ends within two minutes (gateway.mjs MINT_NEEDED). */
const MINT_NEEDED = -32051;

async function handCred(personId: string, port: number, connector: string, grant: { id: string; token: string; until: number; cred: Cred }) {
  const r = await fetch(`http://127.0.0.1:${port}/u/${encodeURIComponent(personId)}/grant`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: await gatewayKey(personId, connector, port) }, body: JSON.stringify({ id: grant.id, token: grant.token, name: connector, cred: grant.cred, until: grant.until }), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`The gateway did not take the sign-in (${r.status}).`);
  handed.add(`${port}/${grant.id}`);
}

/** The gateway drops an approval's credential and the approval's own server now, not at its planned end. */
function dropAt(person: string, port: number, account: string, grantId: string) {
  void gatewayKey(person, account.replace(/^kit_/, ''), port)
    .then((authorization) => fetch(`http://127.0.0.1:${port}/u/${encodeURIComponent(person)}/grant`, { method: 'POST', headers: { 'content-type': 'application/json', authorization }, body: JSON.stringify({ id: grantId, drop: true }), signal: AbortSignal.timeout(10_000) }))
    .catch(() => {});
}
onGrantChange((g) => {
  if (g.state === 'active' || g.state === 'pending') return;
  for (const k of handed) {
    if (!k.endsWith(`/${g.id}`)) continue;
    handed.delete(k);
    dropAt(g.person, Number(k.slice(0, k.indexOf('/'))), g.account, g.id);
  }
});
// After a restart: the approvals that ended with it may still be held by the gateway.
setTimeout(() => {
  for (const g of takeRestarted()) {
    const port = getPerson(g.person)?.gateway.port;
    if (port) dropAt(g.person, port, g.account, g.id);
  }
}, 20_000).unref();

/** The tools of a tools/list answer when it is the whole list: not a page asked with a cursor, not one with more pages
 *  after it, not empty and not an error. Only such a list is kept: a tool missing from it is really not there. */
function wholeList(asked: Msg, r: Msg & { result?: unknown; error?: unknown }): Tool[] | null {
  const res = r.result as { tools?: Tool[]; nextCursor?: unknown } | undefined;
  if (r.error || asked.params?.cursor !== undefined || res?.nextCursor || !Array.isArray(res?.tools) || !res.tools.length) return null;
  return res.tools;
}

/** Primes the gateway's kept answers of a connector before its sign-in is sealed (connseal.ts): initialize and the tool
 *  list, while it can still answer them itself. */
export async function primeTools(personId: string, connector: string): Promise<void> {
  await toGateway(personId, connector, { jsonrpc: '2.0', id: 'prime-init', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'taskdesk', version: '1' } } });
  const ask: Msg = { jsonrpc: '2.0', id: 'prime-list', method: 'tools/list' };
  const tools = wholeList(ask, await toGateway(personId, connector, ask));
  if (tools) toolLists.set(`${personId}/${connector}`, tools);
}

async function toGateway(personId: string, connector: string, msg: Msg, grant?: { id: string; token: string; mode: Mode; until: number; scope?: string; cred?: Cred }): Promise<Msg & { result?: unknown; error?: unknown }> {
  const person = getPerson(personId);
  if (!person) throw new Error('No such person.');
  if (grant?.cred && !handed.has(`${person.gateway.port}/${grant.id}`)) await handCred(personId, person.gateway.port, connector, grant as typeof grant & { cred: Cred });
  const first = await gatewayCall(personId, person.gateway.port, connector, msg, grant);
  const code = (first.error as { code?: number } | undefined)?.code;
  // The gateway restarted since the hand-over: once more with the credential.
  if (grant?.cred && code === CRED_MISSING) {
    await handCred(personId, person.gateway.port, connector, grant as typeof grant & { cred: Cred });
    return gatewayCall(personId, person.gateway.port, connector, msg, grant);
  }
  // The access token the device minted ends: that device refreshes again (connseal.ts remintFor), then once more.
  if (grant?.cred && code === MINT_NEEDED) {
    const g = getGrant(grant.id);
    const { remintFor } = await import('./connseal.ts');
    if (!g || !(await remintFor(g))) return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: `${connector}: the access ran out and the device that approved it did not refresh it. Call the tool again: Dreamshift asks for a new approval.` } } as Msg;
    const now = accessOf(grant.id);
    if (!now?.cred) return first;
    const next = { ...grant, cred: now.cred };
    await handCred(personId, person.gateway.port, connector, next as typeof next & { cred: Cred });
    return gatewayCall(personId, person.gateway.port, connector, msg, next);
  }
  return first;
}

async function gatewayCall(personId: string, port: number, connector: string, msg: Msg, grant?: { id: string; token: string; mode: Mode; until: number; scope?: string }): Promise<Msg & { result?: unknown; error?: unknown }> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: await gatewayKey(personId, connector, port) };
  if (grant) {
    headers['x-taskdesk-grant'] = grant.id;
    headers['x-taskdesk-grant-token'] = grant.token;
    headers['x-taskdesk-grant-mode'] = grant.mode;
    headers['x-taskdesk-grant-expires'] = String(grant.until);
    if (grant.scope) headers['x-taskdesk-grant-scopes'] = grant.scope;
  }
  const r = await fetch(`http://127.0.0.1:${port}/u/${encodeURIComponent(personId)}/mcp/${encodeURIComponent(connector)}`, { method: 'POST', headers, body: JSON.stringify(msg), signal: AbortSignal.timeout(15 * 60_000) });
  if (r.status === 403) keys.delete(personId);
  const text = await r.text();
  try {
    return parseAnswer(text, msg.id) as Msg;
  } catch {
    return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: `gateway ${r.status}` } } as Msg;
  }
}

/** The gateway's answer: JSON, or (a remote connector) an event stream whose data line answers this id. */
export function parseAnswer(text: string, id: Msg['id']): unknown {
  const t = text.trim();
  if (t.startsWith('{') || t.startsWith('[')) return JSON.parse(t);
  const datas = t
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => {
      try {
        return JSON.parse(l.slice(5).trim()) as Msg;
      } catch {
        return null;
      }
    })
    .filter((m): m is Msg => !!m);
  const hit = datas.find((m) => m.id === id && !m.method) ?? datas.find((m) => !m.method);
  if (!hit) throw new Error('no answer');
  return hit;
}

const toolError = (id: Msg['id'], text: string) => ({ jsonrpc: '2.0', id: id ?? null, result: { content: [{ type: 'text', text }], isError: true } });

/** Google tools whose scopes only an approval with writing carries (Apps Script, Gmail settings: SCOPES in vault.ts),
 *  also when the tool itself only reads: a read approval's token never has them. */
const GOOGLE_WRITE_SCOPED = /script|gmail_filter/;

/** The approval a tool call needs: read for read-only tools, except those whose scopes come only with writing. */
export function toolMode(account: Pick<Account, 'provider'>, tool: string, readOnly: boolean): Mode {
  if (!readOnly) return 'write';
  return account.provider === 'google' && GOOGLE_WRITE_SCOPED.test(tool) ? 'write' : 'read';
}

/** Fields that say where a call goes (tier 0), which files it takes (1) or what it destroys (2). Matched on the end of
 *  the field's name in snake_case (camelCase and kebab-case are turned into it first), so only its last word counts:
 *  `file_format` or `path_style` is not one, `sendTo` and `toAddress` are. */
const KEY_TIERS = [
  /(^|_)(to|cc|bcc|recipients?|recipient_list|address(es)?|emails?|phones?|phone_numbers?|chat_ids?|share_with|reply_all|forward\w*|dest|destinations?|targets?|channels?|folders?|paths?|owner|repo|repository|(destination|dest|target|folder|parent|channel|chat|recipient)_ids?|(webhook|endpoint|callback)(_url|_uri)?)$/,
  /(^|_)(attachments?|files?|file_ids?|filenames?|file_names?)$/,
  /(^|_)(delete|force|recursive|permanent(ly)?|overwrite|purge|skip_trash)$/,
];
const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[\s.-]+/g, '_').toLowerCase();
const tierOf = (name: string) => KEY_TIERS.findIndex((re) => re.test(snake(name)));
/** The whole line at most: what the request keeps (vault.ts `request`) holds all of it. */
const LINE_MAX = 300;
/** Key fields and other fields looked at with their values, each; more are counted. */
const MAX_FIELDS = 200;
/** Characters that could hide or reorder what the person reads: control, format (bidi, zero-width), line and
 *  paragraph separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const plain = (s: string) => s.replace(HIDDEN, '');
/** A field's name, cut; in quotes when it holds anything but letters, digits, `_`, `.` and `-`, with a hidden
 *  character written out (`\u202e`): a name that only looks like `to` does not read as `to`. */
const showName = (k: string) => {
  if (/^[A-Za-z0-9_.-]+$/.test(k)) return clipDots(k, 32);
  return JSON.stringify(clipDots(k.replace(HIDDEN, (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, '0')}`), 32)).replace(/\\\\u/g, '\\u');
};
/** A string value, cut and in quotes: a comma inside it cannot pass for the line's own separator. */
const showString = (s: string, max: number) => JSON.stringify(clipDots(plain(s), max));
/** An address cut at its name, not its domain, when the domain fits: `someone.lo…@example.com`. */
function showAddress(s: string, max: number): string {
  const t = plain(s);
  const at = t.lastIndexOf('@');
  const domain = at > 0 ? t.slice(at) : '';
  if (t.length <= max || !domain || domain.length > max - 4) return showString(t, max);
  return JSON.stringify(`${clipDots(t.slice(0, at), max - domain.length)}${domain}`);
}
/** JSON of a value, cut, built from at most four items per level and three levels ("…" past them): a big or deep
 *  value costs no more than a small one. */
function brief(v: unknown, depth = 0): string {
  if (typeof v === 'string') return JSON.stringify(v.length > 200 ? clip(v, 200) : v);
  if (!v || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (depth >= 3) return '…';
  const more = (n: number) => (n > 4 ? ',…' : '');
  if (Array.isArray(v)) return `[${v.slice(0, 4).map((x) => brief(x, depth + 1)).join(',')}${more(v.length)}]`;
  const keys = Object.keys(v);
  return `{${keys.slice(0, 4).map((k) => `${JSON.stringify(k)}:${brief((v as Record<string, unknown>)[k], depth + 1)}`).join(',')}${more(keys.length)}}`;
}
const showJson = (v: unknown, max: number) => clipDots(plain(brief(v)), max);
/** The address, e-mail, path or name an object stands for, if it has one. */
function nameOf(x: unknown): string | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  const ea = o.emailAddress as Record<string, unknown> | undefined;
  const pick = [ea?.address, o.address, o.email, o.path, o.name, o.filename].find((v) => typeof v === 'string');
  return typeof pick === 'string' ? pick : null;
}
type ItemKey = { label: string; v: unknown; t: number; own: boolean };
/** keysOf's answers during one callSummary (each item is looked at once, however often the line is fitted). */
let keyCache: WeakMap<object, ItemKey[]> | null = null;
/** How many levels further in than an item's own keysOf looks (each object once per line: `keyCache`). */
const ITEM_DEPTH = 8;
/** A recipient's own name (`to`, `cc`, `bcc`, `recipients`, `send_to`): first among key fields of its tier. */
const RECIPIENT = /(^|[_.])(to|cc|bcc|recipients?)$/i;
/** The key fields of an object: all its own, then those up to ITEM_DEPTH levels further in, level by level, also inside
 *  lists of objects (by dotted name, `meta.to`, `meta.0.to`; a name of its own holding a `.` is quoted, so it cannot
 *  pass for a path); by tier, recipients' own names first, own before deeper. */
function keysOf(o: Record<string, unknown>): ItemKey[] {
  const hit = keyCache?.get(o);
  if (hit) return hit;
  const out: ItemKey[] = [];
  const seg = (k: string) => (k.includes('.') ? JSON.stringify(clipDots(plain(k), 32)) : showName(k));
  let level: { x: unknown; prefix: string }[] = [];
  for (const [k, v] of Object.entries(o)) {
    const t = tierOf(k);
    if (t >= 0) out.push({ label: seg(k), v, t, own: true });
    else if (v && typeof v === 'object') level.push({ x: v, prefix: `${seg(k)}.` });
  }
  for (let depth = 1; depth <= ITEM_DEPTH && level.length; depth++) {
    const next: typeof level = [];
    for (const { x, prefix } of level) {
      if (Array.isArray(x)) {
        for (let i = 0; i < x.length; i++) if (x[i] && typeof x[i] === 'object') next.push({ x: x[i], prefix: `${prefix}${i}.` });
        continue;
      }
      for (const k of Object.keys(x as object)) {
        const v = (x as Record<string, unknown>)[k];
        const t = tierOf(k);
        if (t >= 0) out.push({ label: `${prefix}${seg(k)}`, v, t, own: false });
        else if (v && typeof v === 'object') next.push({ x: v, prefix: `${prefix}${seg(k)}.` });
      }
    }
    level = next;
  }
  const rec = (e: ItemKey) => Number(RECIPIENT.test(e.label));
  out.sort((x, y) => x.t - y.t || rec(y) - rec(x) || Number(y.own) - Number(x.own));
  keyCache?.set(o, out);
  return out;
}
/** At most this many key fields of one list item show ("+N" for the others). */
const ITEM_KEYS = 3;
/** An item of a key field's list, shown: an entry that is only an address as that address; else every key field of
 *  its own and those further in (`{to: "outside@…", path: "/x"}`, `{meta.to: …}`, each value short, at most
 *  ITEM_KEYS of them and "+N"); else the address, e-mail, path or name it stands for; else a short JSON of it (shown as it is, not quoted
 *  again). Two levels of items at most; deeper ones are JSON. */
function showItem(x: unknown, max: number, tier: number, depth = 0): string {
  if (typeof x === 'string') return tier === 0 ? showAddress(x, max) : showString(x, max);
  if (x && typeof x === 'object' && !Array.isArray(x) && depth < 2) {
    const o = x as Record<string, unknown>;
    const keys = keysOf(o);
    // An entry that is only an address (`{emailAddress: {address}}`, `{email}`, nothing else that counts) shows as it.
    // Only when every key field holds that one address: a plain string, or `{address}` (with a `name` at most).
    const addressOf = (v: unknown) => {
      if (typeof v === 'string') return v;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
      const e = v as Record<string, unknown>;
      return typeof e.address === 'string' && Object.keys(e).every((k) => k === 'address' || k === 'name') ? e.address : null;
    };
    const only = keys.length ? addressOf(keys[0].v) : null;
    if (only !== null && keys.every((e) => /^(emailAddress|address|email)$/.test(e.label) && addressOf(e.v) === only)) return showKey(only, max, tier, depth);
    if (keys.length) {
      const shown = keys.slice(0, ITEM_KEYS).map((e) => `${e.label}: ${showKey(e.v, Math.min(max, 24), e.t, depth + 1)}`);
      return `{${shown.join(', ')}${keys.length > ITEM_KEYS ? `, +${keys.length - ITEM_KEYS}` : ''}}`;
    }
  }
  const name = nameOf(x);
  return name !== null ? showItem(name, max, tier) : showJson(x, max);
}
/** Whether a list item is an object with key fields of its own (or a little further in). */
const holdsKeys = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x) && keysOf(x as Record<string, unknown>).length > 0;
/** A key field's value, each value at most `max` long: its values, not a count ("+2" for those that do not fit). A
 *  recipient string with commas counts as its addresses; an object shows the address or name it stands for. In a list
 *  of objects, the items with key fields come first (in their order), so a recipient in a later item is not counted away. */
function showKey(v: unknown, max: number, tier: number, depth = 0): string {
  const list = Array.isArray(v) ? v : tier === 0 && typeof v === 'string' && v.includes(',') ? v.split(',').filter((s) => s.trim()).map((s) => s.trim()) : null;
  if (!list) return typeof v === 'string' || (v && typeof v === 'object') ? showItem(v, max, tier, depth) : showJson(v, max);
  // The first three items with key fields, wherever they stand in the list, then the others in their order.
  const keyed: unknown[] = [];
  for (let i = 0; i < list.length && keyed.length < 3; i++) if (holdsKeys(list[i])) keyed.push(list[i]);
  const ordered = keyed.length ? [...keyed, ...list.slice(0, 3).filter((x) => !keyed.includes(x))] : list;
  const shown = ordered.slice(0, 3).map((x) => showItem(x, max, tier, depth));
  return `[${shown.join(', ')}${list.length > 3 ? `, +${list.length - 3}` : ''}]`;
}
const showOther = (v: unknown) => (Array.isArray(v) && v.length > 1 ? `${v.length} items` : typeof v === 'string' ? showString(v, 40) : showJson(v, 40));

type Field = { path: string; value: unknown; tier: number; declared: boolean; described: boolean };
/** A call's fields as leaves, in one pass over the call: objects are walked three levels deep
 *  (`body.Message.toRecipients`); a deeper object or a list of objects is one field, a key field when a key name is
 *  anywhere inside it. `declared`: the tool's inputSchema has the path, where it names fields at that level. */
function leaves(args: Record<string, unknown>, schema: Schema | undefined): Field[] {
  const out: Field[] = [];
  type Node = { value: unknown; path: string; key: string; depth: number; schema: Schema | undefined; declared: boolean; described: boolean; owner?: Field };
  const stack: Node[] = Object.entries(args).reverse().map(([k, v]) => ({ value: v, path: k, key: k, depth: 0, schema, declared: true, described: true }));
  while (stack.length) {
    const n = stack.pop()!;
    const props = n.owner ? undefined : n.schema?.properties;
    const declared = n.owner ? true : n.declared && (!props || Object.hasOwn(props, n.key));
    const below = props && Object.hasOwn(props, n.key) ? props[n.key] : undefined;
    // Described: the schema names every level of the path (a level it says nothing about only declares).
    const described = n.described && !!below;
    const obj = n.value && typeof n.value === 'object' ? (n.value as Record<string, unknown>) : null;
    let owner = n.owner;
    if (owner) {
      const t = n.key ? tierOf(n.key) : -1;
      if (t >= 0 && (owner.tier < 0 || t < owner.tier)) owner.tier = t;
    } else if (!(obj && !Array.isArray(obj) && n.depth < 2 && Object.keys(obj).length)) {
      owner = { path: n.path, value: n.value, tier: tierOf(n.key), declared, described };
      out.push(owner);
    }
    if (!obj) continue;
    const kids = Array.isArray(obj) ? obj.map((v, i) => [String(i), v] as const) : Object.entries(obj);
    for (let i = kids.length - 1; i >= 0; i--) {
      const [k, v] = kids[i];
      // Items of a list carry no name of their own: only names inside them count.
      if (owner && Array.isArray(obj) && !(v && typeof v === 'object')) continue;
      stack.push({ value: v, path: owner ? '' : `${n.path}.${k}`, key: Array.isArray(obj) ? '' : k, depth: n.depth + 1, schema: below, declared, described, owner });
    }
  }
  return out;
}

/** How many of `lengths` fit into `room`, joined by ", " (a running sum, no line built). */
function fitting(lengths: number[], room: number): number {
  let used = 0;
  for (let i = 0; i < lengths.length; i++) {
    used += lengths[i] + (i ? 2 : 0);
    if (used > room) return i;
  }
  return lengths.length;
}

/** A short, readable line of a tool call for the person's phone: its name and its fields. Fields that say where it
 *  goes, which files it takes or what it deletes come first, those of the same name and value once with a count
 *  (`to ×40`); when they do not fit with their values, their values get shorter, then the rest show by name only
 *  (`also: bcc, path`), and those that do not fit even so are counted. Key fields the tool's inputSchema does not
 *  declare are named apart (`undeclared: …`); other fields that do not fit are counted (`+2 more`), undeclared ones
 *  apart. `unlisted`: the tool is not in the connector's saved list. The line stays within what the request keeps. */
export function callSummary(tool: string, args: unknown, opts: { schema?: Schema; unlisted?: boolean } = {}): string {
  keyCache = new WeakMap();
  try {
    return summaryOf(tool, args, opts);
  } finally {
    keyCache = null;
  }
}

function summaryOf(tool: string, args: unknown, opts: { schema?: Schema; unlisted?: boolean }): string {
  const top = Object.fromEntries(Object.entries((args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>).filter(([k]) => !/^user_google_email$|^account$/.test(k)));
  const all = leaves(top, opts.schema?.properties ? opts.schema : undefined);
  // Key fields of the same last name and value once, with how often; by tier, then those at paths the schema names
  // before those under a level it does not describe, then names of fewer words first (a plain `bcc` before any number
  // of `r1_to`, `r2_to` put ahead of it).
  const groups = new Map<string, Field & { count: number }>();
  for (const f of all) {
    if (f.tier < 0) continue;
    const id = `${f.tier}\u0000${f.declared}\u0000${f.described}\u0000${f.path.split('.').at(-1)}\u0000${showJson(f.value, 200)}`;
    const g = groups.get(id);
    if (g) g.count++;
    else groups.set(id, { ...f, count: 1 });
  }
  const words = (f: Field) => snake(f.path.split('.').at(-1) ?? '').split('_').length;
  const keyed = [...groups.values()].sort((a, b) => a.tier - b.tier || Number(b.described) - Number(a.described) || words(a) - words(b));
  const keys = keyed.filter((f) => f.declared).slice(0, MAX_FIELDS);
  const undeclaredKeys = keyed.filter((f) => !f.declared);
  const others = all.filter((f) => f.tier < 0 && f.declared);
  const undeclaredOthers = all.filter((f) => f.tier < 0 && !f.declared).length;
  const keyOver = keyed.filter((f) => f.declared).length - keys.length;
  const head = `${clipDots(plain(tool), 64)}${opts.unlisted ? " (not in the connector's list)" : ''}`;
  const label = (f: Field & { count?: number }) => `${showName(f.path)}${(f.count ?? 1) > 1 ? ` ×${f.count}` : ''}`;
  const tail = (more: number) => [...(more ? [`+${more} more`] : []), ...(undeclaredOthers ? [`+${undeclaredOthers} field${undeclaredOthers === 1 ? '' : 's'} the tool does not declare`] : [])];
  // Room for the fields: the head, " (", ")" and what the end may say at most.
  const reserve = tail(others.length).reduce((n, t) => n + t.length + 2, 0);
  const undeclaredMin = undeclaredKeys.length ? `undeclared: +${undeclaredKeys.length} more`.length + 2 : 0;
  let room = LINE_MAX - head.length - 3 - reserve - undeclaredMin;
  const parts: string[] = [];
  const width = [40, 28, 16].find((w) => fitting(keys.map((f) => label(f).length + 2 + showKey(f.value, w, f.tier).length), room) === keys.length && !keyOver);
  const used = (p: string[]) => p.reduce((n, x, i) => n + x.length + (i ? 2 : 0), 0);
  if (width) parts.push(...keys.map((f) => `${label(f)}: ${showKey(f.value, width, f.tier)}`));
  else {
    // Not all with values: the first ones with short values, the others by name; the room for "also: …, +N more such
    // fields" is kept first.
    const short = keys.map((f) => `${label(f)}: ${showKey(f.value, 16, f.tier)}`);
    const alsoRoom = `also: +${keys.length + keyOver} more such fields`.length + 2;
    const n = fitting(short.map((x) => x.length), room - alsoRoom);
    const names = keys.slice(n).map(label);
    const m = fitting(names.map((x) => x.length), room - used(short.slice(0, n)) - alsoRoom - (n ? 2 : 0));
    const left = names.length - m + keyOver;
    parts.push(...short.slice(0, n), ...(names.length || keyOver ? [`also: ${[...names.slice(0, m), ...(left ? [`+${left} more such fields`] : [])].join(', ')}`] : []));
  }
  room -= used(parts) + (parts.length ? 2 : 0);
  room += undeclaredMin;
  if (undeclaredKeys.length) {
    const names = undeclaredKeys.map(label);
    const k = fitting(names.map((x) => x.length), room - undeclaredMin - 2);
    const block = `undeclared: ${[...names.slice(0, k), ...(names.length - k ? [`+${names.length - k} more`] : [])].join(', ')}`;
    parts.push(block);
    room -= block.length + 2;
  }
  const shownOthers = others.slice(0, MAX_FIELDS).map((f) => `${showName(f.path)}: ${showOther(f.value)}`);
  const o = fitting(shownOthers.map((x) => x.length), room);
  parts.push(...shownOthers.slice(0, o), ...tail(others.length - o));
  return parts.length ? `${head} (${parts.join(', ')})` : head;
}

/** One JSON-RPC message of a task's session to one of its person's protected connectors. */
export async function handleVaultMcp(taskId: string, connector: string, msg: Msg): Promise<unknown | null> {
  if (msg.id === undefined || msg.id === null) return null;
  const task = getTask(taskId);
  if (!task) return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown chat' } };
  const v = taskVaults(task).find((x) => x.name === connector);
  const account = v && accountOfConnector(v.person, v.connector);
  if (!v || !account) return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `${connector} is not a connector of this chat that asks you` } };
  const personId = v.person;
  connector = v.connector;
  const listKey = `${personId}/${connector}`;
  try {
    if (msg.method !== 'tools/call') {
      const r = await toGateway(personId, connector, msg);
      const tools = msg.method === 'tools/list' ? wholeList(msg, r) : null;
      if (tools) toolLists.set(listKey, tools);
      return r;
    }
    const tool = String(msg.params?.name ?? '');
    let list = toolLists.get(listKey);
    let whole = !!list;
    if (!list) {
      const ask: Msg = { jsonrpc: '2.0', id: 'list', method: 'tools/list' };
      const r = await toGateway(personId, connector, ask);
      const got = wholeList(ask, r);
      if (got) toolLists.set(listKey, got);
      whole = !!got;
      list = got ?? (r.result as { tools?: Tool[] } | undefined)?.tools ?? [];
    }
    // A tool the list does not have goes on as one that writes; when the list is whole, its line says it is not in it.
    const def = list.find((t) => t.name === tool);
    const summary = callSummary(tool, msg.params?.arguments, { schema: def?.inputSchema, unlisted: !def && whole });
    const mode = toolMode(account, tool, def?.annotations?.readOnlyHint === true);
    if (mode === 'write' && !account.write) {
      return toolError(msg.id, `${tool} changes data in ${accountLabel(account)}, which may only be read (writing was not allowed when it was added on the phone). Use read-only tools, or ask the person to add the account again on the phone with writing on.`);
    }
    let g: Grant | undefined = activeGrant(taskId, account.id, mode, personId);
    if (!g) {
      // Ask (unless this task asked already: parallel calls share that one request), then wait for the answer.
      const open = pendingGrant(taskId, account.id, mode, personId) ?? request({ person: personId, taskId, taskTitle: requestTitle(task, personId), account, mode, reason: summary, minutes: 30 });
      const after = await waitFor(open.id, WAIT_MS);
      if (after?.state === 'denied') return toolError(msg.id, `The person denied access to ${connector}. Accept it; do not try another way to reach ${account.kind === 'connector' ? 'it' : account.email}.`);
      if (after?.state === 'ended' && after.endedBy === 'error') return toolError(msg.id, `The person approved, but the phone could not make the access to ${connector}: ${after.error ?? 'unknown error'} This is not a denial: call the tool again to ask again.`);
      if (after?.state !== 'active') return toolError(msg.id, `${connector} asks the person first: waiting for their approval on their phone or computer (${mode === 'write' ? 'read and write' : 'read only'}). End your turn now with one short line saying so; Dreamshift sends you a message when they decide, then call the tool again.`);
      g = after;
    }
    const access = accessOf(g.id);
    if (!access) return toolError(msg.id, `The access to ${connector} is over. Call the tool again to ask anew.`);
    const r = await toGateway(personId, connector, msg, { id: g.id, token: access.token, mode: g.mode, until: access.until, scope: access.scope, cred: access.cred });
    const result = r.result as { isError?: boolean; content?: { text?: string }[] } | undefined;
    const err = r.error as { message?: string } | undefined;
    const text = err?.message ?? (result?.isError ? (result.content?.[0]?.text ?? '') : '');
    logCall(g.id, { tool: summary, status: err || result?.isError ? 'error' : 'ok', ...(text ? { detail: text } : {}) });
    // The provider refused the access (revoked, ran out): this approval is over.
    // A kit connector's 401 is about the kit's own key or sign-in, not the approval: that stays.
    if (account.kind !== 'connector' && /\b401\b|invalid_grant|unauthenticated|invalid credentials|token (has )?expired/i.test(text)) revokeGrant(g.id);
    return r;
  } catch (e) {
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: (e as Error).message } };
  }
}

/** For the agent's own `protected_access`: an approval asked ahead, with a reason. */
export function askAhead(taskId: string, connectorOrEmail: string, reason: string, opts: { write?: boolean; minutes?: number }) {
  const task = getTask(taskId);
  if (!task) throw new Error('No such chat.');
  const v = findTaskVault(task, connectorOrEmail);
  if (!v) throw new Error(`"${connectorOrEmail}" is not a connector of this chat that asks you. Those that ask you: ${taskVaults(task).map((c) => (c.account.kind === 'connector' ? c.name : `${c.name} (${c.account.email})`)).join(', ') || 'none'}.`);
  const { account, person: personId } = v;
  const mode: Mode = opts.write ? 'write' : 'read';
  const have = activeGrant(taskId, account.id, mode, personId);
  if (have) return { grant: have, account, vault: v, already: true };
  const g = pendingGrant(taskId, account.id, mode, personId) ?? request({ person: personId, taskId, taskTitle: requestTitle(task, personId), account, mode, reason, minutes: opts.minutes });
  return { grant: g, account, vault: v, already: false };
}

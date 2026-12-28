// The Mac's way into the person's 1Password vaults: the official 1Password SDK (@1password/sdk, Node, a WASM core)
// through the shared server/vaultops.cjs, which the iPhone runs too (ios/Dreamshift/OnePassword.swift). One client
// per token, kept for a while (each sign-in costs about eight requests, and family accounts allow service accounts
// only 1,000 a day). Tokens come from the Keychain (macitemlogins.ts) and stay in this process.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { CardMeta, CardSecrets, ItemMeta, ItemSecrets } from './onepass.ts';
import type { ItemChange } from './itemlogins.ts';

export type Overview = { id: string; title: string; kind: 'login' | 'card'; hosts: string[]; version: number };
export type Read = { kind: 'login'; meta: ItemMeta; secrets: ItemSecrets } | { kind: 'card'; meta: CardMeta; secrets: CardSecrets };
/** What a device keeps of an item between list syncs (no secrets): its version and what the list shows. */
export type Known = { version: number; meta: ItemMeta | CardMeta; kind: 'login' | 'card'; reader?: number };
export type Listing = { index: ItemMeta[]; cards: CardMeta[]; known: Record<string, Known>; failed: string; changed: number };
type Client = { vaults: { list(): Promise<{ id: string; title: string }[]> }; items: unknown };
export type Ops = {
  vaultOf(client: Client, name?: string): Promise<{ id: string; title: string }>;
  overview(client: Client, vaultId: string): Promise<Overview[]>;
  listing(client: Client, vaultId: string, known: Record<string, Known>): Promise<Listing>;
  read(client: Client, vaultId: string, id: string): Promise<Read | null>;
  readMany(client: Client, vaultId: string, ids: string[]): Promise<Read[]>;
  change(sdk: unknown, vaults: Record<string, { client: Client; vaultId: string }>, c: ItemChange, secrets?: { password?: string; otp?: string }): Promise<{ ok: boolean; item?: string; error?: string }>;
};

const require = createRequire(import.meta.url);
let ops: Ops = require('./vaultops.cjs') as Ops;
type Sdk = { createClient(c: { auth: string; integrationName: string; integrationVersion: string }): Promise<Client> };
let loadSdk: () => Promise<Sdk> = async () => (await import('@1password/sdk')) as unknown as Sdk;
let sdkMod: Sdk | null = null;
const sdk = async () => (sdkMod ??= await loadSdk());

/** For tests: a fake SDK and, optionally, other ops. */
export const _setSdk = (fn: () => Promise<unknown>, o?: Ops) => {
  loadSdk = fn as () => Promise<Sdk>;
  sdkMod = null;
  clients.clear();
  if (o) ops = o;
};

const CLIENT_MS = 30 * 60_000;
const clients = new Map<string, { at: number; c: Promise<{ client: Client; vaultId: string; title: string }> }>();
/** The client for this token and the one vault it reads (made once, then reused for CLIENT_MS). */
export function clientFor(token: string, name: string): Promise<{ client: Client; vaultId: string; title: string }> {
  // Per token and vault: a client is bound to the vault it was made for.
  const key = createHash('sha256').update(`${name}\n${token}`).digest('hex');
  const had = clients.get(key);
  if (had && Date.now() - had.at < CLIENT_MS) return had.c;
  const c = (async () => {
    const client = await (await sdk()).createClient({ auth: token, integrationName: 'Dreamshift', integrationVersion: '1' });
    const v = await ops.vaultOf(client, name);
    return { client, vaultId: v.id, title: v.title };
  })();
  clients.set(key, { at: Date.now(), c });
  // A failed sign-in is not kept.
  c.catch(() => clients.get(key)?.c === c && clients.delete(key));
  return c;
}

const msg = (e: unknown) => {
  const m = (e as Error)?.message ?? String(e);
  return new Error(m.startsWith('1Password') ? m : `1Password: ${m}`.slice(0, 300));
};

export async function overview(token: string, name: string): Promise<Overview[]> {
  try {
    const { client, vaultId } = await clientFor(token, name);
    return await ops.overview(client, vaultId);
  } catch (e) {
    throw msg(e);
  }
}
/** The vault's list for the server, reading only new or changed items (vaultops.cjs listing). */
export async function listing(token: string, name: string, known: Record<string, Known>): Promise<Listing & { title?: string }> {
  try {
    const { client, vaultId, title } = await clientFor(token, name);
    // `title`: the vault's name in 1Password now (renamed there: the server shows the new name).
    return { ...(await ops.listing(client, vaultId, known)), title };
  } catch (e) {
    throw msg(e);
  }
}
export async function read(token: string, name: string, id: string): Promise<Read | null> {
  try {
    const { client, vaultId } = await clientFor(token, name);
    return await ops.read(client, vaultId, id);
  } catch (e) {
    throw msg(e);
  }
}
export async function readMany(token: string, name: string, ids: string[]): Promise<Read[]> {
  if (!ids.length) return [];
  try {
    const { client, vaultId } = await clientFor(token, name);
    return await ops.readMany(client, vaultId, ids);
  } catch (e) {
    throw msg(e);
  }
}
/** One change. `vaults`: the token and name of the change's vault and, for a move, of its target (by slug). */
export async function change(c: ItemChange, vaults: Record<string, { token: string; name: string }>, secrets?: { password?: string; otp?: string }): Promise<{ ok: boolean; item?: string; error?: string }> {
  try {
    const from = vaults[c.vault];
    if (!from) return { ok: false, error: `No token for ${c.vault} on this Mac.` };
    const vs: Record<string, { client: Client; vaultId: string }> = { [c.vault]: await clientFor(from.token, from.name) };
    if (c.op === 'move') {
      const to = vaults[c.to];
      if (!to) return { ok: false, error: `No token for ${c.to} on this Mac.` };
      vs[c.to] = await clientFor(to.token, to.name);
    }
    return await ops.change(await sdk(), vs, c, secrets);
  } catch (e) {
    return { ok: false, error: msg(e).message };
  }
}

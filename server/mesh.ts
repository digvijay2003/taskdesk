// The Taskdesk network (server mode): Taskdesk's own replacement for a Tailscale account. The server runs its own
// coordination server (Headscale) and a node of its own on it (a second tailscaled, userspace), set up by
// scripts/server/mesh.sh; the desktop and phone apps carry the client inside (mesh/, Go). docs/mesh.md is the spec.
//
// Here: who may join and how. Each person is one Headscale user named `<person id>@taskdesk.invalid` (`.invalid` can
// never be a real email domain, so no Tailscale login can look like it); `tailscale serve` on the mesh node forwards
// that name as Tailscale-User-Login, and personByLogin (people.ts) maps it to the person. Only Taskdesk makes these
// users (through Headscale's unix socket, which only root and the service may open), so the name is a fact, not a claim.
//
// An invite link carries the control URL, the server's name on the mesh and a one-time key of the person's own user,
// valid for 30 minutes. Only the person may get one (never an agent: an agent could add a machine it controls as the
// person's device). The key never goes into a log or a task event.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Ctx } from './ctx.ts';
import { isMultiplayer } from './people.ts';

export const MESH_DOMAIN = 'taskdesk.invalid';
/** The Headscale user of the single person of a server without people.json. */
export const SOLO_USER = 'owner';

/** The mesh is set up on this server: the control URL (https://<public host>) and the server's name on it. */
export function meshConfig(env = process.env): { control: string; target: string; mobileTarget: string } | null {
  const control = env.TASKDESK_MESH_CONTROL?.trim();
  const name = env.TASKDESK_MESH_NAME?.trim();
  if (!control || !name || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(control) || !/^[a-z0-9.-]+$/i.test(name)) return null;
  return { control, target: `${name}:80`, mobileTarget: `${name}:${Number(env.TASKDESK_MOBILE_PORT ?? 5272)}` };
}

/** Why a request that names no person of this server is refused (index.ts): on a server with the Taskdesk network the
 *  way in is an invite link, not a Tailscale login (`api`: the JSON error, else the page's text). Pure. */
export function notAPersonText(api: boolean, mesh: boolean): string {
  if (mesh)
    return api
      ? 'Forbidden: this device is not on this server\'s Taskdesk network as one of its people. Connect to it with an invite link from Settings › Places › Taskdesk network on a device that is in already (or sign in with a Tailscale login of this server).'
      : 'Forbidden: open Taskdesk in the desktop app or the phone app after connecting to this server\'s Taskdesk network with an invite link from Settings › Places › Taskdesk network on a device that is in already (or through its Tailscale name with a login of this server).';
  return api ? 'Forbidden: sign in with a Tailscale login of this server.' : 'Forbidden: open Taskdesk through its Tailscale name with a login of this server.';
}

/** The login the mesh node names for a person's devices. */
export const meshLogin = (personId: string) => `${personId}@${MESH_DOMAIN}`;

/** The person id a mesh login stands for, or null (not a mesh login). */
export function personOfMeshLogin(login: string): string | null {
  const m = /^([a-z0-9][a-z0-9-]{0,62})@taskdesk\.invalid$/.exec(login.toLowerCase());
  return m ? m[1] : null;
}

/** Runs the Headscale CLI (JSON output). Tests swap it. */
export type Headscale = (args: string[]) => Promise<unknown>;
const HEADSCALE_BIN = () => process.env.TASKDESK_HEADSCALE_BIN || '/usr/local/bin/headscale';
const realHeadscale: Headscale = (args) =>
  new Promise((resolve, reject) => {
    execFile(HEADSCALE_BIN(), [...args, '-o', 'json', '--force'], { timeout: 15_000, env: { PATH: '/usr/bin:/bin' } }, (err, out, errOut) => {
      if (err) return reject(new Error(`headscale ${args[0]} ${args[1] ?? ''}: ${String(errOut || err.message).trim().split('\n')[0]}`));
      try {
        resolve(JSON.parse(String(out) || 'null'));
      } catch {
        reject(new Error(`headscale ${args[0]}: unexpected output`));
      }
    });
  });
let headscale: Headscale = realHeadscale;
export function setHeadscaleForTest(fn: Headscale | null) {
  headscale = fn ?? realHeadscale;
}

type HsUser = { id: number | string; name: string };
type HsNode = { id: number | string; name?: string; given_name?: string; givenName?: string; user?: { name?: string }; ip_addresses?: string[]; ipAddresses?: string[]; last_seen?: unknown; lastSeen?: unknown; online?: boolean; tags?: string[] };

/** An agent (or another task's agent through `api`) asks: never for joining or removing devices. Single-user: the
 *  person's own clicks act as 'system' (LOCAL_CTX), an agent as 'agent' or with `via`. */
const byAgent = (ctx: Ctx) => ctx.actor.kind === 'agent' || !!ctx.via;

/** The Headscale user of a context (the person, or the one owner of a server without people.json). */
function userFor(ctx: Ctx): string | null {
  if (isMultiplayer()) return ctx.person ? meshLogin(ctx.person) : null;
  return ctx.person === null ? meshLogin(SOLO_USER) : null;
}

async function userId(name: string, create: boolean): Promise<string | null> {
  const users = ((await headscale(['users', 'list'])) as HsUser[] | null) ?? [];
  const hit = users.find((u) => u.name === name);
  if (hit) return String(hit.id);
  if (!create) return null;
  const made = (await headscale(['users', 'create', name])) as HsUser;
  return String(made.id);
}

export type JoinResult = { ok: true; code: string; control: string; target: string; expires: string } | { ok: false; status: number; error: string };

/** An invite link for one new device of the person. `kind`: which server address the device needs (the phone apps
 *  talk to the phone listener). */
export async function joinCode(ctx: Ctx, kind: 'desktop' | 'phone' = 'desktop', now = Date.now()): Promise<JoinResult> {
  const cfg = meshConfig();
  if (!cfg) return { ok: false, status: 409, error: 'The Taskdesk network is not set up on this server (scripts/server/mesh.sh).' };
  if (byAgent(ctx)) return { ok: false, status: 403, error: 'Only the person can add a device: Settings › Places › Taskdesk network.' };
  const user = userFor(ctx);
  if (!user) return { ok: false, status: 403, error: 'Forbidden' };
  const id = await userId(user, true);
  const key = (await headscale(['preauthkeys', 'create', '--user', String(id), '--expiration', '30m'])) as { key?: string; id?: number | string };
  if (!key?.key) return { ok: false, status: 502, error: 'Headscale made no key.' };
  if (key.id != null) rememberKey(String(key.id), { user, kind, at: now });
  const target = kind === 'phone' ? cfg.mobileTarget : cfg.target;
  const q = new URLSearchParams({ control: cfg.control, target, key: key.key });
  return { ok: true, code: `taskdesk://join?${q.toString()}`, control: cfg.control, target, expires: new Date(now + 30 * 60_000).toISOString() };
}

// Which keys the person made themselves (key id → user, kind, when; never the key). A computer that joins with one of
// their desktop keys is theirs by their own click (the code is the person's only, never an agent's), so the channel to
// it is paired at once instead of asking again (macchannel.ts ownJoin). Kept 30 days, far past a key's 30 minutes.
type KeyNote = { user: string; kind: 'desktop' | 'phone'; at: number };
const KEYS_FILE = () => path.join(process.env.TASKDESK_DATA ?? path.join(os.homedir(), '.taskdesk'), 'mesh-keys.json');
const KEEP_MS = 30 * 24 * 3600_000;
/** The desktop codes root made for a person's first device (scripts/server/mesh.sh --join: the code on the setup page
 *  of a new server, taskdesk-claim's fresh ones, `sudo taskdesk-join`). The service never writes it. Only root makes
 *  these codes and only for the person named, so a computer that joined with one is that person's as surely as with a
 *  code from the app (before this file, the first computer of every new server asked for an OK nobody expected). */
const ROOT_KEYS_FILE = () => path.join(path.dirname(KEYS_FILE()), 'mesh-join-keys.json');
function readFileKeys(file: string): Record<string, KeyNote> {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, KeyNote>) : {};
  } catch {
    return {};
  }
}
const readKeys = (): Record<string, KeyNote> => readFileKeys(KEYS_FILE());
/** Every code the person made: the app's and root's. */
const allKeys = (): Record<string, KeyNote> => ({ ...readFileKeys(ROOT_KEYS_FILE()), ...readKeys() });
function rememberKey(id: string, note: KeyNote) {
  const keys = readKeys();
  for (const [k, v] of Object.entries(keys)) if (!(note.at - v.at < KEEP_MS)) delete keys[k];
  keys[id] = note;
  const file = KEYS_FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * The mesh node `nodeId` is a computer the person joined with a desktop code of their own: its Headscale user is the
 * person's and the one-time key it registered with is one this server made for them as a desktop code. Anything else
 * (a Tailscale node, a phone code, another person's key, a key made outside Taskdesk, Headscale away): false.
 */
export async function joinedWithOwnCode(person: string | null, nodeId: string): Promise<boolean> {
  if (!meshConfig() || !/^\d+$/.test(nodeId)) return false;
  const user = isMultiplayer() ? (person ? meshLogin(person) : null) : person === null ? meshLogin(SOLO_USER) : null;
  if (!user) return false;
  let nodes: (HsNode & { pre_auth_key?: { id?: number | string } | null; preAuthKey?: { id?: number | string } | null })[];
  try {
    nodes = ((await headscale(['nodes', 'list'])) as typeof nodes | null) ?? [];
  } catch {
    return false;
  }
  const n = nodes.find((x) => String(x.id) === nodeId);
  if (!n || n.user?.name !== user || (n.tags ?? []).length) return false;
  const keyId = (n.pre_auth_key ?? n.preAuthKey)?.id;
  if (keyId == null) return false;
  const note = allKeys()[String(keyId)];
  return !!note && note.user === user && note.kind === 'desktop' && Date.now() - Number(note.at) < KEEP_MS;
}

export type MeshDevice = { id: string; name: string; ip: string | null; online: boolean; lastSeen: string | null };

/** The person's own devices on the mesh. */
export async function meshDevices(ctx: Ctx): Promise<MeshDevice[]> {
  const user = userFor(ctx);
  if (!user || !meshConfig()) return [];
  const nodes = ((await headscale(['nodes', 'list'])) as HsNode[] | null) ?? [];
  return nodes
    .filter((n) => n.user?.name === user && !(n.tags ?? []).length)
    .map((n) => {
      const seen = (n.last_seen ?? n.lastSeen) as { seconds?: number | string } | string | undefined;
      const lastSeen = typeof seen === 'string' ? seen : seen?.seconds ? new Date(Number(seen.seconds) * 1000).toISOString() : null;
      return { id: String(n.id), name: n.given_name ?? n.givenName ?? n.name ?? '', ip: (n.ip_addresses ?? n.ipAddresses ?? [])[0] ?? null, online: n.online === true, lastSeen };
    });
}

/** Removes one of the person's own devices from the mesh (it can no longer reach the server). */
export async function removeDevice(ctx: Ctx, id: string): Promise<boolean> {
  if (byAgent(ctx) || !/^\d+$/.test(id)) return false;
  const mine = await meshDevices(ctx);
  if (!mine.some((d) => d.id === id)) return false;
  await headscale(['nodes', 'delete', '--identifier', id]);
  return true;
}

/** A public SSH host key line we pass on: "<type> <base64>", nothing else (no comment, no options). */
const HOST_KEY = /^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa) [A-Za-z0-9+/]+={0,3}$/;

/**
 * This server's public SSH host keys (/etc/ssh/ssh_host_*_key.pub; TASKDESK_SSH_HOSTKEY_DIR in tests), for the desktop
 * app: it writes them into mesh-live.json and the kit pins them for the server's network name (kit/lib/meshlive.mjs), so
 * ssh through the app's loopback forward never trusts a key on first use. Public keys, read over the network itself.
 */
export function sshHostKeys(dir = process.env.TASKDESK_SSH_HOSTKEY_DIR || '/etc/ssh'): string[] {
  const out: string[] = [];
  for (const kind of ['ed25519', 'ecdsa', 'rsa']) {
    try {
      const [type, b64] = fs.readFileSync(path.join(dir, `ssh_host_${kind}_key.pub`), 'utf8').trim().split(/\s+/);
      const line = `${type} ${b64}`;
      if (HOST_KEY.test(line)) out.push(line);
    } catch {}
  }
  return out;
}

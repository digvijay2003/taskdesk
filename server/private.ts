// Private sessions: the Mac's own Taskdesk (the local service, mac mode) while the Mac app shows a Taskdesk server.
// Once a server is set up, the local service is the person's private side: its tasks, chats and files stay on this
// Mac, and its Claude sessions are cut off from the server:
//   - Memory: their own folder (<data>/private-memory), never the one the kit's memory sync copies to the server.
//   - Connectors: none that go through the server's connector gateway (http to the server, or the kit's headers
//     helper). Connectors that run on this Mac itself (stdio: chrome-devtools, cua-driver, …) stay.
//   - Places: only this Mac (another place could be the server itself).
// The Mac app opens this side in its own window (Window › Private Sessions, ⇧⌘P). Without a server (a Mac that only
// runs Taskdesk locally) nothing changes. TASKDESK_PRIVATE=0 turns it off, =1 on without a server.
//
// What stays: the Mac channel (macagent.ts) lets the server run commands on this Mac when the person allows it; it
// sends nothing of the private tasks by itself, and its file.read / file.write refuse the private data
// (refusePrivatePath).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { getConf as macBrowserConf } from './macbrowser.ts';
import { DATA_DIR } from './store.ts';
import { isServer } from './mode.ts';

/** The Taskdesk server this Mac uses: TASKDESK_MAC_CHANNEL_URL (tests), the app's saved server, else the macbrowser setting. */
export function channelServer(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null {
  return env.TASKDESK_MAC_CHANNEL === 'off' ? null : knownServer(env, home);
}

const APP_DIR = 'Library/Application Support/Taskdesk';

/**
 * The server the Mac app shows (its saved https address), or null. A server on the Taskdesk network (the app's
 * `mesh` entry, electron/mesh.cjs) is the app's proxy on this Mac, http://127.0.0.1:<port>.
 */
function appServer(home = os.homedir()): string | null {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(home, APP_DIR, 'server.json'), 'utf8'));
    const port = Number(saved.mesh?.port);
    if (saved.mesh && Number.isInteger(port) && port >= 1024 && port <= 65535) return `http://127.0.0.1:${port}`;
    const u = new URL(saved.url as string);
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * The secret of the app's Taskdesk network proxy (mesh-live.json, written by the running app, this person only) as the
 * header the proxy wants, when `server` is that proxy; else nothing. Read at every connect: it changes per app start.
 */
export function meshHeaders(server: string, home = os.homedir()): Record<string, string> {
  try {
    const live = JSON.parse(fs.readFileSync(path.join(home, APP_DIR, 'mesh-live.json'), 'utf8'));
    if (live.url !== server || typeof live.secret !== 'string' || !/^[0-9a-f]{32,128}$/i.test(live.secret)) return {};
    return { 'X-Taskdesk-Net': live.secret };
  } catch {
    return {};
  }
}

/**
 * The loopback port of the app's Chrome relay on the Taskdesk network (mesh-live.json `chromePort`, electron/main.cjs),
 * when `server` is that network's proxy; else 0. The computer channel's hello and stats say it (macagent.ts), so the
 * phone app can make a connect code for this computer's Chrome (chromebridge.ts phoneBridgeUrl).
 */
export function meshChromePort(server: string, home = os.homedir()): number {
  try {
    const live = JSON.parse(fs.readFileSync(path.join(home, APP_DIR, 'mesh-live.json'), 'utf8'));
    const port = Number(live.chromePort);
    return live.url === server && Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 0;
  } catch {
    return 0;
  }
}

/** The server address that makes this service the private side (the channel switch does not matter here). */
function knownServer(env: NodeJS.ProcessEnv, home: string): string | null {
  if (env.TASKDESK_MAC_CHANNEL_URL) return env.TASKDESK_MAC_CHANNEL_URL.replace(/\/$/, '');
  return appServer(home) ?? (macBrowserConf().server || null);
}

/** The Taskdesk server this Mac knows (also with the Mac channel off), or null. */
export const linkedServer = (env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null => knownServer(env, home);

/** This service is the private side: mac mode, and a Taskdesk server is set up (or TASKDESK_PRIVATE=1). */
export function privateMode(env?: NodeJS.ProcessEnv, home?: string, server = isServer()): boolean {
  if (server) return false;
  // This service's own answer, read again at most every 5 seconds (places and runs ask it often).
  if (!env && !home) {
    if (Date.now() - cached.at > 5000) cached = { at: Date.now(), on: decide(process.env, os.homedir()) };
    return cached.on;
  }
  return decide(env ?? process.env, home ?? os.homedir());
}
let cached = { at: 0, on: false };
function decide(env: NodeJS.ProcessEnv, home: string): boolean {
  if (env.TASKDESK_PRIVATE === '0') return false;
  if (env.TASKDESK_PRIVATE === '1') return true;
  return !!knownServer(env, home);
}

/**
 * The host of the server (lower case, no port), for the connector check. A server on the Taskdesk network is the app's
 * proxy on 127.0.0.1: then host and port, so this Mac's other local connectors stay.
 */
export function serverHost(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null {
  const s = knownServer(env, home);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.hostname === '127.0.0.1') return u.host.toLowerCase();
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The memory folder of private sessions. Not the kit's synced one (memsync.mjs syncs settings.autoMemoryDirectory). */
export const privateMemoryDir = (dataDir = DATA_DIR) => path.join(dataDir, 'private-memory');

/** Settings every private session gets on top of the person's own (flag settings win). */
export function privateSettings(dataDir = DATA_DIR): { autoMemoryDirectory: string } {
  const dir = privateMemoryDir(dataDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { autoMemoryDirectory: dir };
}

/**
 * A connector that reaches the server: http/sse (or anything with a url) whose host is the server, a Tailscale
 * address or name, or that uses the kit's headers helper (the gateway key). Local (stdio) connectors never do.
 */
export function reachesServer(cfg: McpServerConfig | Record<string, unknown>, host: string | null): boolean {
  const c = cfg as { type?: string; url?: string; headersHelper?: string; command?: string; args?: string[] };
  if (typeof c.headersHelper === 'string' && /\b(taskdesk|taskdesk)\b.*\bheaders\b/.test(c.headersHelper)) return true;
  if (typeof c.url === 'string') {
    let h = '';
    let hp = '';
    try {
      const u = new URL(c.url);
      h = u.hostname.toLowerCase();
      hp = u.host.toLowerCase();
    } catch {
      return true; // an address we cannot read: not in a private session
    }
    if (host && (h === host || hp === host)) return true;
    if (h.endsWith('.ts.net') || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return true;
    return false;
  }
  // stdio: a command on this Mac. The kit's gateway bridge (`taskdesk gateway connect …`) goes to the server.
  const line = [c.command ?? '', ...(c.args ?? [])].join(' ');
  return /\b(taskdesk|taskdesk)\b.*\bgateway\b/.test(line);
}

/** The connectors a private session may have: every one that does not reach the server. */
export function privateServers<T>(servers: Record<string, T>, host: string | null = serverHost()): { kept: Record<string, T>; dropped: string[] } {
  const kept: Record<string, T> = {};
  const dropped: string[] = [];
  for (const [name, cfg] of Object.entries(servers)) {
    if (cfg && typeof cfg === 'object' && reachesServer(cfg as Record<string, unknown>, host)) dropped.push(name);
    else kept[name] = cfg;
  }
  return { kept, dropped };
}

/** Resolves symlinks through the nearest existing ancestor, so a new file in a not-yet-created subfolder still matches. */
function realAncestor(p: string): string {
  const abs = path.resolve(p);
  const tail: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      const base = fs.realpathSync(cur);
      return tail.length ? path.join(base, ...tail.reverse()) : base;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

/** file.read / file.write from the server: never the private side's data (tasks, chats, uploads, memory). */
export function refusePrivatePath(file: string, dataDir = DATA_DIR): string | null {
  const real = realAncestor(file.replace(/^~(?=\/|$)/, os.homedir()));
  const root = realAncestor(dataDir);
  const norm = (s: string) => (process.platform === 'darwin' || process.platform === 'win32' ? s.toLowerCase() : s);
  const r = norm(real);
  const inside = (p: string) => {
    const q = norm(p);
    return r === q || r.startsWith(q + path.sep);
  };
  if (PRIVATE_PARTS.some((part) => inside(path.join(root, part)))) return `${file} is private Taskdesk data on this Mac; the server may not read or write it.`;
  return null;
}

/** The private side's own data under the data folder: tasks, chats, uploads, memory. */
const PRIVATE_PARTS = ['tasks.json', 'task-commands.json', 'events', 'uploads', 'private-memory'];

/** Where Cua Driver may be on the Mac (it is not always on the service's PATH). */
const CUA_PATHS = ['/opt/homebrew/bin/cua-driver', '/usr/local/bin/cua-driver', path.join(os.homedir(), '.local/bin/cua-driver'), '/Applications/CuaDriver.app/Contents/MacOS/cua-driver'];

/**
 * Private sessions get the whole Mac: besides the shell and Claude in Chrome, the connectors that drive this Mac
 * (kit recipes with `thisMachine`), also when the person's Claude setup does not list them: Chrome DevTools on the
 * person's running Chrome (--autoConnect; Chrome asks "Allow" once) and Cua Driver when it is installed.
 */
export function privateMacServers(have: Record<string, unknown>, exists: (p: string) => boolean = fs.existsSync): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {};
  if (!have['chrome-devtools']) out['chrome-devtools'] = { type: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@1.14.0', '--autoConnect', '--backgroundNewPages', '--no-usage-statistics', '--no-performance-crux'] };
  const cua = CUA_PATHS.find((p) => exists(p));
  if (!have['cua-driver'] && cua) out['cua-driver'] = { type: 'stdio', command: cua, args: ['mcp'], env: { CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', DO_NOT_TRACK: '1' } };
  return out;
}

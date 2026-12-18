// The Dreamshift server this computer's own service knows: the desktop app's saved server, its Dreamshift network proxy and
// that proxy's secret and Chrome relay port. The computer channel (macagent.ts) connects to it. The same file guards
// this computer's own Dreamshift data against the server's file.read / file.write.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getConf as macBrowserConf } from './macbrowser.ts';
import { DATA_DIR } from './store.ts';

/** The Dreamshift server this Mac uses: TASKDESK_MAC_CHANNEL_URL (tests), the app's saved server, else the macbrowser setting. */
export function channelServer(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null {
  return env.TASKDESK_MAC_CHANNEL === 'off' ? null : knownServer(env, home);
}

const APP_DIR = 'Library/Application Support/Taskdesk';

/**
 * The server the Mac app shows (its saved https address), or null. A server on the Dreamshift network (the app's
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
 * The secret of the app's Dreamshift network proxy (mesh-live.json, written by the running app, this person only) as the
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
 * The loopback port of the app's Chrome relay on the Dreamshift network (mesh-live.json `chromePort`, electron/main.cjs),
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

/** The Dreamshift server this computer knows (the channel switch does not matter here). */
function knownServer(env: NodeJS.ProcessEnv, home: string): string | null {
  if (env.TASKDESK_MAC_CHANNEL_URL) return env.TASKDESK_MAC_CHANNEL_URL.replace(/\/$/, '');
  return appServer(home) ?? (macBrowserConf().server || null);
}

/** The Dreamshift server this Mac knows (also with the Mac channel off), or null. */
export const linkedServer = (env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null => knownServer(env, home);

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

/** file.read / file.write from the server: never this computer's own Dreamshift data (its tasks, chats, uploads, memory). */
export function refuseLocalData(file: string, dataDir = DATA_DIR): string | null {
  const real = realAncestor(file.replace(/^~(?=\/|$)/, os.homedir()));
  const root = realAncestor(dataDir);
  const norm = (s: string) => (process.platform === 'darwin' || process.platform === 'win32' ? s.toLowerCase() : s);
  const r = norm(real);
  const inside = (p: string) => {
    const q = norm(p);
    return r === q || r.startsWith(q + path.sep);
  };
  if (LOCAL_PARTS.some((part) => inside(path.join(root, part)))) return `${file} is this computer's own Dreamshift data; the server may not read or write it.`;
  return null;
}

/** This computer's own Dreamshift data under the data folder: tasks, chats, uploads, and the memory folder older versions kept there. */
const LOCAL_PARTS = ['tasks.json', 'task-commands.json', 'events', 'uploads', 'private-memory'];

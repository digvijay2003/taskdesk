// Dev servers (server/devservers.ts, docs/devservers.md): which configured dev server a preview page belongs to, so the
// pane can start or restart it in one click. Pure, tested in devservers.test.ts.

import { routeLink } from "./netlinks.ts";

export type DevServer = { name: string; port: number | null; url: string | null; running: boolean; startedAt: number | null; configured: boolean };
export type DevServerList = { root: string | null; servers: DevServer[]; errors: string[] };
export type DevServerStart = { ok: boolean; name: string; url: string | null; port: number | null; error?: string; log?: string };

const portOf = (u: URL) => (u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80);
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

/** The dev server a preview address belongs to: the same address (origin), else the same port on this server's own name
 *  or a local address. Only configured ones (a server whose config is gone cannot be started again). */
export function devServerFor(pageUrl: string, servers: DevServer[]): DevServer | null {
  // A dev server on the Taskdesk network shows through its share link (server/devservers.ts): the same share id, in
  // any of its forms (the deep link, `/s/<id>/`, `<id>.share.localhost`), is the same server.
  let host = '';
  try {
    host = new URL(pageUrl).hostname;
  } catch {
    // a path or a deep link
  }
  const shared = routeLink(pageUrl, { mesh: false, hosts: host ? [host] : [] });
  if (shared.kind === 'share') {
    for (const s of servers) {
      if (!s.configured || !s.url) continue;
      const r = routeLink(s.url, { mesh: false, hosts: [] });
      if (r.kind === 'share' && r.id === shared.id) return s;
    }
  }
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return null;
  const mine = servers.filter((s) => s.configured);
  for (const s of mine) {
    if (!s.url) continue;
    try {
      if (new URL(s.url).origin === page.origin) return s;
    } catch {
      // a bad url in the config: only the port can match
    }
  }
  const port = portOf(page);
  const byPort = mine.filter((s) => s.port === port);
  if (byPort.length !== 1) return null;
  const s = byPort[0];
  if (LOCAL.has(page.hostname)) return s;
  try {
    return s.url && new URL(s.url).hostname === page.hostname ? s : null;
  } catch {
    return null;
  }
}

/** The last lines of a log for the pane (at most `n`, empty lines at the end dropped). */
export function logTail(log: string | undefined, n = 12): string {
  const lines = (log ?? '').replace(/\s+$/, '').split('\n');
  return lines.slice(-n).join('\n');
}

/** The message the pane puts into the reply box when a dev server did not start (not sent). */
export function devFixAsk(p: { name: string; url: string; error: string; log: string }): string {
  const log = p.log.trim() ? `\n\nIts last log lines:\n\`\`\`\n${p.log.trim()}\n\`\`\`` : '';
  return `The dev server "${p.name}" (${p.url}) did not start: ${p.error}${log}\n\nPlease fix it, start it again and open it in the preview.`;
}

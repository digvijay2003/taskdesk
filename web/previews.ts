// Pure parts of the Previews rows (web/artifacts.ts, the Artifacts tab), tested in server/previews.test.ts.

/** What a preview row says: the agent's label, else the page's host and path. A host name is cut to its first label
 *  (host.tailXXXX.ts.net: host); an IP address stays whole, or 127.0.0.1 would show as "127". */
export function previewName(p: { url: string; label: string }): string {
  if (p.label.trim()) return p.label.trim();
  try {
    const u = new URL(p.url);
    const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[');
    return `${ip ? u.hostname : u.hostname.split('.')[0]}${u.port ? `:${u.port}` : ''}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return p.url;
  }
}

/** How long ago, short: now, 5 min, 2 h, 3 d. */
export function previewAgo(at: number, now: number): string {
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
}

/** Why a page in the preview did not load, from the webview's error: `local` a page on the person's computer,
 *  `stopped` nothing listens at its address any more (its dev server ended, or its task closed the port when it was
 *  done; tailscale serve answers HTTP 502 with an empty body when the local port is closed), `other` the rest. */
export function previewFailure(url: string, error: string): 'local' | 'stopped' | 'other' {
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url)) return 'local';
  return /ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|HTTP_50[234]/.test(error) ? 'stopped' : 'other';
}

/** The message "Ask the agent to start it" puts into the task's reply box. */
export function restartAsk(p: { url: string; label: string }): string {
  return `The preview "${previewName(p)}" (${p.url}) does not load any more: nothing answers at its address. Please start its server again and open it in the preview.`;
}

/** The address a preview shows under "not running": host and port of a page, nothing for a task's own files. */
export function previewAddress(url: string): string {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.pathname.startsWith('/preview/') && !u.port) return '';
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return '';
  }
}

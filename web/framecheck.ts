// Did a local browser page really arrive? An <iframe> fires `load` for whatever it shows: the page, but also an error
// page or an empty answer (the desktop app's network proxy answers 502 with no body while it has no way to the server,
// e.g. right after sleep or while the service restarts; Electron then paints a blank white page). Without a check the
// pane said "loaded" and stayed white for good. Every page Dreamshift serves from a task's files carries its script
// (server/localbrowser.ts `shimOf`), which answers the pane's `hello`: that answer is the proof. No answer: a HEAD
// request asks the server what is there, and this file decides what the pane does next. Pure parts, tested.

/** What a HEAD request for the frame's address found: its status and whether it is an HTML page (then its script would
 *  have answered). null: no answer at all (network error, timeout). */
export type FrameProbe = { status: number; html: boolean } | null;

/** ok: show what is there. retry: load it once more (the server has the page now; the frame showed something else).
 *  fail: the pane's "did not load" state, with the reason as Electron's webview names it. */
export type FrameVerdict = { act: 'ok' } | { act: 'retry' } | { act: 'fail'; error: string };

/** How long the pane waits for the page's answer after the frame's `load`, and for `load` itself. */
export const HELLO_WAIT_MS = 1500;
export const LOAD_WAIT_MS = 20_000;

/** Raw image/SVG task files are served without the HTML shim, so `onLoad` can probe them right away instead of
 *  waiting `HELLO_WAIT_MS` for a message that will never come. */
export function isRawPreviewUrl(url: string): boolean {
  return /\.(png|jpe?g|gif|webp|avif|ico|svg)(?:[?#]|$)/i.test(url);
}

export function frameVerdict(talked: boolean, probe: FrameProbe, retried: boolean): FrameVerdict {
  if (talked) return { act: 'ok' };
  if (!probe) return { act: 'fail', error: 'ERR_CONNECTION_FAILED' };
  if (probe.status >= 400) return { act: 'fail', error: `HTTP_${probe.status}` };
  // The server has an HTML page there, but the frame's page never spoke: it shows an error page or an empty answer from
  // a moment ago. One more load; a page that still says nothing is shown as it is (never hide a page that works).
  if (probe.html && !retried) return { act: 'retry' };
  return { act: 'ok' };
}

/** Failures that may heal by themselves (the server or the way to it comes back): the pane tries again on its own.
 *  A missing file (404) or a refused one (403) stays until the agent opens it again. */
export function retriable(error: string): boolean {
  const status = /^HTTP_(\d{3})/.exec(error)?.[1];
  // Any 4xx is the request or the answer itself (missing, refused, gone, unprocessable): it stays until the agent
  // opens it again. A timeout (408) and a rate limit (429) pass.
  return !status || !status.startsWith('4') || status === '408' || status === '429';
}

/** The wait before the n-th automatic retry of a failed page (0-based): 3 s, 6 s, 12 s, then every 30 s. */
export function retryDelay(n: number): number {
  return Math.min(30_000, 3000 * 2 ** Math.max(0, n));
}

/** Restricts HEAD probes to local file preview paths on this origin (no external hosts, traversal, or arbitrary paths). */
export function probePath(url: string): string | null {
  try {
    if (/(?:^|\/)(?:\.|%2e){2}(?:\/|$)/i.test(url.split(/[?#]/)[0])) return null;
    const base = typeof location !== 'undefined' && /^https?:$/i.test(location.protocol) ? location.origin : 'http://localhost';
    const u = new URL(url, base);
    if (u.origin !== base) return null;
    const m = /^\/(local-browser|preview)\/([A-Za-z0-9_-]+)\/(.*)$/.exec(u.pathname);
    if (!m) return null;
    const prefix = m[1] === 'local-browser' ? '/local-browser/' : '/preview/';
    const token = encodeURIComponent(m[2]);
    let rest = '';
    for (const part of m[3].split('/')) {
      const dec = decodeURIComponent(part);
      if (dec === '..' || dec === '.' || dec.includes('/') || dec.includes('\\')) return null;
      rest += '/' + encodeURIComponent(dec);
    }
    const raw = u.searchParams.get('raw') === '1' ? '?raw=1' : '';
    return `${prefix}${token}${rest}${raw}`;
  } catch {
    return null;
  }
}

/** HEAD the frame's address on this server; null when nothing answers within `ms` or the URL is not a local preview. */
export async function probeFrame(url: string, ms = 8000, doFetch: typeof fetch = fetch): Promise<FrameProbe> {
  const safe = probePath(url);
  if (!safe) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await doFetch(safe, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: ctl.signal });
    return { status: r.status, html: /^text\/html\b/i.test(r.headers.get('content-type') ?? '') };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Whether a site lets another page show it in a frame (the preview's "Preview" choice in a browser, web/Artifact.tsx):
// X-Frame-Options and the CSP's frame-ancestors of its page. A browser cannot read them across origins, so the
// service asks the site once (public addresses only: mailimg.ts `fetchable` and its checked DNS) and keeps the answer
// a while. Unknown (a fetch that fails) counts as not framable: the pane then shows the server browser instead.
import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { fetchable, safeLookup } from './mailimg.ts';

const MAX_REDIRECTS = 5;
const DEADLINE = 6000;
const TTL = 10 * 60_000;
const cache = new Map<string, { at: number; ok: boolean }>();
const AGENTS = { http: new http.Agent({ keepAlive: false }), https: new https.Agent({ keepAlive: false }) };

/** Whether these response headers let a page of another origin frame it. Pure; tested. */
export function frameAllowed(headers: Record<string, string | string[] | undefined>): boolean {
  const xfo = [headers['x-frame-options']].flat().filter(Boolean).join(',').toLowerCase();
  if (/\b(deny|sameorigin)\b/.test(xfo)) return false;
  const csp = [headers['content-security-policy']].flat().filter(Boolean).join(';').toLowerCase();
  for (const part of csp.split(/[;,]/)) {
    const d = part.trim();
    if (!d.startsWith('frame-ancestors')) continue;
    const sources = d.slice('frame-ancestors'.length).trim().split(/\s+/).filter(Boolean);
    if (!sources.includes('*') && !sources.includes('https:')) return false;
  }
  return true;
}

function headersOf(address: string, signal: AbortSignal, hops = 0): Promise<IncomingMessage['headers'] | null> {
  const u = fetchable(address);
  if (!u) return Promise.resolve(null);
  return new Promise((resolve) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(
      u,
      {
        agent: u.protocol === 'https:' ? AGENTS.https : AGENTS.http,
        lookup: safeLookup,
        signal,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; TaskdeskPreview/1.0)', accept: 'text/html,*/*;q=0.8', 'accept-encoding': 'identity' },
      },
      (r) => {
        r.destroy();
        const code = r.statusCode ?? 0;
        if (code >= 300 && code < 400 && r.headers.location) {
          if (hops >= MAX_REDIRECTS) return resolve(null);
          let next: string;
          try {
            next = new URL(r.headers.location, u).toString();
          } catch {
            return resolve(null);
          }
          return void headersOf(next, signal, hops + 1).then(resolve);
        }
        resolve(r.headers);
      },
    );
    req.on('error', () => resolve(null));
  });
}

/** Whether the page at `address` may show in a frame of another site. */
export async function framable(address: string): Promise<boolean> {
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < TTL) return hit.ok;
  const h = await headersOf(address, AbortSignal.timeout(DEADLINE));
  const ok = !!h && frameAllowed(h);
  if (cache.size > 500) cache.clear();
  cache.set(address, { at: Date.now(), ok });
  return ok;
}

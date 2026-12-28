// The public side of published pages (server/publish.ts): a small web server that serves only
// <published>/<key>/v<n>.html and nothing else. It runs as its own unit, taskdesk-pages.service, on the server's
// public address (default port 8443), and sees only the published folder (the unit hides the rest of /srv/taskdesk).
// It imports nothing from Dreamshift: no tasks, no people, no keys.
//
//   GET /p/<key>/      the newest version          GET /p/<key>/v<n>   that version
//   anything else      404
//
// Every page is served with a sandbox CSP without allow-same-origin (its scripts run in an opaque origin), no
// network for the page except Google Fonts, no referrer, noindex, and nosniff. A fragment (no <html>) is put into a
// plain page first.
//
// TLS: the network's own Let's Encrypt certificate (Headscale's autocert file for TASKDESK_MESH_HOST: the private
// key and the chain in one PEM file), handed over by systemd as a credential (LoadCredential=cert:…). Headscale
// renews it; this server exits once a day so systemd starts it again with the current file. Without a certificate
// (tests, behind a TLS proxy) it serves plain HTTP on the given address.
//
//   PAGES_DIR      the published folder (default /srv/taskdesk/data/published)
//   PAGES_LISTEN   host:port (default 0.0.0.0:8443)
//   PAGES_CERT     the PEM file (default $CREDENTIALS_DIRECTORY/cert when there)
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

export const PAGE_CSP =
  "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src data: blob:; font-src data: https://fonts.gstatic.com; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

const KEY_RE = /^[A-Za-z0-9_-]{22}$/;

/** The file a request path names, or null: only /p/<key>/ and /p/<key>/v<n>. */
export function pagePath(dir: string, urlPath: string): { file: string; key: string; n: number | null } | null {
  const m = urlPath.match(/^\/p\/([A-Za-z0-9_-]{22})\/(?:v([1-9]\d{0,5}))?$/);
  if (!m || !KEY_RE.test(m[1])) return null;
  const key = m[1];
  let n = m[2] ? Number(m[2]) : null;
  if (n === null) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, key, 'meta.json'), 'utf8')) as { versions?: { n: number }[] };
      n = meta.versions?.at(-1)?.n ?? null;
    } catch {
      return null;
    }
    if (!n) return null;
  }
  return { file: path.join(dir, key, `v${n}.html`), key, n };
}

/** The app's colors, the CSS variables the widget tool tells the agent to paint with (web/widget.ts gives them to the
 *  chat's frame), in the light theme as the local browser's copy has them (localbrowser.ts WIDGET_THEME). Written out
 *  here: this server imports nothing. */
const COLORS = '<style>:root{--ink:#1c1917;--muted:#5c554f;--line:#e7e4de;--surface:#fff;--soft:#f4f3ef;--accent:#4a5f7a;--add:#15803d;--del:#b42318;color-scheme:light}</style>';
/** The opening of a whole page, as web/widget.ts reads it: comments, <!doctype html>, <html …>, <head …>, each optional
 *  (an attribute may hold a quoted ">"); group 1 is the <head>. A <head> in a comment or a script never counts. */
const PROLOGUE = /^\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+html[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*)?(?:<html(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>\s*(?:<!--[\s\S]*?-->\s*)*)?(<head(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>)?/i;

/** A fragment becomes a plain page; a whole page keeps its own. Both get the app's colors first, so a page painted with
 *  var(--accent) looks as it did in the chat. */
export function pageDoc(html: string): string {
  if (/^\s*(<!--[\s\S]*?-->\s*)*(<!doctype html|<html[\s>])/i.test(html)) {
    const m = PROLOGUE.exec(html)!;
    return html.slice(0, m[0].length) + (m[1] ? COLORS : `<head>${COLORS}</head>`) + html.slice(m[0].length);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${COLORS}<style>body{margin:0;padding:24px;font-family:system-ui,sans-serif}</style></head><body>${html}</body></html>`;
}

const HEADERS = {
  'content-security-policy': PAGE_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'no-store',
  'cross-origin-resource-policy': 'same-origin',
};

export function handler(dir: string): http.RequestListener {
  return (req, res) => {
    const notFound = () => {
      res.writeHead(404, { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found. This page was unpublished, or the link is wrong.\n');
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...HEADERS, allow: 'GET, HEAD' });
      return res.end();
    }
    let p: string;
    try {
      p = new URL(req.url ?? '/', 'http://x').pathname;
    } catch {
      return notFound();
    }
    const target = pagePath(dir, p);
    if (!target) return notFound();
    let html: string;
    try {
      html = fs.readFileSync(target.file, 'utf8');
    } catch {
      return notFound();
    }
    const body = pageDoc(html);
    res.writeHead(200, { ...HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}

/** Split an autocert PEM file (key + chain) into the parts Node's TLS wants. */
export function splitPem(pem: string): { key: string; cert: string } | null {
  const blocks = pem.match(/-----BEGIN ([A-Z ]+)-----[\s\S]+?-----END \1-----/g) ?? [];
  const key = blocks.find((b) => /PRIVATE KEY-----/.test(b));
  const certs = blocks.filter((b) => b.startsWith('-----BEGIN CERTIFICATE-----'));
  return key && certs.length ? { key, cert: certs.join('\n') } : null;
}

export function start(env: NodeJS.ProcessEnv = process.env): Promise<http.Server> {
  const dir = env.PAGES_DIR || '/srv/taskdesk/data/published';
  const [host, port] = (env.PAGES_LISTEN || '0.0.0.0:8443').split(/:(?=\d+$)/);
  const certFile = env.PAGES_CERT || (env.CREDENTIALS_DIRECTORY ? path.join(env.CREDENTIALS_DIRECTORY, 'cert') : '');
  const tls = certFile && fs.existsSync(certFile) ? splitPem(fs.readFileSync(certFile, 'utf8')) : null;
  if (certFile && !tls) console.error(`taskdesk-pages: no certificate in ${certFile}, serving plain HTTP`);
  const server = tls ? https.createServer({ ...tls, minVersion: 'TLSv1.2' }, handler(dir)) : http.createServer(handler(dir));
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  return new Promise((resolve) =>
    server.listen(Number(port), host, () => {
      const a = server.address() as AddressInfo;
      console.log(`taskdesk-pages: ${tls ? 'https' : 'http'} on ${a.address}:${a.port}, pages from ${dir}`);
      resolve(server);
    }),
  );
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void start().then((server) => {
    // Once a day: exit, so systemd starts it again with the renewed certificate.
    setTimeout(() => server.close(() => process.exit(0)), 24 * 3600_000).unref();
  });
}

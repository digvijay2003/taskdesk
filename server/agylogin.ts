// Antigravity Google OAuth URL parsing & loopback callback forwarding (login rework, phase 5).
//
// `agy` runs Google OAuth in two ways:
//   - On a computer with a browser: `redirect_uri=http://127.0.0.1:<port><path>` (or `localhost`), where `agy`
//     listens locally on `<port>`. On a remote desktop app (Electron), Electron catches the redirect and posts the
//     callback URL to Dreamshift; on a phone/remote browser, the person pastes the dead `http://localhost:…` URL.
//     In both cases Dreamshift validates `state` against `agy`'s printed Google authorize URL and forwards an HTTP GET
//     strictly to `127.0.0.1:<port><path>` (never a user-supplied host or port).
//   - On a headless Linux server: `redirect_uri=https://antigravity.google/oauth-callback`, where Google shows a code
//     to paste into `agy`'s terminal (pasting either the code or the full callback URL works).
//
// Pure + SSRF-safe loopback forwarder; tested in server/agylogin.test.ts.
import http from 'node:http';

/** Same code rule as providersignin.ts (printable ASCII, no whitespace, <= 512 chars). */
const BARE_CODE = /^[\x21-\x7e]{1,512}$/;

export type ParsedGoogleAuthUrl =
  | { mode: 'loopback'; url: string; state: string; port: number; path: string }
  | { mode: 'oob'; url: string; state: string | null };

/** Validates a Google OAuth URL printed by `agy` and classifies whether `redirect_uri` is a local loopback listener. */
export function parseGoogleAuthUrl(raw: unknown): ParsedGoogleAuthUrl | null {
  if (typeof raw !== 'string' || raw.length > 8192) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (u.hostname !== 'accounts.google.com') return null;
  const state = u.searchParams.get('state')?.trim() || null;
  const redirRaw = u.searchParams.get('redirect_uri')?.trim();
  if (!redirRaw) return { mode: 'oob', url: raw, state };
  let redir: URL;
  try {
    redir = new URL(redirRaw);
  } catch {
    return null;
  }
  if (redir.protocol === 'http:' && (redir.hostname === '127.0.0.1' || redir.hostname === 'localhost')) {
    if (redir.username || redir.password || redir.search || redir.hash) return null;
    if (!/^\/[A-Za-z0-9/_-]{1,64}$/.test(redir.pathname)) return null;
    const port = Number(redir.port);
    if (!state || !Number.isInteger(port) || port < 1024 || port > 65535) return null;
    return { mode: 'loopback', url: raw, state, port, path: redir.pathname };
  }
  if (redir.protocol === 'https:' && !redir.username && !redir.password) {
    return { mode: 'oob', url: raw, state };
  }
  return null;
}

export type ParsedGoogleCallback =
  | { kind: 'url'; state: string | null; code: string | null; error: string | null; query: string }
  | { kind: 'code'; code: string };

/** Parses either a pasted/forwarded OAuth callback URL (`http://localhost:…/?code=…&state=…` or
 *  `https://antigravity.google/oauth-callback?code=…`) or a bare authorization code. */
export function parseGoogleCallbackInput(raw: string): ParsedGoogleCallback | null {
  const v = raw.trim();
  if (!v || v.length > 8192) return null;
  if (/^https?:\/\//i.test(v)) {
    let u: URL;
    try {
      u = new URL(v);
    } catch {
      return null;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const state = u.searchParams.get('state')?.trim() || null;
    const code = u.searchParams.get('code')?.trim() || null;
    const error = u.searchParams.get('error')?.trim() || null;
    if (!code && !error) return null;
    const out = new URLSearchParams();
    for (const k of ['code', 'state', 'scope', 'error', 'error_description']) {
      const val = u.searchParams.get(k)?.trim();
      if (val) out.set(k, val);
    }
    return { kind: 'url', state, code, error, query: out.toString() };
  }
  if (!BARE_CODE.test(v)) return null;
  return { kind: 'code', code: v };
}

/** Sends the OAuth callback GET strictly to `agy`'s own `127.0.0.1:<port><cbPath>` listener on this machine. */
export function forwardToAgyLoopback(port: number, cbPath: string, query: string, timeoutMs = 15_000): Promise<{ status: number; ok: boolean }> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^\/[A-Za-z0-9/_-]{1,64}$/.test(cbPath)) {
    return Promise.reject(new Error('Invalid Antigravity loopback callback target.'));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (r: { status: number; ok: boolean }) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: `${cbPath}?${query}`,
        headers: { host: `127.0.0.1:${port}` },
      },
      (res) => {
        res.resume();
        const status = res.statusCode ?? 0;
        res.once('error', fail);
        res.once('end', () => ok({ status, ok: status >= 200 && status < 400 }));
        res.once('close', () => {
          if (!res.complete) fail(new Error('Antigravity closed the callback connection early.'));
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Antigravity did not answer the sign-in callback in time.'));
    });
    req.on('error', fail);
    req.end();
  });
}

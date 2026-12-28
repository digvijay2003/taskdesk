// A connector's sign-in for a server reached through its Dreamshift network (docs/mesh.md). The server's name there
// resolves only in this app's own proxy, and a mesh-only server (the install script's default) has no other name a
// browser can open, so the provider cannot send the browser back to the server. Instead this app listens once on
// http://127.0.0.1:<free port>/oauth/cb (an RFC 8252 loopback redirect), the server starts the sign-in with that
// address (POST /api/logins/login { redirect }), and the address the browser comes back to goes to the server over the
// network (POST /api/logins/finish), where the person's kit checks the state and its PKCE verifier.
const http = require('node:http');

const CALLBACK_PATH = '/oauth/cb';
const CONNECTOR_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const WAIT_MS = 15 * 60_000;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page the browser shows at the end: how it went, in its title too. */
function resultPage(connector, ok, error, okText) {
  const name = escapeHtml(connector);
  const title = ok ? `Signed in to ${name}` : `Sign-in to ${name} failed`;
  const detail = ok
    ? escapeHtml(okText || 'The connector is signed in. You can close this tab and go back to Dreamshift.')
    : `${escapeHtml(String(error || 'The sign-in did not finish.').slice(0, 200))} Start the sign-in again in Dreamshift.`;
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:14px -apple-system,system-ui,sans-serif;margin:2rem"><h1 style="font-size:18px">${title}</h1><p>${detail}</p></body>`;
}

/** The state of the provider's authorize address (the server's answer to the sign-in start), or null. */
function stateOf(authorizeUrl) {
  try {
    return new URL(String(authorizeUrl)).searchParams.get('state') || null;
  } catch {
    return null;
  }
}

/**
 * Listens once for one OAuth sign-in. finish(address) hands the full address to the server and answers
 * { ok, error }; done(result) runs after it. Resolves { redirect, port, expect, close }; expect(state) names the
 * sign-in's state once the server started it: before that, and for any other state, an answer is refused and the
 * listener keeps waiting (a stray request cannot use it up). Closes itself after the one answer or after WAIT_MS.
 * Only Host 127.0.0.1:<port> (and localhost:<port> when host='localhost') (DNS rebinding), GET <path> with that state
 * and a code or an error. port: try this one first, else any free one.
 */
function listen({ connector, label, okText, finish, done, waitMs = WAIT_MS, port: wanted = 0, exactPort = false, path: cbPath = CALLBACK_PATH, host = '127.0.0.1' }) {
  if (!CONNECTOR_NAME.test(String(connector || ''))) return Promise.reject(new Error('No such connector.'));
  if (typeof cbPath !== 'string' || !/^\/[A-Za-z0-9/_-]{1,64}$/.test(cbPath)) return Promise.reject(new Error('Invalid callback path.'));
  if (host !== '127.0.0.1' && host !== 'localhost') return Promise.reject(new Error('Invalid callback host.'));
  const display = label || connector;
  return new Promise((resolve, reject) => {
    let port = 0;
    let used = false;
    let expected = null;
    let timer = null;
    let closed = false;
    const text = (res, status, body) => res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end(body);
    const srv = http.createServer(async (req, res) => {
      try {
        const h = req.headers.host;
        const hostOk = host === 'localhost' ? h === `localhost:${port}` || h === `127.0.0.1:${port}` : h === `127.0.0.1:${port}`;
        if (!hostOk) return text(res, 421, 'Wrong host.');
        let u;
        try {
          u = new URL(req.url || '/', `http://${host}:${port}`);
        } catch {
          return text(res, 400, 'Bad request.');
        }
        if (req.method !== 'GET' || u.pathname !== cbPath) return text(res, 404, 'Not found.');
        if (used) return text(res, 410, 'This sign-in is finished already. You can close this tab.');
        const q = u.searchParams;
        if (u.search.length > 8192 || !q.get('state') || (!q.get('code') && !q.get('error'))) return text(res, 400, 'This answer of the sign-in is incomplete. Start it again in Dreamshift.');
        if (!expected || q.get('state') !== expected) return text(res, 400, 'This is not the sign-in Dreamshift waits for. Start it again in Dreamshift.');
        used = true;
        let r;
        try {
          r = (await finish(`http://${host}:${port}${cbPath}${u.search}`)) || {};
        } catch (err) {
          r = { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        const ok = r.ok === true;
        const error = ok ? '' : String(r.error || 'The sign-in did not finish.').slice(0, 200);
        // Closed once the page is out or if the browser tab disconnects mid-exchange.
        res.once('finish', close);
        res.once('close', close);
        if (!res.destroyed) {
          res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
          res.end(resultPage(display, ok, error, okText));
        } else {
          close();
        }
        try {
          done?.({ name: connector, ok, error });
        } catch {
          // the window is gone: nothing to tell
        }
      } catch {
        if (!res.headersSent && !res.destroyed) text(res, 500, 'Sign-in error.');
        close();
      }
    });
    function close() {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      srv.close();
      srv.closeIdleConnections?.();
    }
    srv.once('listening', () => {
      srv.removeAllListeners('error');
      port = srv.address().port;
      timer = setTimeout(close, waitMs);
      timer.unref?.();
      resolve({ redirect: `http://${host}:${port}${cbPath}`, port, expect: (state) => (expected = state ? String(state) : null), close });
    });
    const tryPort = (p) => {
      srv.once('error', (err) => (p && !exactPort ? tryPort(0) : reject(err)));
      srv.listen(p, '127.0.0.1');
    };
    const validPort = Number.isInteger(wanted) && wanted >= 1024 && wanted <= 65535;
    if (exactPort && !validPort) {
      reject(new Error('Invalid loopback port'));
      return;
    }
    tryPort(validPort ? wanted : 0);
  });
}

module.exports = { CALLBACK_PATH, CONNECTOR_NAME, resultPage, listen, stateOf };

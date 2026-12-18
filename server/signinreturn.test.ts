// The server's own sign-in address (server/signinreturn.ts): its settings, the redirect choice, the certificate (read,
// renewed, expired), and the listener's allowlist over real HTTPS with a self-signed certificate.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { until } from './testuntil.ts';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-signinret-'));
process.env.TASKDESK_MOBILE = '0';
const S = await import('./signinreturn.ts');
const { rememberSignin } = await import('./oauthcallback.ts');
const { pickRedirect } = await import('./routes/connectors.ts');
const { openRouterLogin } = await import('./openrouterlogin.ts');

const HOST = 'signin.example.com';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-signin-cert-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A self-signed certificate and key in one PEM file, like Headscale's autocert file. */
function makeCert(name: string, host = HOST): { file: string; cert: string } {
  const k = path.join(dir, `${name}.key`);
  const c = path.join(dir, `${name}.crt`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', k, '-out', c, '-days', '2', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`], { stdio: 'ignore' });
  const file = path.join(dir, `${name}.pem`);
  const cert = fs.readFileSync(c, 'utf8');
  fs.writeFileSync(file, fs.readFileSync(k, 'utf8') + cert);
  return { file, cert };
}

test('settings: only a server with the Dreamshift network and a port mesh.sh set', () => {
  const env = { TASKDESK_MESH_CONTROL: `https://${HOST}`, TASKDESK_SIGNIN_PORT: '8444' };
  assert.deepEqual(S.signinConfig(env, true).config, { host: HOST, port: 8444, addr: '0.0.0.0', cert: S.DEFAULT_SIGNIN_CERT });
  assert.deepEqual(S.signinConfig({ ...env, TASKDESK_SIGNIN_ADDR: '192.0.2.10', TASKDESK_SIGNIN_CERT: '/tmp/x.pem' }, true).config, { host: HOST, port: 8444, addr: '192.0.2.10', cert: '/tmp/x.pem' });
  assert.deepEqual(S.signinConfig(env, false), { config: null, problem: null });
  assert.deepEqual(S.signinConfig({ TASKDESK_SIGNIN_PORT: '8444' }, true), { config: null, problem: null });
  assert.deepEqual(S.signinConfig({ ...env, TASKDESK_MESH_CONTROL: `http://${HOST}` }, true), { config: null, problem: null });
  assert.match(S.signinConfig({ TASKDESK_MESH_CONTROL: `https://${HOST}` }, true).problem ?? '', /run sudo scripts\/server\/mesh\.sh/);
  assert.match(S.signinConfig({ ...env, TASKDESK_SIGNIN_PORT: 'off' }, true).problem ?? '', /is off/);
  for (const bad of ['443', '80', '5270', '5272', '70000', 'x', '8444x']) {
    const r = S.signinConfig({ ...env, TASKDESK_SIGNIN_PORT: bad }, true);
    assert.equal(r.config, null, bad);
    assert.match(r.problem ?? '', /TASKDESK_SIGNIN_PORT/, bad);
  }
  assert.match(S.signinConfig({ ...env, TASKDESK_SIGNIN_ADDR: 'example.com' }, true).problem ?? '', /TASKDESK_SIGNIN_ADDR/);
});

test('redirect: the own address, but the desktop app keeps its own way (public name, else its listener)', () => {
  const own = { host: HOST, port: 8444 };
  const loop = 'http://127.0.0.1:53999/oauth/cb';
  const r = (o: Partial<Parameters<typeof pickRedirect>[0]>) => pickRedirect({ own: null, host: null, asked: undefined, problem: null, ...o }, 'td-alice', 'notion');
  // A phone, a browser, the server browser: the own address (started through its start link).
  assert.deepEqual(r({ own, host: 'td.example.com' }), { redirect: `https://${HOST}:8444/oauth/cb/td-alice/notion`, loopback: false, own: true });
  assert.deepEqual(r({ own }), { redirect: `https://${HOST}:8444/oauth/cb/td-alice/notion`, loopback: false, own: true });
  // The desktop app that offers its listener: as before this address existed.
  assert.deepEqual(r({ own, asked: loop }), { redirect: loop, loopback: true });
  assert.deepEqual(r({ own, host: 'td.example.com', asked: loop }), { redirect: 'https://td.example.com/oauth/cb/td-alice/notion', loopback: false });
  // Not a listener of the desktop app: the own address still.
  assert.deepEqual(r({ own, asked: 'http://evil.example.com/oauth/cb' }), { redirect: `https://${HOST}:8444/oauth/cb/td-alice/notion`, loopback: false, own: true });
  // Without the own address: today's order.
  assert.deepEqual(r({ host: 'td.example.com', asked: loop }), { redirect: 'https://td.example.com/oauth/cb/td-alice/notion', loopback: false });
  assert.deepEqual(r({ asked: loop }), { redirect: loop, loopback: true });
  const none = r({ problem: "The server's own sign-in address is not listening: no certificate." });
  assert.ok('error' in none);
  assert.match(none.error, /not listening: no certificate/);
  assert.match(none.error, /sign in from the desktop app/);
  assert.deepEqual(pickRedirect({ own, host: null, asked: null, problem: null }, 'td-alice', '../x'), { error: 'No such connector.' });
});

test('certificate: read for its name, refused when missing, wrong, unusable or expired', () => {
  const { file } = makeCert('read');
  const ok = S.readCert(file, HOST);
  assert.ok(!('problem' in ok));
  assert.ok(ok.validTo > Date.now());
  const p = (r: ReturnType<typeof S.readCert>) => ('problem' in r ? r.problem : '');
  assert.match(p(S.readCert(path.join(dir, 'none.pem'), HOST)), /no certificate at/);
  assert.match(p(S.readCert(file, 'other.example.com')), /not for other\.example\.com/);
  assert.match(p(S.readCert(file, HOST, Date.now() + 5 * 86400_000)), /expired/);
  const junk = path.join(dir, 'junk.pem');
  fs.writeFileSync(junk, 'not a certificate');
  assert.match(p(S.readCert(junk, HOST)), /no private key and certificate/);
  // A key that does not belong to the certificate.
  const other = makeCert('other');
  const mixed = path.join(dir, 'mixed.pem');
  fs.writeFileSync(mixed, fs.readFileSync(path.join(dir, 'other.key'), 'utf8') + fs.readFileSync(path.join(dir, 'read.crt'), 'utf8'));
  assert.ok(other.file);
  assert.match(p(S.readCert(mixed, HOST)), /not a usable certificate/);
});

test('rate limit: per address and window', () => {
  const r = new S.RateLimit(3, 1000);
  assert.deepEqual([1, 2, 3, 4].map(() => r.hit('192.0.2.1', 0)), [true, true, true, false]);
  assert.equal(r.hit('192.0.2.2', 0), true);
  assert.equal(r.hit('192.0.2.1', 1000), true);
});

type Got = { status: number; headers: http.IncomingHttpHeaders; body: string; fingerprint?: string };
function get(port: number, pathname: string, opts: { ca?: string; host?: string; headers?: Record<string, string>; method?: string; body?: string } = {}): Promise<Got> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: '127.0.0.1', port, path: pathname, method: opts.method ?? 'GET', servername: HOST, ca: opts.ca, agent: false, headers: { host: opts.host ?? `${HOST}:8444`, ...opts.headers } },
      (res) => {
        const fingerprint = (res.socket as import('node:tls').TLSSocket).getPeerCertificate().fingerprint256;
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body, fingerprint }));
      },
    );
    req.on('error', reject);
    req.end(opts.body);
  });
}

test('listener: only the sign-in returns, each checked and bound to the browser that started it; everything else 404', async () => {
  const { file, cert } = makeCert('live');
  const finished: string[] = [];
  let appReturn: string | null = null;
  S.setSigninIo({
    getPerson: async (id) => (id === 'td-alice' ? { id } : null),
    loginFinish: async (_p, c, u) => {
      finished.push(`${c} ${u}`);
      return { ok: true };
    },
    afterLogin: () => {},
    appReturn: async () => appReturn,
    googleOwner: async (t) => (t === 'good' ? { person: 'td-alice', connector: 'gmail' } : null),
    googleRoute: async (_p, res, _u, own) => {
      res.writeHead(200, { ...own.head, 'content-type': 'text/html' });
      res.end(`wait ${own.nonce}`);
    },
    openRouterFinish: async (person) => [200, `OpenRouter is connected for ${person}.`],
    resultPage: async (c, ok) => `<title>${ok ? 'Signed in to' : 'failed'} ${c}</title>`,
  });
  const l = S.signinListener({ host: HOST, port: 0, addr: '127.0.0.1', cert: file }, () => {});
  await l.tick();
  const port = l.port();
  assert.ok(port, String(l.problem()));
  const origin = `https://${HOST}:8444`;
  try {
    const g = (p: string, o: Parameters<typeof get>[2] = {}) => get(port, p, { ca: cert, ...o });
    /** Opens a start link like the browser that starts the sign-in: its cookie, and where it goes on to. */
    const open = async (key: string, target: string) => {
      const link = S.startLink(key, target, origin)!;
      const r = await g(new URL(link).pathname);
      assert.equal(r.status, 302);
      const set = String(r.headers['set-cookie']);
      assert.match(set, /HttpOnly/);
      assert.match(set, /Secure/);
      assert.match(set, /SameSite=Lax/);
      assert.match(set, /Path=\/oauth\//);
      assert.equal(r.headers.location, target);
      // Single use: the link opened a second time (another browser) gets nothing.
      const again = await g(new URL(link).pathname);
      assert.equal(again.status, 403);
      assert.equal(again.headers['set-cookie'], undefined);
      return { cookie: set.split(';')[0] };
    };
    for (const p of ['/', '/api/tasks', '/api/logins', '/index.html', '/oauth', '/oauth/google', '/oauth/start/x', '/mcp/x', '/p/abc/']) {
      const r = await g(p);
      assert.equal(r.status, 404, p);
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.match(String(r.headers['content-security-policy']), /default-src 'none'/);
    }
    assert.equal((await g(`/oauth/start/${'a'.repeat(32)}`)).status, 403, 'an unknown start link');
    // Not this name, not a GET, a body, a long address.
    assert.equal((await g('/oauth/cb/td-alice/notion?code=a&state=s', { host: 'evil.example.com' })).status, 404);
    assert.equal((await g('/oauth/cb/td-alice/notion?code=a&state=s', { method: 'POST', body: '' })).status, 404);
    assert.equal((await g('/oauth/cb/td-alice/notion?code=a&state=s', { method: 'POST', body: 'x=1', headers: { 'content-type': 'text/plain' } })).status, 413);
    assert.equal((await g(`/oauth/cb/td-alice/notion?code=${'a'.repeat(9000)}&state=s`)).status, 414);
    // Unknown state; an identity header does not help.
    assert.equal((await g('/oauth/cb/td-alice/notion?code=a&state=nope', { headers: { 'tailscale-user-login': 'td-alice@example.com' } })).status, 403);
    assert.equal((await g('/oauth/cb/td-alice/notion?state=s-x')).status, 400);

    // Alice starts a sign-in; Bob's browser comes back with its state (he got the provider's link): refused, without a
    // cookie, with a made-up one and with the cookie of another sign-in. Alice's own browser then still finishes it.
    rememberSignin('https://provider.example.com/authorize?state=s1', 'td-alice', 'notion');
    const alice = await open('cb:s1', 'https://provider.example.com/authorize?state=s1');
    const other = await open('cb:s9', 'https://provider.example.com/authorize?state=s9');
    const back = '/oauth/cb/td-alice/notion?code=abc&state=s1';
    for (const headers of [{} as Record<string, string>, { cookie: `${S.cookieName('cb:s1')}=${'x'.repeat(32)}` }, { cookie: other.cookie }, { cookie: `${S.cookieName('cb:s1')}=${other.cookie.split('=')[1]}` }]) {
      const r = await g(back, { headers });
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.match(r.body, /started in another browser/);
    }
    assert.deepEqual(finished, []);
    const ok = await g(back, { headers: { cookie: alice.cookie } });
    assert.equal(ok.status, 200);
    assert.match(ok.body, /Signed in to notion/);
    assert.match(String(ok.headers['set-cookie']), /Max-Age=0/, 'the cookie goes');
    assert.match(String(ok.headers['content-security-policy']), /^default-src 'none'/);
    assert.equal(ok.headers['referrer-policy'], 'no-referrer');
    assert.deepEqual(finished, [`notion https://${HOST}/oauth/cb/td-alice/notion?code=abc&state=s1`]);
    assert.equal((await g(back, { headers: { cookie: alice.cookie } })).status, 403, 'single use');
    // The right browser with someone else's sign-in state still fails at takeSignin.
    rememberSignin('https://provider.example.com/authorize?state=s-bob', 'td-bob', 'notion');
    const bobs = await open('cb:s-bob', 'https://provider.example.com/authorize?state=s-bob');
    assert.equal((await g('/oauth/cb/td-alice/notion?code=a&state=s-bob', { headers: { cookie: bobs.cookie } })).status, 403);

    // Started in the phone app: back into it. Started on the web app at a public name: back there.
    rememberSignin('https://provider.example.com/authorize?state=s2', 'td-alice', 'linear');
    const c2 = await open('cb:s2', 'https://provider.example.com/authorize?state=s2');
    appReturn = 'taskdesk://logins';
    const app = await g('/oauth/cb/td-alice/linear?code=abc&state=s2', { headers: { cookie: c2.cookie } });
    assert.equal(app.status, 302);
    assert.equal(app.headers.location, 'taskdesk://logins?connectorLogin=linear&ok=1');
    appReturn = null;
    rememberSignin('https://provider.example.com/authorize?state=s3', 'td-alice', 'linear');
    const c3 = await open('cb:s3', 'https://provider.example.com/authorize?state=s3');
    S.markWebReturn('td-alice', 'linear', 'td.example.com');
    const web = await g('/oauth/cb/td-alice/linear?code=abc&state=s3', { headers: { cookie: c3.cookie } });
    assert.equal(web.status, 302);
    assert.equal(web.headers.location, 'https://td.example.com/?connectorLogin=linear&ok=1');

    // Google's sign-in again: only in the browser that opened its start link, with its ticket, for its connector; its
    // script runs only with the nonce.
    assert.equal((await g('/oauth/google/gmail?t=good')).status, 403, 'another browser');
    const gc = await open('g:good', '/oauth/google/gmail?t=good');
    assert.equal((await g('/oauth/google/gmail?t=good', { headers: { cookie: other.cookie } })).status, 403);
    assert.equal((await g('/oauth/google/gmail/status?t=good')).status, 403, 'its status neither');
    assert.equal((await g('/oauth/google/drive?t=good', { headers: { cookie: gc.cookie } })).status, 403);
    const gp = await g('/oauth/google/gmail?t=good', { headers: { cookie: gc.cookie } });
    assert.equal(gp.status, 200);
    const nonce = /wait (\S+)/.exec(gp.body)?.[1];
    assert.ok(nonce);
    assert.match(String(gp.headers['content-security-policy']), new RegExp(`script-src 'nonce-${nonce!.replace(/[+/]/g, '\\$&')}'; connect-src 'self'`));

    // OpenRouter: by its state, for this address only, and only in the browser that started it.
    const authorize = new URL(openRouterLogin('td-alice', 'openrouter', `https://${HOST}:0`));
    const state = new URL(authorize.searchParams.get('callback_url')!).searchParams.get('state')!;
    const oc = await open(`or:${state}`, authorize.href);
    assert.equal((await g(`/oauth/cb/openrouter?state=${state}&code=c`)).status, 403, 'another browser');
    assert.equal((await g(`/oauth/cb/openrouter?state=other&code=c`, { headers: { cookie: oc.cookie } })).status, 403);
    const or = await g(`/oauth/cb/openrouter?state=${state}&code=c`, { headers: { cookie: oc.cookie } });
    assert.equal(or.status, 200);
    assert.match(or.body, /connected for td-alice/);
  } finally {
    await l.stop();
    S.setSigninIo(null);
  }
});

test('listener: connections per address are capped and a socket that never starts TLS is dropped', async () => {
  const { file } = makeCert('dos');
  const reached: string[] = [];
  const l = S.signinListener({ host: HOST, port: 0, addr: '127.0.0.1', cert: file }, () => {}, { handshakeMs: 400, perIp: 3, onReached: (ip) => reached.push(ip) });
  await l.tick();
  const port = l.port()!;
  const socks: net.Socket[] = [];
  try {
    const closed = new Set<number>();
    for (let i = 0; i < 5; i++) {
      const s = net.connect(port, '127.0.0.1');
      s.on('error', () => {});
      s.on('close', () => closed.add(i));
      socks.push(s);
      await new Promise((r) => s.once('connect', r));
    }
    // Over the cap: closed at once (the first three still wait for their handshake).
    await until('the 4th and 5th socket closed', () => closed.has(3) && closed.has(4), 2000);
    assert.ok(!closed.has(0) && !closed.has(1) && !closed.has(2));
    // Silent sockets end after the handshake timeout, not after two minutes.
    await until('the silent sockets dropped', () => closed.size === 5, 3000);
    // A handshake from this machine is no sign of the port being open outside.
    assert.deepEqual(reached, []);
  } finally {
    for (const s of socks) s.destroy();
    await l.stop();
  }
  assert.equal(S.isLocalAddress('::ffff:127.0.0.1'), true);
  assert.equal(S.isLocalAddress('192.0.2.7', () => ['192.0.2.7']), true);
  assert.equal(S.isLocalAddress('198.51.100.9', () => ['192.0.2.7']), false);
});

test('listener: a renewed certificate counts without a restart; none or an expired one: not listening, and why', async () => {
  const first = makeCert('a');
  const second = makeCert('b');
  const file = path.join(dir, 'current.pem');
  fs.copyFileSync(first.file, file);
  const said: string[] = [];
  const l = S.signinListener({ host: HOST, port: 0, addr: '127.0.0.1', cert: file }, (s) => said.push(s));
  await l.tick();
  const port = l.port()!;
  try {
    const before = (await get(port, '/', { ca: first.cert })).fingerprint;
    fs.copyFileSync(second.file, file);
    const t = new Date(Date.now() + 5000);
    fs.utimesSync(file, t, t);
    await l.tick();
    assert.equal(l.port(), port, 'same listener');
    const afterRenew = (await get(port, '/', { ca: second.cert })).fingerprint;
    assert.notEqual(afterRenew, before);
    assert.ok(said.some((s) => /renewed certificate/.test(s)));
    // An unreadable new file keeps the current certificate while it is valid.
    fs.writeFileSync(file, 'broken');
    await l.tick();
    assert.equal(l.port(), port);
    // Past its end: the listener stops and says why.
    await l.tick(Date.now() + 5 * 86400_000);
    assert.equal(l.port(), null);
    assert.match(l.problem() ?? '', /not listening/);
  } finally {
    await l.stop();
  }
  const none = S.signinListener({ host: HOST, port: 0, addr: '127.0.0.1', cert: path.join(dir, 'missing.pem') }, () => {});
  await none.tick();
  assert.equal(none.port(), null);
  assert.match(none.problem() ?? '', /no certificate at/);
  // The routes see no address then, and the reason.
  S.setSigninReturn({ cfg: { host: HOST, port: 8444, addr: '127.0.0.1', cert: 'x' }, l: none });
  assert.equal(S.signinReturnBase(), null);
  assert.match(S.signinReturnProblem() ?? '', /no certificate/);
  S.setSigninReturn(null);
});

test('rate limit on the listener: too many requests from one address get 429', async () => {
  const srv = http.createServer(S.signinHandler({ host: HOST, port: 8444 }, new S.RateLimit(2)));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as import('node:net').AddressInfo).port;
  const plain = (p: string) =>
    new Promise<number>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p, agent: false, headers: { host: HOST } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on('error', reject);
    });
  try {
    assert.deepEqual([await plain('/'), await plain('/'), await plain('/')], [404, 404, 429]);
  } finally {
    srv.close();
  }
});

test('listener: a typed phone code gets its invite link once as JSON; a wrong one 404 JSON', async () => {
  const { makePairCode, resetPairCodes } = await import('./paircodes.ts');
  resetPairCodes();
  const usedKeys = new Set<string>();
  S.setSigninIo({ keyUsed: async (k) => usedKeys.has(k) });
  const srv = http.createServer(S.signinHandler({ host: HOST, port: 8444 }));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as import('node:net').AddressInfo).port;
  const plain = (p: string) =>
    new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p, agent: false, headers: { host: `${HOST}:8444` } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), body }));
      }).on('error', reject);
    });
  try {
    const link = 'taskdesk://join?control=https%3A%2F%2Fsignin.example.com&target=taskdesk%3A5272&key=k&token=t';
    const shown = makePairCode(link, Date.now() + 60_000, 'td-alice', '1')!;
    const ok = await plain(`/pair/${shown}`);
    assert.equal(ok.status, 200);
    assert.match(ok.type, /application\/json/);
    assert.deepEqual(JSON.parse(ok.body), { link });
    const again = await plain(`/pair/${shown}`);
    assert.equal(again.status, 404);
    assert.match(JSON.parse(again.body).error, /wrong, used or expired/);
    assert.equal((await plain('/pair/short')).status, 404);
    // The QR code was scanned (its key is used): the typed code gives nothing.
    const scanned = makePairCode(link, Date.now() + 60_000, 'td-bob', '2')!;
    usedKeys.add('2');
    assert.equal((await plain(`/pair/${scanned}`)).status, 404);
    // Too many wrong tries: 429 with Retry-After from the window (N1), at most 600 s.
    let last = { status: 0, type: '', body: '' };
    for (let i = 0; i < 9; i++) last = await plain('/pair/0000-0000-0000');
    assert.equal(last.status, 404, 'the 10th wrong try (the second ask of the first code counted 1)');
    const r = await new Promise<http.IncomingMessage>((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/pair/0000-0000-0000', agent: false, headers: { host: `${HOST}:8444` } }, (res) => (res.resume(), resolve(res))).on('error', reject));
    assert.equal(r.statusCode, 429);
    const after = Number(r.headers['retry-after']);
    assert.ok(after > 0 && after <= 600, String(after));
  } finally {
    srv.close();
    S.setSigninIo(null);
    resetPairCodes();
  }
});

test('web return: once, for that person and connector, within 15 minutes', () => {
  S.markWebReturn('td-alice', 'notion', 'td.example.com', 0);
  assert.equal(S.takeWebReturn('td-bob', 'notion', 1), null);
  assert.equal(S.takeWebReturn('td-alice', 'notion', 1), 'td.example.com');
  assert.equal(S.takeWebReturn('td-alice', 'notion', 2), null);
  S.markWebReturn('td-alice', 'notion', 'td.example.com', 0);
  assert.equal(S.takeWebReturn('td-alice', 'notion', 16 * 60_000), null);
});

test("Google's sign-in again on the own address ends in the phone app, the web app it came from, or a line", async () => {
  const { ownAddressEnd } = await import('./googlesignin.ts');
  assert.deepEqual(ownAddressEnd({ state: 'running' }), {});
  assert.deepEqual(ownAddressEnd({ state: 'ok', app: true, to: 'taskdesk://logins?connectorLogin=gmail&ok=1', back: 'connectorLogin=gmail&ok=1' }), { to: 'taskdesk://logins?connectorLogin=gmail&ok=1' });
  assert.deepEqual(ownAddressEnd({ state: 'ok', app: false, to: '/?x', back: 'connectorLogin=gmail&ok=1', web: 'td.example.com' }), { to: 'https://td.example.com/?connectorLogin=gmail&ok=1' });
  assert.match(ownAddressEnd({ state: 'ok', to: '/?x', back: 'b', web: null }).message ?? '', /go back to Dreamshift/);
  assert.match(ownAddressEnd({ state: 'error', error: 'Google said no.', to: '/?x', back: 'b' }).message ?? '', /Google said no\. Start it again/);
});

test('a sign-in on the own address is handed out as its start link; others as the provider address', async () => {
  const { openAddress } = await import('./routes/connectors.ts');
  const authorize = 'https://provider.example.com/authorize?client_id=x&state=st1';
  assert.equal(openAddress({}, authorize), authorize);
  // Not listening: no start link, so no unbound sign-in either.
  assert.ok(typeof openAddress({ own: true }, authorize) !== 'string');
  const fake = { tick: async () => {}, stop: async () => {}, port: () => 8444, problem: () => null };
  S.setSigninReturn({ cfg: { host: HOST, port: 8444, addr: '127.0.0.1', cert: 'x' }, l: fake });
  try {
    const link = openAddress({ own: true }, authorize);
    assert.equal(typeof link, 'string');
    assert.match(link as string, new RegExp(`^https://${HOST.replace(/\./g, '\\.')}:8444/oauth/start/[A-Za-z0-9_-]{32}$`));
    assert.ok(typeof openAddress({ own: true }, 'https://provider.example.com/authorize') !== 'string', 'no state, no link');
    assert.deepEqual(S.signinReturnStatus(), { url: `https://${HOST}:8444`, reachedAt: null, problem: null });
  } finally {
    S.setSigninReturn(null);
  }
});

test('the client metadata names its own URL and the matching callback', async (t) => {
  const { file, cert } = makeCert('metadata');
  const pem = fs.readFileSync(file);
  const srv = https.createServer({ key: pem, cert: pem }, S.signinHandler({ host: HOST, port: 8444 }));
  await new Promise<void>((ready) => srv.listen(0, '127.0.0.1', ready));
  t.after(() => srv.close());
  const port = (srv.address() as import('node:net').AddressInfo).port;
  const path = '/oauth/client-metadata/td-alice/notion.json';
  const res = await get(port, path, { ca: cert });
  assert.equal(res.status, 200);
  const doc = JSON.parse(res.body);
  assert.equal(doc.client_id, `https://${HOST}:8444${path}`);
  assert.deepEqual(doc.redirect_uris, [`https://${HOST}:8444/oauth/cb/td-alice/notion`]);
});

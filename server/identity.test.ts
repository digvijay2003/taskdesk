// Identity from the Tailscale serve headers, with real HTTP servers on a unix socket (what `tailscale serve` talks
// to) and on a 127.0.0.1 TCP port. Requests are written by hand so the exact header names reach the server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-identity-'));
process.env.TASKDESK_DATA = data;
const { resolveCtx, forwardedHost, viaTailscale } = await import('./identity.ts');
const { isServer } = await import('./mode.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { reloadPeople } = await import('./people.ts');
const file = path.join(data, 'people.json');

const person = (id: string, logins: string[]) => ({
  id,
  name: id,
  logins,
  linuxUser: `td-${id}`,
  admin: false,
  git: { name: id, email: `${id}@example.com` },
  gateway: { port: 7400 },
  accountOrder: [],
  allowAgentWake: 'no',
});

function setPeople(content: unknown) {
  if (content === null) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, JSON.stringify(content));
  const orig = console.error;
  console.error = () => {};
  try {
    reloadPeople();
  } finally {
    console.error = orig;
  }
}

function serve(listen: (s: http.Server, ready: () => void) => void): Promise<http.Server> {
  const s = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ctx: resolveCtx(req), host: forwardedHost(req) ?? null, tailscale: viaTailscale(req) }));
  });
  return new Promise((resolve) => listen(s, () => resolve(s)));
}

// A short path: unix socket paths are limited to about 104 bytes on macOS.
const sockDir = fs.mkdtempSync(path.join('/tmp', 'td-id-'));
const sockPath = path.join(sockDir, 'http.sock');
const unixServer = await serve((s, ready) => s.listen(sockPath, ready));
const tcpServer = await serve((s, ready) => s.listen(0, '127.0.0.1', ready));
const tcpPort = (tcpServer.address() as net.AddressInfo).port;

after(() => {
  unixServer.close();
  tcpServer.close();
  fs.rmSync(sockDir, { recursive: true, force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

/** Sends GET / with exactly these header lines and returns the parsed answer. Over the socket it adds the
 *  X-Forwarded-For of another tailnet device, as serve does (CI runs this in server mode too, where a request without
 *  one counts as started on this machine: identity.ts localRefused). */
function send(via: 'unix' | 'tcp', headers: [string, string][]): Promise<{ ctx: unknown; host: string | null; tailscale: boolean }> {
  if (via === 'unix' && !headers.some(([k]) => k.toLowerCase() === 'x-forwarded-for')) headers = [...headers, ['X-Forwarded-For', '100.64.0.79']];
  return new Promise((resolve, reject) => {
    const sock = via === 'unix' ? net.connect(sockPath) : net.connect(tcpPort, '127.0.0.1');
    let buf = '';
    sock.on('data', (d) => (buf += d));
    sock.on('error', reject);
    sock.on('end', () => {
      const body = buf.slice(buf.indexOf('\r\n\r\n') + 4);
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error(`bad answer: ${buf}`));
      }
    });
    sock.write(`GET / HTTP/1.1\r\n${headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}Connection: close\r\n\r\n`);
  });
}

const ana = { person: 'ana', actor: { kind: 'person', person: 'ana' } };
const viaServe = (login?: string): [string, string][] => [
  ['Host', 'localhost'],
  ['X-Forwarded-Host', 'td.example.com'],
  ...(login === undefined ? [] : ([['Tailscale-User-Login', login]] as [string, string][])),
];

test('single-user mode: every request is the local person, headers are ignored', async () => {
  setPeople(null);
  for (const via of ['unix', 'tcp'] as const) {
    assert.deepEqual((await send(via, [['Host', '127.0.0.1:5270']])).ctx, LOCAL_CTX);
    assert.deepEqual((await send(via, [['Host', '127.0.0.1:5270'], ['Tailscale-User-Login', 'ana@example.com']])).ctx, LOCAL_CTX);
  }
});

test('multiplayer: the person comes from Tailscale-User-Login over the socket', async () => {
  setPeople({ people: [person('ana', ['ana@example.com']), person('ben', ['ben@example.com'])] });
  assert.deepEqual((await send('unix', viaServe('ana@example.com'))).ctx, ana);
  assert.deepEqual((await send('unix', viaServe('ANA@Example.COM'))).ctx, ana);
  assert.deepEqual((await send('unix', [['Host', 'localhost'], ['tailscale-user-login', 'ben@example.com']])).ctx, {
    person: 'ben',
    actor: { kind: 'person', person: 'ben' },
  });
  assert.deepEqual((await send('unix', [['Host', 'localhost'], ['TAILSCALE-USER-LOGIN', 'ana@example.com']])).ctx, ana);
});

test('multiplayer: missing, empty or unknown login is forbidden', async () => {
  setPeople({ people: [person('ana', ['ana@example.com'])] });
  assert.equal((await send('unix', viaServe())).ctx, 'forbidden');
  assert.equal((await send('unix', viaServe(''))).ctx, 'forbidden');
  assert.equal((await send('unix', viaServe('   '))).ctx, 'forbidden');
  assert.equal((await send('unix', viaServe('evil@example.com'))).ctx, 'forbidden');
  assert.equal((await send('unix', viaServe('ana'))).ctx, 'forbidden');
  assert.equal((await send('unix', viaServe('ana@example.com.evil'))).ctx, 'forbidden'); // private-scan: allow lookalike test value
  // Other Tailscale headers alone are not a login.
  assert.equal((await send('unix', [...viaServe(), ['Tailscale-User-Name', 'ana'], ['Tailscale-User-Profile-Pic', 'x']])).ctx, 'forbidden');
});

test('multiplayer: the underscore variant is never read', async () => {
  setPeople({ people: [person('ana', ['ana@example.com'])] });
  for (const name of ['Tailscale_User_Login', 'tailscale_user_login', 'Tailscale_user_login', 'Tailscale-User_Login', 'TailscaleUserLogin'])
    assert.equal((await send('unix', [...viaServe(), [name, 'ana@example.com']])).ctx, 'forbidden', name);
  // Next to a real login, a forged underscore header does not change who it is.
  setPeople({ people: [person('ana', ['ana@example.com']), person('ben', ['ben@example.com'])] });
  assert.deepEqual((await send('unix', [...viaServe('ana@example.com'), ['Tailscale_User_Login', 'ben@example.com']])).ctx, ana);
  assert.deepEqual((await send('unix', [['Tailscale_User_Login', 'ben@example.com'], ...viaServe('ana@example.com')])).ctx, ana);
});

test('multiplayer: two login headers (forged next to a real one) are forbidden', async () => {
  setPeople({ people: [person('ana', ['ana@example.com']), person('ben', ['ben@example.com'])] });
  assert.equal((await send('unix', [...viaServe('ana@example.com'), ['Tailscale-User-Login', 'ben@example.com']])).ctx, 'forbidden');
  assert.equal((await send('unix', [...viaServe('ana@example.com'), ['tailscale-user-login', 'ana@example.com']])).ctx, 'forbidden');
  assert.equal((await send('unix', viaServe('ana@example.com, ben@example.com'))).ctx, 'forbidden');
});

test('multiplayer: a TCP listener never trusts the header (any local user could forge it)', async () => {
  setPeople({ people: [person('ana', ['ana@example.com'])] });
  assert.equal((await send('tcp', [['Host', '127.0.0.1'], ['Tailscale-User-Login', 'ana@example.com']])).ctx, 'forbidden');
  assert.equal((await send('tcp', [['Host', '127.0.0.1']])).ctx, 'forbidden');
});

test('multiplayer: a broken people.json lets nobody in', async () => {
  fs.writeFileSync(file, '{ broken');
  const orig = console.error;
  console.error = () => {};
  try {
    reloadPeople();
  } finally {
    console.error = orig;
  }
  assert.equal((await send('unix', viaServe('ana@example.com'))).ctx, 'forbidden');
});

test('forwardedHost: X-Forwarded-Host over the socket, Host over TCP', async () => {
  setPeople(null);
  assert.equal((await send('unix', viaServe())).host, 'td.example.com');
  assert.equal((await send('unix', [['Host', 'localhost'], ['X-Forwarded-Host', 'td.example.com:8443']])).host, 'td.example.com:8443');
  assert.equal((await send('unix', [['Host', 'localhost']])).host, null);
  assert.equal((await send('unix', [['Host', 'localhost'], ['X-Forwarded-Host', '']])).host, null);
  assert.equal((await send('unix', [['Host', 'localhost'], ['X-Forwarded-Host', 'a.example.com, b.example.com']])).host, 'a.example.com');
  assert.equal((await send('tcp', [['Host', '127.0.0.1:5270']])).host, '127.0.0.1:5270');
  // Over TCP a client-set X-Forwarded-Host is ignored.
  assert.equal((await send('tcp', [['Host', '127.0.0.1:5270'], ['X-Forwarded-Host', 'evil.example.com']])).host, '127.0.0.1:5270');
});

test('viaTailscale: a real Tailscale login over the socket, never the Taskdesk network or TCP (TAS-298 banner)', async () => {
  setPeople(null);
  assert.equal((await send('unix', viaServe('ana@example.com'))).tailscale, true);
  assert.equal((await send('unix', viaServe('ana@taskdesk.invalid'))).tailscale, false);
  assert.equal((await send('unix', viaServe('ANA@TASKDESK.INVALID'))).tailscale, false);
  assert.equal((await send('unix', viaServe())).tailscale, false);
  assert.equal((await send('tcp', [['Host', '127.0.0.1:5270'], ['Tailscale-User-Login', 'ana@example.com']])).tailscale, false);
});

test('a request through serve from this machine: nobody in server mode, as before on the Mac', async () => {
  setPeople({ people: [person('ana', ['ana@example.com'])] });
  for (const xff of ['127.0.0.1', '::1']) {
    const ctx = (await send('unix', [...viaServe('ana@example.com'), ['X-Forwarded-For', xff]])).ctx;
    if (isServer()) assert.equal(ctx, 'forbidden', xff);
    else assert.deepEqual(ctx, ana, xff);
  }
  setPeople(null);
  const ctx = (await send('unix', [['Host', 'localhost'], ['X-Forwarded-For', '127.0.0.1']])).ctx;
  if (isServer()) assert.equal(ctx, 'forbidden');
  else assert.deepEqual(ctx, LOCAL_CTX);
});

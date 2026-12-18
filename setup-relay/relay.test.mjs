// The setup relay end to end against an in-memory D1 (node:sqlite), with the server's reporter
// (scripts/server/setup-report.mjs) writing and the desktop app's module (electron/setupclaim.cjs) reading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeD1 } from './fake-d1.mjs';
import relay, { checkPut, DEFAULT_ORIGINS, LIMITS, MAX_BODY, TTL_MS } from './src/index.js';
import { run as report, deriveKeys } from '../scripts/server/setup-report.mjs';

const claim = createRequire(import.meta.url)('../electron/setupclaim.cjs');

const BASE = 'https://example.com/api/taskdesk-setup/v1';
const env = (DB, more = {}) => ({ DB, PAUSED: '0', ORIGINS: 'https://taskdesk.dev', ...more });
const req = (e, method, id, { body, write, ip = '192.0.2.1', origin } = {}) =>
  relay.fetch(
    new Request(`${BASE}/s/${id}`, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), 'cf-connecting-ip': ip, ...(write ? { authorization: `Bearer ${write}` } : {}), ...(origin ? { origin } : {}) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
    e,
  );

const TOKEN = await claim.makeToken();
const { id: ID, key: KEY } = claim.parseToken(TOKEN);
const KEYS = deriveKeys(Buffer.from(KEY));
const SEALED = 'A'.repeat(64);

test('put, get, delete: the newest report only, seq must grow', async () => {
  const e = env(fakeD1());
  assert.equal((await req(e, 'GET', ID)).status, 404);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write })).status, 200);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 5, sealed: 'B'.repeat(64) }, write: KEYS.write })).status, 200);
  const stale = await req(e, 'PUT', ID, { body: { seq: 5, sealed: 'C'.repeat(64) }, write: KEYS.write });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).seq, 5);
  const got = await (await req(e, 'GET', ID)).json();
  assert.equal(got.sealed, 'B'.repeat(64));
  assert.equal(typeof got.at, 'number');
  assert.equal((await req(e, 'DELETE', ID, { write: KEYS.write })).status, 200);
  assert.equal((await req(e, 'GET', ID)).status, 404);
});

test('only the first writer may write or delete', async () => {
  const e = env(fakeD1());
  await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write });
  const other = 'x'.repeat(43);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 9, sealed: 'D'.repeat(64) } })).status, 401);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 9, sealed: 'D'.repeat(64) }, write: other })).status, 403);
  assert.equal((await req(e, 'DELETE', ID, { write: other })).status, 403);
  assert.equal((await (await req(e, 'GET', ID)).json()).sealed, SEALED);
});

test('bad input: id, seq, sealed, size, content type', async () => {
  const e = env(fakeD1());
  assert.equal((await req(e, 'GET', 'short')).status, 400);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 0, sealed: SEALED }, write: KEYS.write })).status, 400);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 1, sealed: 'has spaces and more than forty characters ......' }, write: KEYS.write })).status, 400);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 1, sealed: 'A'.repeat(MAX_BODY) }, write: KEYS.write })).status, 413);
  assert.equal((await req(e, 'PUT', ID, { body: 'not json', write: KEYS.write })).status, 400);
  const r = await relay.fetch(new Request(`${BASE}/s/${ID}`, { method: 'PUT', headers: { authorization: `Bearer ${KEYS.write}` }, body: '{}' }), e);
  assert.equal(r.status, 415);
  assert.deepEqual(checkPut({ seq: 2 ** 60, sealed: SEALED }), { error: 'invalid', field: 'seq' });
});

test('48 hours: expired rows are gone on read and by the cron', async () => {
  const e = env(fakeD1());
  await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write });
  e.DB.db.prepare('UPDATE setups SET created = ?').run(Date.now() - TTL_MS - 1000);
  assert.equal((await req(e, 'GET', ID)).status, 404);
  // The id is buried: it never takes a report again.
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 2, sealed: SEALED }, write: KEYS.write })).status, 410);
  const t = claim.parseToken(await claim.makeToken());
  const w = deriveKeys(Buffer.from(t.key)).write;
  await req(e, 'PUT', t.id, { body: { seq: 1, sealed: SEALED }, write: w });
  e.DB.db.prepare('UPDATE setups SET created = ?').run(Date.now() - TTL_MS - 1000);
  await relay.scheduled({}, e);
  assert.equal(e.DB.db.prepare('SELECT COUNT(*) AS n FROM setups').get().n, 0);
  assert.equal((await req(e, 'PUT', t.id, { body: { seq: 2, sealed: SEALED }, write: w })).status, 410);
  // Tombstones go after 30 days.
  e.DB.db.prepare('UPDATE gone SET until = ?').run(Date.now() - 1);
  await relay.scheduled({}, e);
  assert.equal(e.DB.db.prepare('SELECT COUNT(*) AS n FROM gone').get().n, 0);
});

test('a deleted id stays deleted: a later PUT with the right secret gets 410', async () => {
  const e = env(fakeD1());
  await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write });
  assert.equal((await req(e, 'DELETE', ID, { write: KEYS.write })).status, 200);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 99, sealed: SEALED }, write: KEYS.write })).status, 410);
  assert.equal((await req(e, 'GET', ID)).status, 404);
});

test('nobody takes an id first: the id must be the hash of the write secret', async () => {
  const e = env(fakeD1());
  const squat = 'y'.repeat(43);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: squat })).status, 403);
  assert.equal((await req(e, 'DELETE', ID, { write: squat })).status, 403);
  assert.equal((await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write })).status, 200);
});

test('CORS: the website may only read, other origins get no headers', async () => {
  const e = env(fakeD1());
  await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write });
  const ok = await req(e, 'GET', ID, { origin: 'https://taskdesk.dev' });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://taskdesk.dev');
  const bad = await req(e, 'GET', ID, { origin: 'https://evil.example.com' });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const pre = await relay.fetch(new Request(`${BASE}/s/${ID}`, { method: 'OPTIONS', headers: { origin: 'https://taskdesk.dev' } }), e);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-methods'), 'GET');
  assert.equal(pre.headers.get('access-control-allow-headers'), null);
});

test('CORS: the website on dreamshift.dev and its old address taskdesk.dev may both read, by default and as deployed', async () => {
  const SITE = ['https://dreamshift.dev', 'https://www.dreamshift.dev', 'https://taskdesk.dev', 'https://www.taskdesk.dev'];
  const toml = fs.readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8');
  const deployed = /^ORIGINS = "([^"]*)"$/m.exec(toml)?.[1];
  assert.deepEqual(deployed?.split(','), SITE, 'wrangler.toml ORIGINS');
  assert.deepEqual(DEFAULT_ORIGINS.split(','), SITE, 'DEFAULT_ORIGINS');
  for (const ORIGINS of [deployed, undefined]) {
    const e = env(fakeD1(), { ORIGINS });
    await req(e, 'PUT', ID, { body: { seq: 1, sealed: SEALED }, write: KEYS.write });
    for (const origin of SITE) {
      const r = await req(e, 'GET', ID, { origin });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('access-control-allow-origin'), origin, `${origin} (ORIGINS ${ORIGINS ?? 'default'})`);
    }
    for (const origin of ['https://dreamshift.dev.evil.example.com', 'http://dreamshift.dev', 'https://help.dreamshift.dev', 'https://evil-dreamshift.dev']) {
      assert.equal((await req(e, 'GET', ID, { origin })).headers.get('access-control-allow-origin'), null, origin);
    }
  }
});

test('limits: new setups per address and hour, reads through the rate limiting binding', async () => {
  const e = env(fakeD1());
  let last;
  for (let i = 0; i <= LIMITS.createPerHour; i++) {
    const t = claim.parseToken(await claim.makeToken());
    last = await req(e, 'PUT', t.id, { body: { seq: 1, sealed: SEALED }, write: deriveKeys(Buffer.from(t.key)).write });
  }
  assert.equal(last.status, 429);
  let reads = 0;
  const limited = env(fakeD1(), { READ_LIMIT: { limit: async () => ({ success: ++reads <= 2 }) } });
  assert.equal((await req(limited, 'GET', ID)).status, 404);
  assert.equal((await req(limited, 'GET', ID)).status, 404);
  assert.equal((await req(limited, 'GET', ID)).status, 429);
  // Without the binding the same limit counts in the database.
  // The database counts per clock minute: hold the clock inside one minute so a minute change cannot split the count.
  const plain = env(fakeD1(), { IP_SALT: 'test-salt' });
  const realNow = Date.now;
  const frozen = Math.floor(realNow() / 60000) * 60000 + 1000;
  Date.now = () => frozen;
  let st = 0;
  try {
    for (let i = 0; i <= LIMITS.getPerMinute; i++) st = (await req(plain, 'GET', ID, { ip: '192.0.2.77' })).status;
  } finally {
    Date.now = realNow;
  }
  assert.equal(st, 429);
  assert.equal((await req(plain, 'GET', ID, { ip: '192.0.2.78' })).status, 404);
  // The counters hold no plain or plainly hashed address.
  const keys = plain.DB.db.prepare('SELECT k FROM counts').all().map((r) => r.k).join(' ');
  assert.ok(!keys.includes('192.0.2.77'));
});

test('paused: no reads or writes', async () => {
  const e = env(fakeD1(), { PAUSED: '1' });
  assert.equal((await req(e, 'GET', ID)).status, 503);
  const info = await (await relay.fetch(new Request(BASE), e)).json();
  assert.equal(info.paused, true);
});

test('end to end: the server reports through the relay, the desktop app opens each step and the invite link', async () => {
  const e = env(fakeD1());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-setup-'));
  const files = { TASKDESK_CLAIM_FILE: path.join(dir, 'claim'), TASKDESK_SETUP_STATE: path.join(dir, 'state.json'), TASKDESK_SETUP_LOG: path.join(dir, 'log'), TASKDESK_SETUP_RELAY: 'https://relay.example.com/api/taskdesk-setup/v1' };
  fs.writeFileSync(files.TASKDESK_CLAIM_FILE, `${TOKEN}\n`, { mode: 0o600 });
  fs.writeFileSync(files.TASKDESK_SETUP_LOG, `apt ok\nTS_AUTHKEY=tskey-auth-abcdef0123\nerror: ${TOKEN}\nfatal: Headscale did not start\n`);
  // The reporter's fetch goes to the Worker in process.
  const fetchToRelay = (url, init) => relay.fetch(new Request(String(url).replace('https://relay.example.com', 'https://example.com'), { ...init, headers: { ...init.headers, 'cf-connecting-ip': '192.0.2.9' } }), e);
  const deps = { fetch: fetchToRelay, dmi: { vendor: 'Hetzner', product: 'vServer' }, route: '1.1.1.1 via 192.0.2.1 dev eth0 src 192.0.2.10 uid 0' };
  const keys = await claim.deriveKeys(KEY);
  const read = async () => {
    const r = await req(e, 'GET', ID, { origin: 'https://taskdesk.dev' });
    return r.status === 200 ? claim.open((await r.json()).sealed, keys, ID) : null;
  };
  assert.equal(claim.viewOf(await read()).phase, 'waiting');
  assert.equal(await report(['init'], files, deps), '');
  let s = await read();
  assert.equal(s.server.provider, 'hetzner');
  assert.equal(s.server.ip, '192.0.2.10');
  await report(['step', 'install', 'running', 'Installing Node and Chrome'], files, deps);
  await report(['info', 'meshHost=192-0-2-10.sslip.io'], files, deps);
  await report(['step', 'network', 'running', 'Headscale asks Let’s Encrypt for a certificate'], files, deps);
  s = await read();
  let v = claim.viewOf(s, { checks: { tcp: 'fail', udp: 'ok' } });
  assert.equal(v.phase, 'running');
  assert.equal(v.body, 'Headscale asks Let’s Encrypt for a certificate');
  assert.equal(v.steps.find((x) => x.id === 'install').status, 'running');
  assert.equal(v.fix.name, 'Hetzner');
  assert.match(v.fix.text, /Firewalls/);
  await report(['step', 'network', 'failed', 'Let’s Encrypt could not get a certificate'], files, deps);
  s = await read();
  v = claim.viewOf(s);
  assert.equal(v.phase, 'failed');
  assert.ok(v.log.some((l) => /Headscale did not start/.test(l)));
  assert.ok(!JSON.stringify(v.log).includes(TOKEN), 'the token never reaches the log tail');
  assert.ok(!JSON.stringify(v.log).includes('tskey-auth-abcdef0123'));
  await report(['step', 'network', 'done'], files, deps);
  const code = 'taskdesk://join?control=https%3A%2F%2F192-0-2-10.sslip.io&target=taskdesk.mesh.internal%3A80&key=hskey-auth-0123456789abcdef';
  await report(['join'], files, { ...deps, stdin: `${code}\n` });
  v = claim.viewOf(await read());
  assert.equal(v.phase, 'ready');
  assert.equal(v.join.code, code);
  await report(['joined'], files, deps);
  v = claim.viewOf(await read());
  assert.equal(v.phase, 'joined');
  assert.equal(v.join, null);
  assert.match(await report(['join'], files, { ...deps, stdin: code }), /joined already/);
  await report(['delete'], files, deps);
  assert.equal(await read(), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('expired setup returns 410 on PUT instead of resurrecting, and DELETE is rate-limited', async () => {
  const db = fakeD1();
  const e = env(db);
  const put1 = await req(e, 'PUT', ID, { write: KEYS.write, body: { seq: 1, sealed: SEALED }, ip: '198.51.100.10' });
  assert.equal(put1.status, 200);
  // Age the row past TTL_MS before the cron runs.
  await db.prepare('UPDATE setups SET created = ? WHERE id = ?').bind(Date.now() - TTL_MS - 1000, ID).run();
  const putExpired = await req(e, 'PUT', ID, { write: KEYS.write, body: { seq: 2, sealed: SEALED }, ip: '198.51.100.10' });
  assert.equal(putExpired.status, 410);
  const getAfter = await req(e, 'GET', ID, { ip: '198.51.100.10' });
  assert.equal(getAfter.status, 404);

  // DELETE is rate-limited per IP.
  const e2 = env(fakeD1());
  let lastStatus = 200;
  for (let i = 0; i <= LIMITS.putPerHour; i++) {
    const r = await req(e2, 'DELETE', ID, { write: KEYS.write, ip: '198.51.100.11' });
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429);
});

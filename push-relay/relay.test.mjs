// The push relay end to end against an in-memory D1 (node:sqlite) and a fake Apple.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.mjs';
import { generateKeyPairSync } from 'node:crypto';
import relay, { apnsPayload, checkRegister, checkSend, fcmMessage, GENERIC, LIMITS, MAX_PER_TOKEN, STALE_MS } from './src/index.js';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const FCM_KEY = Buffer.from(JSON.stringify({ project_id: 'example-project', client_email: 'relay@example.com', private_key: rsa, token_uri: 'https://oauth2.example.com/token' })).toString('base64');
const env = (DB, more = {}) => ({ DB, TOPIC: 'ai.example.app', PAUSED: '0', APNS_KEY: Buffer.from(pem).toString('base64'), APNS_KEY_ID: 'KEYIDXXXXX', APNS_TEAM_ID: 'TEAMIDXXXX', FCM_KEY, ...more });

let apple = [];
let google = [];
let answer = () => ({ status: 200 });
let googleAnswer = () => ({ status: 200 });
globalThis.fetch = async (url, init) => {
  if (url.startsWith('https://oauth2.example.com/')) {
    google.push({ url, body: String(init.body) });
    return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 });
  }
  if (url.startsWith('https://fcm.googleapis.com/')) {
    google.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = googleAnswer(url);
    return new Response(JSON.stringify(a.status === 200 ? { name: 'projects/x/messages/1' } : { error: { status: a.code, message: a.message ?? '', details: a.errorCode ? [{ errorCode: a.errorCode }] : [] } }), { status: a.status });
  }
  apple.push({ url, headers: init.headers, body: JSON.parse(init.body) });
  const a = answer(url);
  return new Response(a.status === 200 ? '' : JSON.stringify({ reason: a.reason }), { status: a.status });
};

const call = (e, path, body, ip = '192.0.2.1') =>
  relay.fetch(new Request(`https://example.com/api/taskdesk-push/v1/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) }), e);

const TOKEN = 'ab'.repeat(32);
const FCM_TOKEN = `dQw4w9WgXcQ:APA91b${'Xy_-Z9'.repeat(25)}`;
const SEALED = Buffer.alloc(80, 7).toString('base64');

test('register, send: Apple gets only the fixed text, the blob and the badge', async () => {
  const e = env(fakeD1());
  apple = [];
  answer = () => ({ status: 200 });
  const reg = await (await call(e, 'register', { token: TOKEN, env: 'production' })).json();
  assert.equal(reg.ok, true);
  const r = await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'alert', sealed: SEALED, badge: 3, collapse: 'abc123', urgent: true, title: 'leak?' });
  assert.equal(r.status, 200);
  assert.equal(apple.length, 1);
  assert.match(apple[0].url, /api\.push\.apple\.com\/3\/device\/abab/);
  assert.deepEqual(apple[0].body, { aps: { alert: GENERIC, sound: 'default', 'mutable-content': 1, badge: 3, 'interruption-level': 'time-sensitive' }, e: SEALED });
  assert.equal(apple[0].headers['apns-topic'], 'ai.example.app');
  assert.equal(apple[0].headers['apns-collapse-id'], 'abc123');
  assert.match(apple[0].headers.authorization, /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
});

test('a wrong secret or an unknown handle sends nothing', async () => {
  const e = env(fakeD1());
  apple = [];
  const reg = await (await call(e, 'register', { token: TOKEN })).json();
  assert.equal((await call(e, 'send', { handle: reg.handle, secret: 'x'.repeat(32), type: 'badge', badge: 1 })).status, 401);
  assert.equal((await call(e, 'send', { handle: 'y'.repeat(24), secret: reg.secret, type: 'badge', badge: 1 })).status, 401);
  assert.equal(apple.length, 0);
});

test('one phone, several servers: each sign-up of the same token gets its own handle and the others keep working', async () => {
  const e = env(fakeD1());
  const a = await (await call(e, 'register', { token: TOKEN })).json();
  const b = await (await call(e, 'register', { token: TOKEN })).json();
  assert.notEqual(a.handle, b.handle);
  assert.equal((await call(e, 'send', { handle: a.handle, secret: a.secret, type: 'badge', badge: 0 })).status, 200);
  assert.equal((await call(e, 'send', { handle: b.handle, secret: b.secret, type: 'badge', badge: 0 })).status, 200);
  assert.equal(e.DB.db.prepare('SELECT COUNT(*) AS n FROM devices WHERE token = ?').get(TOKEN).n, 2);
});

test(`at most ${MAX_PER_TOKEN} active sign-ups per token: unauthenticated sign-ups never evict active rows, only stale ones (>30d) or authenticated replacements`, async () => {
  const e = env(fakeD1());
  const realNow = Date.now;
  let t = 1_700_000_000_000;
  Date.now = () => (t += 1000);
  try {
    const regs = [];
    for (let i = 0; i < MAX_PER_TOKEN; i++) regs.push(await (await call(e, 'register', { token: TOKEN }, `192.0.2.${i + 1}`)).json());
    const other = await (await call(e, 'register', { token: 'cd'.repeat(32) }, '192.0.2.50')).json();
    // A 9th unauthenticated sign-up is refused with 429 and evicts nothing.
    const refused = await call(e, 'register', { token: TOKEN }, '192.0.2.99');
    assert.equal(refused.status, 429);
    assert.equal(e.DB.db.prepare('SELECT COUNT(*) AS n FROM devices WHERE token = ?').get(TOKEN).n, MAX_PER_TOKEN);
    for (const r of regs) assert.equal((await call(e, 'send', { handle: r.handle, secret: r.secret, type: 'badge', badge: 0 })).status, 200);
    // A server holding its own handle + secret can replace its own registration without hitting the cap.
    const rotated = await (await call(e, 'register', { token: TOKEN, handle: regs[0].handle, secret: regs[0].secret }, '192.0.2.1')).json();
    assert.equal(rotated.ok, true);
    assert.equal((await call(e, 'send', { handle: regs[0].handle, secret: regs[0].secret, type: 'badge', badge: 0 })).status, 401);
    assert.equal((await call(e, 'send', { handle: rotated.handle, secret: rotated.secret, type: 'badge', badge: 0 })).status, 200);
    // Once a row is stale (> STALE_MS without a send), a new sign-up may reclaim that stale slot (not active ones).
    t += STALE_MS + 60_000;
    // Touch every row except regs[1] so only regs[1] is stale.
    for (const r of [rotated, ...regs.slice(2)]) assert.equal((await call(e, 'send', { handle: r.handle, secret: r.secret, type: 'badge', badge: 0 })).status, 200);
    const ninth = await (await call(e, 'register', { token: TOKEN }, '192.0.2.100')).json();
    assert.equal(ninth.ok, true);
    assert.equal((await call(e, 'send', { handle: regs[1].handle, secret: regs[1].secret, type: 'badge', badge: 0 })).status, 401, 'the stale row went');
    for (const r of [rotated, ...regs.slice(2), ninth]) assert.equal((await call(e, 'send', { handle: r.handle, secret: r.secret, type: 'badge', badge: 0 })).status, 200);
    assert.equal((await call(e, 'send', { handle: other.handle, secret: other.secret, type: 'badge', badge: 0 })).status, 200, 'another token is not touched');
  } finally {
    Date.now = realNow;
  }
});

test('holding only a push token cannot evict another server\'s registration', async () => {
  const e = env(fakeD1());
  answer = () => ({ status: 200 });
  const victim = await (await call(e, 'register', { token: TOKEN }, '192.0.2.1')).json();
  assert.equal(victim.ok, true);
  // Attacker spams /register with only TOKEN across many IPs.
  for (let i = 0; i < MAX_PER_TOKEN + 5; i++) await call(e, 'register', { token: TOKEN }, `198.51.100.${i + 1}`);
  // Victim's registration still works.
  assert.equal((await call(e, 'send', { handle: victim.handle, secret: victim.secret, type: 'badge', badge: 1 })).status, 200);
  // Wrong secret cannot replace victim's registration either.
  assert.equal((await call(e, 'register', { token: TOKEN, handle: victim.handle, secret: 'x'.repeat(32) }, '198.51.100.99')).status, 401);
  assert.equal((await call(e, 'send', { handle: victim.handle, secret: victim.secret, type: 'badge', badge: 1 })).status, 200);
});

test('the migration to several sign-ups per token keeps the rows that were there', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const fs = await import('node:fs');
  const db = new DatabaseSync(':memory:');
  const dir = new URL('./migrations/', import.meta.url);
  const files = fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort();
  for (const f of files.filter((x) => x < '0003')) db.exec(fs.readFileSync(new URL(f, dir), 'utf8'));
  db.prepare("INSERT INTO devices (handle, token, env, secret_hash, created, last, platform) VALUES ('h1', ?, 'production', 's1', 1, 2, 'apns'), ('h2', ?, 'production', 's2', 3, 4, 'fcm')").run(TOKEN, FCM_TOKEN);
  for (const f of files.filter((x) => x >= '0003')) db.exec(fs.readFileSync(new URL(f, dir), 'utf8'));
  assert.deepEqual(db.prepare('SELECT handle, token, env, secret_hash, created, last, platform FROM devices ORDER BY handle').all().map((r) => ({ ...r })), [
    { handle: 'h1', token: TOKEN, env: 'production', secret_hash: 's1', created: 1, last: 2, platform: 'apns' },
    { handle: 'h2', token: FCM_TOKEN, env: 'production', secret_hash: 's2', created: 3, last: 4, platform: 'fcm' },
  ]);
  db.prepare("INSERT INTO devices (handle, token, env, secret_hash, created, last) VALUES ('h3', ?, 'production', 's3', 5, 6)").run(TOKEN);
});

test('the migration keeps the rows and the platform and drops UNIQUE on the token', () => {
  const e = env(fakeD1());
  const cols = e.DB.db.prepare('PRAGMA table_info(devices)').all().map((c) => c.name);
  assert.deepEqual(cols.sort(), ['created', 'env', 'handle', 'last', 'platform', 'secret_hash', 'token']);
  const unique = e.DB.db.prepare('PRAGMA index_list(devices)').all().filter((i) => i.unique && i.origin !== 'pk');
  assert.deepEqual(unique, []);
});

test('limits: sends per phone and hour, sign-ups per address and hour', async () => {
  const e = env(fakeD1());
  answer = () => ({ status: 200 });
  const reg = await (await call(e, 'register', { token: TOKEN })).json();
  let last;
  for (let i = 0; i <= LIMITS.sendPerHour; i++) last = await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'badge', badge: 1 });
  assert.equal(last.status, 429);
  for (let i = 0; i < LIMITS.registerPerHour; i++) await call(e, 'register', { token: (i + 10).toString(16).padStart(2, '0').repeat(32) }, '192.0.2.9');
  assert.equal((await call(e, 'register', { token: 'cd'.repeat(32) }, '192.0.2.9')).status, 429);
  assert.equal((await call(e, 'register', { token: 'cd'.repeat(32) }, '192.0.2.10')).status, 200);
});

test('a token Apple no longer knows is deleted and the server hears 410', async () => {
  const e = env(fakeD1());
  const reg = await (await call(e, 'register', { token: TOKEN })).json();
  answer = () => ({ status: 410, reason: 'Unregistered' });
  assert.equal((await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'alert', sealed: SEALED })).status, 410);
  assert.equal(e.DB.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 0);
});

test('a development token is tried in the sandbox once and remembered there', async () => {
  const e = env(fakeD1());
  apple = [];
  const reg = await (await call(e, 'register', { token: TOKEN, env: 'production' })).json();
  answer = (url) => (url.includes('sandbox') ? { status: 200 } : { status: 400, reason: 'BadDeviceToken' });
  assert.equal((await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'alert', sealed: SEALED })).status, 200);
  assert.equal(e.DB.db.prepare('SELECT env FROM devices').get().env, 'development');
});

test('input checks', () => {
  const ok = { handle: 'h'.repeat(24), secret: 's'.repeat(32) };
  assert.equal(checkSend({ ...ok, type: 'alert' }).field, 'sealed');
  assert.equal(checkSend({ ...ok, type: 'alert', sealed: '<b>hello</b>'.repeat(5) }).field, 'sealed');
  assert.equal(checkSend({ ...ok, type: 'alert', sealed: SEALED, collapse: 'task id with spaces' }).field, 'collapse');
  assert.equal(checkSend({ ...ok, type: 'badge' }).field, 'badge');
  assert.equal(checkSend({ ...ok, type: 'push' }).field, 'type');
  assert.deepEqual(apnsPayload({ type: 'background', sealed: SEALED }), { aps: { 'content-available': 1 }, e: SEALED });
});

test('Android: an FCM sign-up, and Google gets a data message with only the blob (no notification of its own)', async () => {
  const e = env(fakeD1());
  apple = [];
  google = [];
  googleAnswer = () => ({ status: 200 });
  const reg = await (await call(e, 'register', { token: FCM_TOKEN, platform: 'fcm' })).json();
  assert.equal(reg.ok, true);
  assert.equal(e.DB.db.prepare('SELECT platform, token FROM devices').get().platform, 'fcm');
  assert.equal(e.DB.db.prepare('SELECT token FROM devices').get().token, FCM_TOKEN); // the case of an FCM token stays
  const r = await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'alert', sealed: SEALED, badge: 3, collapse: 'abc123', urgent: true, title: 'leak?' });
  assert.equal(r.status, 200);
  assert.equal(apple.length, 0);
  const sent = google.find((g) => g.url.includes('fcm.googleapis.com'));
  assert.match(sent.url, /\/v1\/projects\/example-project\/messages:send$/);
  assert.equal(sent.headers.authorization, 'Bearer ya29.test');
  assert.deepEqual(sent.body, { message: { token: FCM_TOKEN, data: { e: SEALED }, android: { priority: 'high', ttl: '86400s', collapse_key: 'abc123' } } });
  // The service account's assertion: RS256, the messaging scope, for the token address.
  const assertion = new URLSearchParams(google[0].body).get('assertion');
  const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString());
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
  assert.equal(claims.aud, 'https://oauth2.example.com/token');
  // A badge-only push sends nothing to Android (the app counts its own notifications).
  google = [];
  assert.equal((await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'badge', badge: 1 })).status, 200);
  assert.equal(google.length, 0);
});

test('Android: a token Google no longer knows is deleted and the server hears 410', async () => {
  const e = env(fakeD1());
  const reg = await (await call(e, 'register', { token: FCM_TOKEN, platform: 'fcm' })).json();
  googleAnswer = () => ({ status: 404, code: 'NOT_FOUND', errorCode: 'UNREGISTERED' });
  const r = await call(e, 'send', { handle: reg.handle, secret: reg.secret, type: 'background', sealed: SEALED });
  assert.equal(r.status, 410);
  assert.equal(e.DB.db.prepare('SELECT COUNT(*) AS n FROM devices').get().n, 0);
  googleAnswer = () => ({ status: 200 });
});

test('Android: without FCM_KEY the relay refuses Android sign-ups and says so', async () => {
  const e = env(fakeD1(), { FCM_KEY: undefined });
  assert.equal((await call(e, 'register', { token: FCM_TOKEN, platform: 'fcm' })).status, 501);
  const info = await (await relay.fetch(new Request('https://example.com/api/taskdesk-push/v1'), e)).json();
  assert.equal(info.fcm, null);
  const withKey = await (await relay.fetch(new Request('https://example.com/api/taskdesk-push/v1'), env(fakeD1()))).json();
  assert.equal(withKey.fcm, 'example-project');
});

test('Android input checks', () => {
  assert.equal(checkRegister({ token: 'short', platform: 'fcm' }).field, 'token');
  assert.equal(checkRegister({ token: `${FCM_TOKEN}<script>`, platform: 'fcm' }).field, 'token');
  assert.deepEqual(checkRegister({ token: FCM_TOKEN, platform: 'fcm', env: 'development' }), { token: FCM_TOKEN, env: 'production', platform: 'fcm' });
  assert.equal(fcmMessage({ type: 'badge', badge: 1 }, FCM_TOKEN), null);
  assert.deepEqual(fcmMessage({ type: 'background', sealed: SEALED }, FCM_TOKEN).message.data, { e: SEALED });
});

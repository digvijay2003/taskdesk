// The phone apps' "Create my server" (TAS-291): phoneloader.js runs in a vm like the phones' web view, with the real
// files (cloudcreate, createflow, createdlist, setupwatch, setupclaim, phonesetup) and no Node in reach; the app's side
// is played here: it answers each `request` from a fake Hetzner API and a fake setup relay, keeps what `persist` says
// and draws nothing. Checks the token stays in the Authorization header to the provider only, the records hold no
// token, the setup token is inside the user data, the watcher reads the relay and hands the join code over.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const claim = require('./setupclaim.cjs');
const { until } = require('../server/testuntil.ts');

const FILES = ['phonesetup.cjs', 'cloudcreate.cjs', 'createflow.cjs', 'createdlist.cjs', 'setupwatch.cjs', 'setupclaim.cjs'];
// Made at run time, so the secret scan does not take a made-up token for a real one.
const TOKEN = ['hz', 'fake', 'p'.repeat(40), 'SECRET'].join('');

const price = (location, gross) => ({ location, price_monthly: { net: String(gross / 1.19), gross: String(gross) } });
const LOCATIONS = [{ name: 'fsn1', city: 'Falkenstein', country: 'DE', description: 'Falkenstein DC Park 1' }];
const TYPES = [
  { name: 'cx23', cores: 2, memory: 4, disk: 40, architecture: 'x86', cpu_type: 'shared', locations: [{ name: 'fsn1' }], prices: [price('fsn1', 4.75)] },
  { name: 'cx33', cores: 4, memory: 8, disk: 80, architecture: 'x86', cpu_type: 'shared', locations: [{ name: 'fsn1' }], prices: [price('fsn1', 7.73)] },
];

/** The phone: the web view (a vm with only what a browser has) and the app around it. */
function phone({ relay }) {
  const seen = [];
  const msgs = [];
  const saved = {};
  const ctx = {
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    AbortSignal,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 20)),
    clearTimeout,
    console,
    crypto: globalThis.crypto,
    atob,
    btoa,
  };
  ctx.globalThis = ctx;
  ctx.TaskdeskPhone = { files: Object.fromEntries(FILES.map((f) => [f, fs.readFileSync(path.join(__dirname, f), 'utf8')])) };
  vm.createContext(ctx);
  // The app's side of the bridge.
  ctx.TaskdeskPhone.post = (text) => {
    const msg = JSON.parse(text);
    msgs.push(msg);
    if (msg.type === 'persist') saved[msg.key] = msg.value;
    if (msg.type === 'request') {
      seen.push(msg);
      Promise.resolve(answer(msg, relay)).then((r) => ctx.TaskdeskPhone.receive(JSON.stringify({ type: 'reply', id: msg.id, ...r })));
    }
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'phoneloader.js'), 'utf8'), ctx);
  const send = (m) => ctx.TaskdeskPhone.receive(JSON.stringify(m));
  const last = (type) => msgs.filter((m) => m.type === type).at(-1);
  return { ctx, seen, msgs, saved, send, last };
}

function answer(msg, relay) {
  const url = new URL(msg.url);
  const json = (status, j) => ({ status, body: JSON.stringify(j) });
  if (url.host === 'api.hetzner.cloud') {
    if (msg.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: { code: 'unauthorized', message: 'unable to authenticate' } });
    const page = (key, list) => json(200, { [key]: list, meta: { pagination: { page: 1, per_page: 50, next_page: null } } });
    if (msg.method === 'GET' && url.pathname === '/v1/locations') return page('locations', LOCATIONS);
    if (msg.method === 'GET' && url.pathname === '/v1/server_types') return page('server_types', TYPES);
    if (msg.method === 'GET' && url.pathname === '/v1/servers') return page('servers', []);
    if (msg.method === 'POST' && url.pathname === '/v1/servers') return json(201, { server: { id: 4711, name: JSON.parse(msg.body).name, status: 'initializing', public_net: { ipv4: { ip: '203.0.113.9' } } } });
    if (msg.method === 'GET' && url.pathname === '/v1/servers/4711') return json(200, { server: { id: 4711, name: 'taskdesk', status: 'running', public_net: { ipv4: { ip: '203.0.113.9' } } } });
    return json(404, { error: { code: 'not_found', message: 'not found' } });
  }
  if (msg.url.startsWith(claim.RELAY)) return relay.get();
  if (url.pathname === '/health') return json(200, { status: 'pass' });
  return { status: 0, error: 'offline' };
}

test('the loader gives the files what they need of Node: base64 and hex Buffers, random bytes', () => {
  const p = phone({ relay: { get: () => ({ status: 404, body: '' }) } });
  const cc = p.ctx.TaskdeskPhone.require('cloudcreate.cjs');
  assert.match(cc.newRequestId(), /^[0-9a-f]{16}$/);
  assert.equal(p.msgs[0].type, 'ready');
  // Vultr and Akamai send the user data base64 encoded: the same bytes as Node's Buffer.
  const { Buffer: B } = p.ctx.TaskdeskPhone.node;
  for (const text of ['#cloud-config\nwrite_files: [äöü ✓]\n', '', 'a', 'ab', 'abc']) {
    const b64 = B.from(text, 'utf8').toString('base64');
    assert.equal(b64, Buffer.from(text, 'utf8').toString('base64'));
    assert.equal(B.from(b64, 'base64').toString('utf8'), text);
  }
  assert.equal(B.from('00ff10', 'hex').toString('hex'), '00ff10');
  assert.equal(p.ctx.TaskdeskPhone.node.crypto.randomBytes(8).length, 8);
});

test('Hetzner from the phone: token only to the provider, nothing kept with it, the setup watched to its join code', async (tt) => {
  let report = null;
  const relay = { get: () => (report ? { status: 200, body: JSON.stringify({ sealed: report }) } : { status: 404, body: '' }) };
  const p = phone({ relay });
  tt.after(() => p.send({ type: 'stop' }));
  p.send({ type: 'start', saved: {}, tz: 'Europe/Berlin', channel: 'beta', raw: { provider: 'hetzner' } });
  assert.equal(p.last('model').model.step, 'token');
  p.send({ type: 'act', action: 'token', token: TOKEN });
  await until('the plan', () => p.last('model')?.model.step === 'plan', 5000);
  const plan = p.last('model').model;
  assert.equal(plan.region, 'fsn1');
  assert.ok(plan.price.includes('7.73') || plan.price.includes('4.75'), plan.price);
  assert.ok(!JSON.stringify(p.msgs).includes('SECRET') || p.msgs.every((m) => m.type === 'request' || !JSON.stringify(m).includes('SECRET')), 'no token in a model');
  p.send({ type: 'act', action: 'create' });
  await until('the server made and the setup watched', () => p.saved.setup && p.last('watch'), 5000);
  // The token went only to the provider's API, only in its header.
  for (const r of p.seen) {
    const has = JSON.stringify(r).includes('SECRET');
    if (has) assert.equal(new URL(r.url).host, 'api.hetzner.cloud');
    if (has) assert.equal(r.headers.authorization, `Bearer ${TOKEN}`);
    if (new URL(r.url).host === 'api.hetzner.cloud') assert.ok(!String(r.body || '').includes('SECRET'));
  }
  // What the app keeps holds no token; the setup token is in the user data the provider got.
  assert.ok(!JSON.stringify(p.saved).includes('SECRET'));
  const made = JSON.parse(p.seen.find((r) => r.method === 'POST' && r.url.endsWith('/v1/servers')).body);
  assert.ok(made.user_data.includes(`TASKDESK_CLAIM=${p.saved.setup.claim}`));
  assert.ok(made.user_data.includes('TASKDESK_UPDATE_CHANNEL=beta'));
  assert.deepEqual(p.saved.setup.server, { provider: 'hetzner', id: '4711', name: 'taskdesk', ip: '203.0.113.9', consoleUrl: 'https://console.hetzner.com/projects' });
  assert.deepEqual(p.saved.created.map((e) => [e.provider, e.id]), [['hetzner', '4711']]);
  assert.equal(p.saved.pending, null);
  assert.equal(p.last('watch').view.phase, 'waiting');

  // The server reports its join code: the phone gets it with the network's host.
  const t = claim.parseToken(p.saved.setup.claim);
  const keys = await claim.deriveKeys(t.key, t.id);
  const host = '203-0-113-9.sslip.io';
  const code = `taskdesk://join?control=${encodeURIComponent(`https://${host}`)}&target=taskdesk%3A80&key=${'k'.repeat(48)}`;
  report = await claim.seal({ v: 1, id: t.id, seq: 3, server: { ip: '203.0.113.9', meshHost: host, provider: 'hetzner' }, steps: [{ id: 'join', status: 'done' }], join: { code, until: Date.now() + 600_000 } }, keys);
  await until('the join code', () => p.last('join'), 5000);
  assert.deepEqual({ ...p.last('join') }, { type: 'join', code, control: host, ip: '203.0.113.9' });

  // Joined: the setup and the server leave the lists.
  p.send({ type: 'forget', joined: true });
  assert.equal(p.saved.setup, null);
  assert.deepEqual(p.saved.created, []);
  p.send({ type: 'stop' });
});

test('a setup the app kept is watched again at start; only https goes out', async (tt) => {
  const token = await claim.makeToken();
  const p = phone({ relay: { get: () => ({ status: 404, body: '' }) } });
  tt.after(() => p.send({ type: 'stop' }));
  p.send({ type: 'start', saved: { setup: { claim: token, server: { provider: 'hetzner', id: '1', ip: '203.0.113.9' } }, created: [] }, tz: 'UTC' });
  await until('the relay asked', () => p.seen.some((r) => r.url.startsWith(claim.RELAY)), 5000);
  assert.equal(p.last('state').state.watching, true);
  const { fetchVia } = require('./phonesetup.cjs');
  await assert.rejects(fetchVia(async () => ({ status: 200, body: '' }))('http://api.hetzner.cloud/v1/locations'), /https/);
  p.send({ type: 'stop' });
});

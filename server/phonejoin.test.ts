// "Connect from my phone": the server seals a desktop invite to the key the desktop's QR code named, and only the
// desktop app's own reader (electron/phonejoin.cjs) with the private key opens it. Against a fake relay; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseClaim, parsePub, relayOf, sendToClaim } from './phonejoin.ts';
import { until } from './testuntil.ts';

const require = createRequire(import.meta.url);
const claim = require('../electron/setupclaim.cjs');
const pj = require('../electron/phonejoin.cjs');

const CODE = 'taskdesk://join?control=https%3A%2F%2Fnet.example.com&target=100.64.0.1&key=abc';

function fakeRelay() {
  const store = new Map<string, { seq: number; sealed: string; write: string }>();
  const calls: { method: string; url: string; auth?: string }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET';
    const auth = (init.headers as Record<string, string> | undefined)?.authorization;
    calls.push({ method, url, auth });
    const id = url.split('/s/')[1];
    if (method === 'PUT') {
      const b = JSON.parse(String(init.body));
      store.set(id, { seq: b.seq, sealed: b.sealed, write: String(auth) });
      return new Response('{"ok":true}', { status: 200 });
    }
    if (method === 'DELETE') {
      if (store.get(id)?.write !== auth) return new Response('{}', { status: 403 });
      store.delete(id);
      return new Response('{"ok":true}', { status: 200 });
    }
    const s = store.get(id);
    return s ? new Response(JSON.stringify({ sealed: s.sealed, at: 1 }), { status: 200 }) : new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { f, store, calls };
}

test('a claim made by the desktop app parses here; a changed one does not', async () => {
  const token = await claim.makeToken();
  assert.ok(parseClaim(token));
  assert.equal(parseClaim(token.slice(0, -2) + 'AA'), null);
  assert.equal(parseClaim('tdc1_nope'), null);
  assert.equal(parseClaim(undefined), null);
});

test('the server seals the invite to the desktop key; the desktop opens it, joins only with it and clears the relay', async () => {
  const { token, pub, privateKey } = await pj.makePair();
  const relay = fakeRelay();
  const env = { TASKDESK_SETUP_RELAY: 'https://relay.example.com/api/taskdesk-setup/v1' };
  const until = Date.now() + 30 * 60_000;
  const r = await sendToClaim(token, pub, CODE, until, 'https://net.example.com', { fetch: relay.f, env });
  assert.deepEqual(r, { ok: true });
  const put = relay.calls[0];
  assert.equal(put.method, 'PUT');
  assert.match(put.url, /^https:\/\/relay\.example\.com\/api\/taskdesk-setup\/v1\/s\/[A-Za-z0-9_-]{22}$/);
  // The relay holds nothing readable.
  const stored = [...relay.store.values()][0];
  assert.ok(!stored.sealed.includes('join'));

  const got = await new Promise<{ code: string; host: string }>((resolve, reject) => {
    pj.createPairWatch({ token, pub, privateKey, relay: env.TASKDESK_SETUP_RELAY, intervalMs: 5, deps: { fetch: relay.f }, onInvite: resolve, onError: (e: string) => e && reject(new Error(e)) }).start();
  });
  assert.equal(got.code, CODE);
  assert.equal(got.host, 'net.example.com');
  await pj.clearRelay(token, { relay: env.TASKDESK_SETUP_RELAY, fetchImpl: relay.f });
  assert.equal(relay.store.size, 0);
});

test('someone who saw the QR code (token and public key) cannot read the invite', async () => {
  const { token, pub, privateKey } = await pj.makePair();
  const relay = fakeRelay();
  const env = { TASKDESK_SETUP_RELAY: 'https://relay.example.com/x' };
  await sendToClaim(token, pub, CODE, Date.now() + 60_000, 'https://net.example.com', { fetch: relay.f, env });
  const { sealed } = [...relay.store.values()][0];
  const id = claim.parseToken(token).id;
  // Everything in the QR code, but another private key: no way in.
  const other = await pj.makePair();
  assert.throws(() => pj.openPair(sealed, other.privateKey, pub, id));
  // The token's own key (what the old format sealed with) opens nothing either.
  const k = await claim.deriveKeys(claim.parseToken(token).key, id);
  await assert.rejects(() => claim.open(sealed, k, id));
  // The right key does.
  assert.equal(pj.openPair(sealed, privateKey, pub, id).join.code, CODE);
});

test('another token cannot open the invite', async () => {
  const a = await pj.makePair();
  const b = await pj.makePair();
  const relay = fakeRelay();
  const env = { TASKDESK_SETUP_RELAY: 'https://relay.example.com/x' };
  await sendToClaim(a.token, a.pub, CODE, Date.now() + 60_000, 'https://net.example.com', { fetch: relay.f, env });
  // The other token reads another id: nothing there.
  const errs: string[] = [];
  const w = pj.createPairWatch({ ...b, relay: env.TASKDESK_SETUP_RELAY, intervalMs: 5, deps: { fetch: relay.f }, onInvite: () => assert.fail('opened'), onError: (e: string) => errs.push(e) }).start();
  await until('two GET polls', () => relay.calls.filter((c) => c.method === 'GET').length >= 2, 1000, { poll: 5 });
  w.stop();
  assert.ok(errs.every((e) => e === ''));
});

test('readPair refuses a setup report, another id, a plain-http server and a run-out invite', () => {
  assert.throws(() => pj.readPair({ v: 1, id: 'a', steps: [], join: { code: CODE } }, 'a'));
  assert.throws(() => pj.readPair({ v: 1, kind: 'pair', id: 'b', join: { code: CODE } }, 'a'));
  assert.throws(() => pj.readPair({ v: 1, kind: 'pair', id: 'a', join: { code: 'taskdesk://join?control=http%3A%2F%2Fnet.example.com' } }, 'a'));
  assert.throws(() => pj.readPair({ v: 1, kind: 'pair', id: 'a', join: { code: CODE, until: 5 } }, 'a', 10));
  assert.equal(pj.readPair({ v: 1, kind: 'pair', id: 'a', join: { code: CODE, until: 50 } }, 'a', 10).host, 'net.example.com');
});

test('the QR link carries the token, the public key and a clean name', async () => {
  const { token, pub } = await pj.makePair();
  const link = pj.qrLink(token, pub, 'Alice\u0007s \u202ePC\n');
  const u = new URL(link);
  assert.equal(`${u.protocol}//${u.host}`, 'taskdesk://add-computer');
  assert.equal(u.searchParams.get('c'), token);
  assert.equal(u.searchParams.get('k'), pub);
  assert.ok(parsePub(pub));
  assert.equal(parsePub(pub.slice(0, 42)), null);
  assert.equal(u.searchParams.get('name'), 'Alices PC');
});

test('relay errors and a relay turned off are plain sentences', async () => {
  const token = await claim.makeToken();
  assert.equal(relayOf({ TASKDESK_SETUP_RELAY: 'off' }), null);
  assert.equal(relayOf({ TASKDESK_SETUP_RELAY: 'http://relay.example.com' }), null);
  assert.equal(relayOf({ TASKDESK_SETUP_RELAY: 'http://127.0.0.1:8787/v1/' }), 'http://127.0.0.1:8787/v1');
  const { pub } = await pj.makePair();
  const off = await sendToClaim(token, pub, CODE, 1, 'x', { env: { TASKDESK_SETUP_RELAY: 'off' } });
  assert.equal(off.ok, false);
  const gone = await sendToClaim(token, pub, CODE, 1, 'x', { env: {}, fetch: (async () => new Response('{}', { status: 410 })) as typeof fetch });
  assert.deepEqual(gone.ok ? null : gone.status, 410);
  const bad = await sendToClaim('nope', pub, CODE, 1, 'x', { env: {} });
  assert.deepEqual(bad.ok ? null : bad.status, 400);
  const noKey = await sendToClaim(token, '', CODE, 1, 'x', { env: {} });
  assert.deepEqual(noKey.ok ? null : noKey.status, 400);
});

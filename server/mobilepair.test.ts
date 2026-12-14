// Pairing the iPhone from the web UI (GET /api/mobile/pair, routes/mobile.ts): the link carries the requesting
// person's own token, never someone else's; no person (or an agent) gets nothing; the token is never logged; the
// phone listener offers it only as GET, with the token of the phone's own person.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pair-'));
process.env.TASKDESK_DATA = data;
delete process.env.TASKDESK_MOBILE;
const { pairLink, pairReply, mobileToken, mobileTokenFor, mobileHandler, MOBILE_PORT } = await import('./mobile.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { reloadPeople } = await import('./people.ts');
const { Router } = await import('./routes/router.ts');
const pairRoute = await import('./routes/mobile.ts');
after(() => fs.rmSync(data, { recursive: true, force: true }));

const HOST = '100.64.0.103';
const person = (id: string) => ({
  id, name: id.toUpperCase(), logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false,
  git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no',
});
function setPeople(on: boolean) {
  const file = path.join(data, 'people.json');
  if (on) fs.writeFileSync(file, JSON.stringify({ people: [person('ann'), person('bob')] }));
  else fs.rmSync(file, { force: true });
  reloadPeople();
}
const ctxOf = (id: string) => ({ person: id, actor: { kind: 'person' as const, person: id } });

/** Runs fn and returns everything it wrote to the console. */
async function captured(fn: () => unknown): Promise<string> {
  let out = '';
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(orig) as (keyof typeof orig)[]) console[k] = (...a: unknown[]) => void (out += a.map(String).join(' ') + '\n');
  try {
    await fn();
  } finally {
    Object.assign(console, orig);
  }
  return out;
}

/** The route through the router, as the web UI's API calls it. */
async function viaRoute(ctx: Parameters<typeof pairLink>[0], method = 'GET', p = '/api/mobile/pair') {
  const router = new Router();
  pairRoute.register(router);
  const s = http.createServer((req, res) => void router.handle(ctx, req, res, new URL(req.url ?? '/', 'http://localhost')));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${(s.address() as net.AddressInfo).port}${p}`, { method });
    return { status: r.status, cache: r.headers.get('cache-control'), body: (await r.json()) as Record<string, unknown> };
  } finally {
    s.close();
  }
}

describe('pairing link', () => {
  test('single-user: the shared token with the Tailscale address and the mobile port', () => {
    setPeople(false);
    const r = pairLink(LOCAL_CTX, HOST);
    assert.deepEqual(r, { ok: true, url: `taskdesk://pair?host=${HOST}&port=${MOBILE_PORT}&token=${mobileToken()}`, host: HOST, port: MOBILE_PORT });
  });

  test('multiplayer: each person gets only their own token', () => {
    setPeople(true);
    try {
      const a = pairLink(ctxOf('ann'), HOST);
      const b = pairLink(ctxOf('bob'), HOST);
      assert.ok(a.ok && b.ok);
      assert.equal(new URL(a.url).searchParams.get('token'), mobileTokenFor('ann'));
      assert.equal(new URL(b.url).searchParams.get('token'), mobileTokenFor('bob'));
      assert.notEqual(mobileTokenFor('ann'), mobileTokenFor('bob'));
      assert.ok(!a.url.includes(mobileTokenFor('bob')) && !a.url.includes(mobileToken()));
    } finally {
      setPeople(false);
    }
  });

  test('multiplayer: no person, an agent, an unknown person or a mismatched actor are refused', () => {
    setPeople(true);
    try {
      for (const ctx of [
        LOCAL_CTX,
        { person: null, actor: { kind: 'system' as const } },
        { person: 'ann', actor: { kind: 'agent' as const, taskId: 't1', person: 'ann' } },
        ctxOf('eve'),
        { person: 'ann', actor: { kind: 'person' as const, person: 'bob' } },
      ]) {
        const r = pairLink(ctx, HOST);
        assert.equal(r.ok, false, JSON.stringify(ctx));
        assert.equal(!r.ok && r.status, 403);
      }
      assert.ok(!fs.existsSync(path.join(data, 'mobile-tokens', 'eve')));
    } finally {
      setPeople(false);
    }
  });

  test('no Tailscale address, or the listener is off: an error, no link', () => {
    setPeople(false);
    assert.deepEqual(pairLink(LOCAL_CTX, null), { ok: false, status: 503, error: 'Tailscale is not running on this machine, so the phone cannot reach it.' });
    assert.equal(pairLink(LOCAL_CTX, '192.168.1.5').ok, false);
    process.env.TASKDESK_MOBILE = '0';
    try {
      const r = pairLink(LOCAL_CTX, HOST);
      assert.equal(!r.ok && r.status, 409);
    } finally {
      delete process.env.TASKDESK_MOBILE;
    }
  });

  test('the route: the person\'s link, not cached; refused without a person; the token never logged', async () => {
    process.env.TASKDESK_MOBILE_HOST = HOST;
    setPeople(true);
    try {
      let ann: Awaited<ReturnType<typeof viaRoute>> | undefined;
      let nobody: Awaited<ReturnType<typeof viaRoute>> | undefined;
      const log = await captured(async () => {
        ann = await viaRoute(ctxOf('ann'));
        nobody = await viaRoute(LOCAL_CTX);
        await viaRoute(ctxOf('bob'));
      });
      assert.equal(ann?.status, 200);
      assert.equal(ann?.cache, 'no-store');
      assert.deepEqual(ann?.body, { url: `taskdesk://pair?host=${HOST}&port=${MOBILE_PORT}&token=${mobileTokenFor('ann')}`, host: HOST, port: MOBILE_PORT, mesh: false });
      assert.equal(nobody?.status, 403);
      assert.deepEqual(nobody?.body, { error: 'Forbidden' });
      for (const t of [mobileTokenFor('ann'), mobileTokenFor('bob'), mobileToken()]) assert.ok(!log.includes(t), 'a token in the log');
      // Only GET on exactly /api/mobile/pair.
      assert.equal((await viaRoute(ctxOf('ann'), 'POST')).status, 404);
      assert.equal((await viaRoute(ctxOf('ann'), 'GET', '/api/mobile/pair/x')).status, 404);
    } finally {
      delete process.env.TASKDESK_MOBILE_HOST;
      setPeople(false);
    }
  });

  test('pairReply: the Taskdesk network pairs without Tailscale; refusals stay refusals', () => {
    const link = { ok: true as const, url: 'taskdesk://pair?host=100.64.0.1&port=5272&token=t', host: '100.64.0.1', port: 5272 };
    const noTs = { ok: false as const, status: 503, error: 'Tailscale is not running on this machine, so the phone cannot reach it.' };
    const forbidden = { ok: false as const, status: 403, error: 'Forbidden' };
    const off = { ok: false as const, status: 409, error: 'off' };
    assert.deepEqual(pairReply(link, false), { status: 200, body: { url: link.url, host: link.host, port: 5272, mesh: false } });
    // Both networks: the link stays, and the web offers the phone invite link first.
    assert.deepEqual(pairReply(link, true), { status: 200, body: { url: link.url, host: link.host, port: 5272, mesh: true } });
    // Taskdesk network only: no 503, no link and no token.
    assert.deepEqual(pairReply(noTs, true), { status: 200, body: { mesh: true } });
    assert.deepEqual(pairReply(noTs, false), { status: 503, body: { error: noTs.error } });
    assert.deepEqual(pairReply(forbidden, true), { status: 403, body: { error: 'Forbidden' } });
    assert.deepEqual(pairReply(off, true), { status: 409, body: { error: 'off' } });
  });

  test('the route on a Taskdesk network server without Tailscale: mesh, no token', async () => {
    process.env.TASKDESK_MOBILE_HOST = 'not-tailscale';
    process.env.TASKDESK_MESH_CONTROL = 'https://mesh.example.com';
    process.env.TASKDESK_MESH_NAME = 'taskdesk.mesh.internal';
    setPeople(true);
    try {
      const ann = await viaRoute(ctxOf('ann'));
      assert.equal(ann.status, 200);
      assert.deepEqual(ann.body, { mesh: true });
      assert.equal((await viaRoute(LOCAL_CTX)).status, 403);
    } finally {
      delete process.env.TASKDESK_MOBILE_HOST;
      delete process.env.TASKDESK_MESH_CONTROL;
      delete process.env.TASKDESK_MESH_NAME;
      setPeople(false);
    }
  });

  test('the phone listener: GET only, with the token of the person whose phone asks', async () => {
    process.env.TASKDESK_MOBILE_HOST = HOST;
    setPeople(true);
    const router = new Router();
    pairRoute.register(router);
    let called = 0;
    const s = http.createServer(
      mobileHandler(
        (ctx, req, res, url) => {
          called++;
          void Promise.resolve(router.handle(ctx, req, res, url)).then(() => {
            if (!res.headersSent) res.writeHead(404).end('{}');
          });
        },
        (_req, res) => res.end(),
        async () => undefined,
      ),
    );
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(s.address() as net.AddressInfo).port}`;
    try {
      let bob: Response | undefined;
      let body: Record<string, unknown> = {};
      const log = await captured(async () => {
        bob = await fetch(`${base}/api/mobile/pair`, { headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } });
        body = (await bob.json()) as Record<string, unknown>;
      });
      assert.equal(bob?.status, 200);
      assert.equal(bob?.headers.get('cache-control'), 'no-store');
      assert.equal(body.url, `taskdesk://pair?host=${HOST}&port=${MOBILE_PORT}&token=${mobileTokenFor('bob')}`);
      // Nobody else's token, nor the single-user one.
      assert.ok(!String(body.url).includes(mobileTokenFor('ann')) && !String(body.url).includes(mobileToken()));
      for (const t of [mobileTokenFor('ann'), mobileTokenFor('bob'), mobileToken()]) assert.ok(!log.includes(t), 'a token in the log');
      // No bearer token, a wrong one, another method or the token route: refused before the API.
      const before = called;
      assert.equal((await fetch(`${base}/api/mobile/pair`)).status, 401);
      assert.equal((await fetch(`${base}/api/mobile/pair`, { headers: { authorization: 'Bearer nope' } })).status, 401);
      assert.equal((await fetch(`${base}/api/mobile/pair`, { method: 'POST', headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } })).status, 404);
      assert.equal((await fetch(`${base}/api/mobile/token`, { method: 'POST', headers: { authorization: `Bearer ${mobileTokenFor('bob')}` } })).status, 404);
      assert.equal(called, before);
    } finally {
      s.close();
      delete process.env.TASKDESK_MOBILE_HOST;
      setPeople(false);
    }
  });

  test('an agent never gets a link, also in single-user mode', () => {
    setPeople(false);
    const r = pairLink({ person: null, actor: { kind: 'system' }, via: 't1' }, HOST);
    assert.deepEqual(r, { ok: false, status: 403, error: 'Forbidden' });
  });
});

// TAS-291: a phone that joined the Taskdesk network with a computer's join code (a new server's setup code) asks for its
// own phone-listener token on the web port, POST /api/mobile/token.
describe('POST /api/mobile/token (a phone that joined with a computer code)', async () => {
  const { phoneTokenReply } = await import('./mobile.ts');
  test('single-user: the shared token and the phone listener on the network; an agent or a task call gets nothing', () => {
    setPeople(false);
    const r = phoneTokenReply(LOCAL_CTX, 'taskdesk:5272');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { token: mobileToken(), target: 'taskdesk:5272' });
    assert.equal(phoneTokenReply({ person: null, actor: { kind: 'agent', taskId: 't1' } } as never, 'taskdesk:5272').status, 403);
    assert.equal(phoneTokenReply({ ...LOCAL_CTX, via: 't1' }, 'taskdesk:5272').status, 403);
  });
  test('multiplayer: only the person, only their own token', () => {
    setPeople(true);
    try {
      const r = phoneTokenReply(ctxOf('ann'), 'taskdesk:5272');
      assert.equal(r.status, 200);
      assert.equal(r.body.token, mobileTokenFor('ann'));
      assert.notEqual(r.body.token, mobileTokenFor('bob'));
      assert.equal(phoneTokenReply({ person: null, actor: { kind: 'system' } }, 'taskdesk:5272').status, 403);
      assert.equal(phoneTokenReply({ person: 'ann', actor: { kind: 'agent', taskId: 't1' } } as never, 'taskdesk:5272').status, 403);
    } finally {
      setPeople(false);
    }
  });
  test('no Taskdesk network here: refused with the QR code way', () => {
    const r = phoneTokenReply(LOCAL_CTX, null);
    assert.equal(r.status, 409);
    assert.match(String(r.body.error), /⇧I/);
  });
  test('the route: POST only, no-store, never on the phone listener', async () => {
    setPeople(false);
    const r = await viaRoute(LOCAL_CTX, 'POST', '/api/mobile/token');
    assert.equal(r.status, 409); // this test has no Taskdesk network
    assert.equal(r.cache, 'no-store');
    const { allowed } = await import('./mobile.ts');
    assert.equal(allowed('POST', ['api', 'mobile', 'token']), false);
  });
});

describe('the phone listener allows the setup (TAS-291)', async () => {
  const { allowed } = await import('./mobile.ts');
  test('tour, checklist and the GitHub device sign-in; not the terminal or the install', () => {
    for (const [m, p] of [['GET', 'onboarding'], ['POST', 'onboarding'], ['GET', 'setup-items'], ['POST', 'setup-items/agent'], ['POST', 'setup-items/github'], ['POST', 'github/login'], ['GET', 'github/login/ab12cd34'], ['GET', 'github/app']] as const) {
      assert.equal(allowed(m, ['api', ...p.split('/')]), true, `${m} ${p}`);
    }
    for (const [m, p] of [['POST', 'github/app'], ['POST', 'github/logout'], ['POST', 'install'], ['GET', 'install'], ['POST', 'terminals'], ['DELETE', 'setup-items'], ['POST', 'setup/create-server']] as const) {
      assert.equal(allowed(m, ['api', ...p.split('/')]), false, `${m} ${p}`);
    }
  });
});

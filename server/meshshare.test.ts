import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

// A data folder of its own, set before the imports read it: the default one (~/.taskdesk) holds the person's real
// share links, and every test here starts by deleting all shares.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-meshshare-'));
process.env.TASKDESK_DATA = dataDir;
const {
  canAccessShare,
  canManageShare,
  checkPortOwnership,
  createShare,
  deleteShare,
  forwardHeaders,
  getShare,
  listShares,
  parseProcNetListeners,
  parseShareDeepLink,
  parseShareHost,
  parseSharePath,
  proxyShare,
  resetShareCache,
  servePhoneShare,
  shareTailnetRedirect,
  shareDeepLink,
  shareOriginUrl,
  sharePath,
  validSharePort,
} = await import('./meshshare.ts');
const { originAllowed } = await import('./routes/router.ts');

beforeEach(() => {
  resetShareCache();
  for (const s of listShares(null, false)) deleteShare(s.id, null, false, true);
});

after(() => {
  for (const s of listShares(null, false)) deleteShare(s.id, null, false, true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('the shares live in the test data folder, never in the default ~/.taskdesk', () => {
  createShare({ port: 5173, label: 'Vite', owner: 'alice' });
  assert.ok(fs.existsSync(path.join(dataDir, 'mesh-shares.json')));
});

test('port validation rejects privileged and blocked Taskdesk ports', () => {
  assert.equal(validSharePort(5173, [5270, 5272]), true);
  assert.equal(validSharePort(80, [5270]), false);
  assert.equal(validSharePort(5270, [5270, 5272]), false);
  assert.equal(validSharePort(70000), false);
  assert.equal(validSharePort('abc'), false);
});

test('share path, per-share host, origin URL and deep link parsing', () => {
  const id = '0123456789abcdef';
  assert.deepEqual(parseSharePath(`/s/${id}`), { id, rest: '/' });
  assert.deepEqual(parseSharePath(`/s/${id}/app/view`), { id, rest: '/app/view' });
  assert.equal(parseSharePath('/s/bad!id/'), null);
  assert.equal(parseSharePath('/api/mesh'), null);

  assert.equal(parseShareHost(`${id}.share.localhost:5270`, null), id);
  assert.equal(parseShareHost(`${id}.share.taskdesk.mesh.internal`, 'taskdesk.mesh.internal'), id);
  assert.equal(parseShareHost(`${id}.share.taskdesk.mesh.internal`, null), null);
  assert.equal(parseShareHost('taskdesk.localhost:5270', null), null);
  assert.equal(parseShareHost('127.0.0.1:5270', null), null);
  assert.equal(parseShareHost('bad!id.share.localhost:5270', null), null);

  assert.equal(shareOriginUrl(id, '127.0.0.1:5270', null), `http://${id}.share.localhost:5270`);
  assert.equal(shareOriginUrl(id, 'localhost:23456', null), `http://${id}.share.localhost:23456`);
  assert.equal(shareOriginUrl(id, 'taskdesk.mesh.internal', 'taskdesk.mesh.internal'), `http://${id}.share.taskdesk.mesh.internal`);
  assert.equal(shareOriginUrl(id, 'box.tailxxxx.ts.net', null), null);

  assert.equal(parseShareDeepLink(shareDeepLink(id)), id);
  assert.equal(parseShareDeepLink('taskdesk://join?control=https://example.com'), null);
  assert.equal(sharePath(id), `/s/${id}/`);

  // Share origins are never allowed as Taskdesk's own Origin for /ws or /api.
  assert.equal(originAllowed(`http://${id}.share.localhost:5270`, [], null), false);
  assert.equal(originAllowed(`http://${id}.share.taskdesk.mesh.internal`, ['taskdesk.mesh.internal'], 'taskdesk.mesh.internal'), false);
});

test('scoping: owner only vs named people in multiplayer, and delete permissions', () => {
  const own = createShare({ port: 5173, label: 'Vite', owner: 'alice' });
  assert.equal(canAccessShare(own, 'alice', true), true);
  assert.equal(canAccessShare(own, 'bob', true), false);
  assert.equal(canAccessShare(own, null, true), false);
  assert.equal(canAccessShare(own, null, false), true);

  const shared = createShare({ port: 5173, label: 'Vite shared', owner: 'alice', people: ['bob', 'alice'] });
  assert.equal(shared.id, own.id, 'reuses share on same owner+port');
  assert.deepEqual(shared.people, ['bob']);
  assert.equal(canAccessShare(shared, 'bob', true), true);
  assert.equal(canAccessShare(shared, 'carol', true), false);
  assert.deepEqual(listShares('bob', true).map((s) => s.id), [shared.id]);
  assert.deepEqual(listShares('carol', true), []);

  assert.equal(canManageShare(shared, 'bob', true, false), false);
  assert.equal(deleteShare(shared.id, 'bob', true, false), 'forbidden');
  assert.equal(deleteShare(shared.id, 'alice', true, false), 'deleted');
  assert.equal(getShare(shared.id), undefined);
});

test('multiplayer port ownership parses /proc/net/tcp and blocks ports owned by another uid', () => {
  // 5173 = 0x1435, 5270 = 0x1496
  const sampleV4 = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1004        0 12345',
    '   1: 00000000:1496 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12346',
    '   2: 0100007F:1435 0100007F:9999 01 00000000:00000000 00:00000000 00000000  1005        0 12347',
  ].join('\n');
  assert.deepEqual(parseProcNetListeners(sampleV4, 5173, false), [1004]);
  assert.deepEqual(parseProcNetListeners(sampleV4, 5270, false), [0]);
  assert.deepEqual(parseProcNetListeners(sampleV4, 9999, false), []);

  assert.equal(checkPortOwnership(5173, 'alice', true, { ownerUid: 1004, uids: [1004] }), 'ok');
  assert.equal(checkPortOwnership(5173, 'bob', true, { ownerUid: 1005, uids: [1004] }), 'forbidden');
  assert.equal(checkPortOwnership(5173, 'alice', true, { ownerUid: 1004, uids: [] }), 'ok');
  assert.equal(checkPortOwnership(5173, 'alice', true, { ownerUid: 1004, uids: [], requireListening: true }), 'not_listening');
  assert.equal(checkPortOwnership(5173, '', true, { ownerUid: 1004, uids: [1004] }), 'forbidden');
  assert.equal(checkPortOwnership(5173, 'alice', false, { ownerUid: null, uids: [0] }), 'ok');
});

test('forwardHeaders strips Taskdesk credentials, forwarded headers, and hop-by-hop headers', () => {
  const h = forwardHeaders(
    {
      authorization: 'Bearer secret',
      cookie: 'session=abc',
      'x-taskdesk': '1',
      'x-taskdesk-net': 'proxy-secret',
      'x-taskdesk-mcp': 'mcp-secret',
      'tailscale-user-login': 'alice@taskdesk.invalid',
      'tailscale-caps': 'all',
      'x-forwarded-host': 'taskdesk.mesh.internal',
      accept: 'text/html',
      connection: 'keep-alive, x-custom-hop',
      'x-custom-hop': 'drop-me',
    },
    5173,
  );
  assert.equal(h.authorization, undefined);
  assert.equal(h.cookie, undefined);
  assert.equal(h['x-taskdesk'], undefined);
  assert.equal(h['x-taskdesk-net'], undefined);
  assert.equal(h['x-taskdesk-mcp'], undefined);
  assert.equal(h['tailscale-user-login'], undefined);
  assert.equal(h['tailscale-caps'], undefined);
  assert.equal(h['x-forwarded-host'], undefined);
  assert.equal(h.connection, undefined);
  assert.equal(h['x-custom-hop'], undefined);
  assert.equal(h.accept, 'text/html');
  assert.equal(h.host, '127.0.0.1:5173');
});

test('proxyShare forwards on isolated origin without prefix and sandboxes same-origin fallback', async () => {
  const seen: { path?: string; auth?: string } = {};
  const upstream = http.createServer((req, res) => {
    seen.path = req.url;
    seen.auth = req.headers.authorization;
    if (req.url === '/redir') {
      res.writeHead(302, { location: '/next' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`hello ${req.url}`);
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as { port: number }).port;

  const share = createShare({ port: upPort, label: 'Demo', owner: 'alice' });

  const front = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const hostId = parseShareHost(req.headers.host || '', null);
    if (hostId === share.id) {
      proxyShare(req, res, share, u.pathname, u.search, { prefix: false });
      return;
    }
    const parsed = parseSharePath(u.pathname);
    if (!parsed) return res.writeHead(404).end();
    proxyShare(req, res, share, parsed.rest, u.search, { prefix: true, sandbox: true });
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const frontPort = (front.address() as { port: number }).port;

  const reqWithHost = (reqPath: string, headers: Record<string, string>) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const r = http.request({ hostname: '127.0.0.1', port: frontPort, path: reqPath, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      r.on('error', reject);
      r.end();
    });

  try {
    // Per-share origin: serves at root `/`, preserves `/next` redirects, no sandbox header needed.
    const rIso = await reqWithHost('/api/tasks?x=1', {
      host: `${share.id}.share.localhost:${frontPort}`,
      authorization: 'Bearer should-not-leak',
    });
    assert.equal(rIso.status, 200);
    assert.equal(rIso.body, 'hello /api/tasks?x=1');
    assert.equal(seen.auth, undefined, 'Taskdesk authorization header must not leak upstream');
    assert.equal(rIso.headers['content-security-policy'], undefined);

    const rIsoRedir = await reqWithHost('/redir', { host: `${share.id}.share.localhost:${frontPort}` });
    assert.equal(rIsoRedir.status, 302);
    assert.equal(rIsoRedir.headers.location, '/next');

    // Same-origin fallback `/s/<id>/`: rewrites redirects and applies strict CSP sandbox without allow-same-origin.
    const rFb = await fetch(`http://127.0.0.1:${frontPort}/s/${share.id}/hello?x=1`, {
      headers: { authorization: 'Bearer should-not-leak' },
    });
    assert.equal(rFb.status, 200);
    assert.equal(await rFb.text(), 'hello /hello?x=1');
    assert.equal(rFb.headers.get('content-security-policy'), 'sandbox allow-forms allow-scripts');

    const rFbRedir = await fetch(`http://127.0.0.1:${frontPort}/s/${share.id}/redir`, { redirect: 'manual' });
    assert.equal(rFbRedir.status, 302);
    assert.equal(rFbRedir.headers.get('location'), `/s/${share.id}/next`);
  } finally {
    front.close();
    upstream.close();
  }
});

test('deep link: taskdesk://netshare/<id>, the older taskdesk://share/<id> still reads, the share extension\'s does not', () => {
  const id = '0123456789abcdef';
  assert.equal(shareDeepLink(id), `taskdesk://netshare/${id}`);
  assert.equal(parseShareDeepLink(`taskdesk://share/${id}`), id);
  assert.equal(parseShareDeepLink('taskdesk://share?id=7D9F3A2E-1C4B-4E8A-9F00-123456789ABC'), null);
});

test('tailnet address: kept only when it is a tailnet https address; /s/ on a ts.net host goes there', () => {
  const good = createShare({ port: 5173, owner: 'td-alice', tailnet: 'https://box.tailxxxx.ts.net:5173/' });
  assert.equal(good.tailnet, 'https://box.tailxxxx.ts.net:5173');
  assert.equal(shareTailnetRedirect(good, 'box.tailxxxx.ts.net', '/a', '?b=1'), 'https://box.tailxxxx.ts.net:5173/a?b=1');
  assert.equal(shareTailnetRedirect(good, 'taskdesk.mesh.internal', '/'), null);
  const bad = createShare({ port: 5174, owner: 'td-alice', tailnet: 'https://example.com/' });
  assert.equal(bad.tailnet, undefined);
  assert.equal(shareTailnetRedirect(bad, 'box.tailxxxx.ts.net', '/'), null);
});

test('servePhoneShare: the page at its root for the people who may open it, 404 and 403 otherwise', async () => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/go') return void res.writeHead(302, { location: '/login' }).end();
    res.writeHead(200, { 'content-type': 'text/plain' }).end(`page ${req.url} auth=${req.headers.authorization ?? 'none'}`);
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const port = (upstream.address() as { port: number }).port;
  const share = createShare({ port, owner: 'td-alice', people: [] });
  const front = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    servePhoneShare(req, res, url, String(req.headers['x-person'] ?? ''), req.headers['x-multi'] === '1');
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const fport = (front.address() as { port: number }).port;
  const get = (p: string, person: string, multi = false) =>
    new Promise<{ status: number; body: string; location?: string }>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: fport, path: p, headers: { 'x-person': person, 'x-multi': multi ? '1' : '0', authorization: 'Bearer secret' } }, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body, location: res.headers.location }));
        })
        .on('error', reject);
    });
  try {
    const ok = await get(`/s/${share.id}/x?y=1`, 'td-alice');
    assert.equal(ok.status, 200);
    assert.equal(ok.body, 'page /x?y=1 auth=none', 'the bearer token never reaches the page');
    const redir = await get(`/s/${share.id}/go`, 'td-alice');
    assert.equal(redir.location, '/login', 'redirects stay at the root of the app\'s own origin');
    // A shared server: only the owner and the people named on the share.
    assert.equal((await get(`/s/${share.id}/`, 'td-bob', true)).status, 403);
    assert.equal((await get('/s/aaaaaaaaaaaaaaaa/', 'td-alice')).status, 404);
  } finally {
    front.close();
    upstream.close();
  }
});

test('proxyShare destroys client response on mid-stream upstream reset instead of crashing or truncating cleanly', async () => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/chunked-reset') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('partial-chunk', () => req.socket.destroy());
      return;
    }
    if (req.url === '/length-reset') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '1024' });
      res.write('partial-body', () => req.socket.destroy());
      return;
    }
    if (req.url === '/empty') {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as { port: number }).port;
  const share = createShare({ port: upPort, label: 'Stream', owner: 'alice' });

  const front = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    proxyShare(req, res, share, u.pathname, u.search, { prefix: false });
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const frontPort = (front.address() as { port: number }).port;

  const requestStream = (reqPath: string) =>
    new Promise<{ status: number; body: string; ended: boolean; complete: boolean; errored: boolean }>((resolve) => {
      let status = 0;
      let body = '';
      let ended = false;
      let complete = false;
      let errored = false;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve({ status, body, ended, complete, errored });
      };
      const req = http.get({ hostname: '127.0.0.1', port: frontPort, path: reqPath }, (res) => {
        status = res.statusCode ?? 0;
        res.on('data', (c) => {
          body += c.toString('utf8');
        });
        res.on('end', () => {
          ended = true;
          complete = res.complete;
        });
        res.on('error', () => {
          errored = true;
        });
        res.on('close', () => {
          complete = res.complete;
          done();
        });
      });
      req.on('error', () => {
        errored = true;
        done();
      });
    });

  try {
    const chunked = await requestStream('/chunked-reset');
    assert.equal(chunked.status, 200);
    assert.equal(chunked.ended, false, 'truncated chunked response must not end cleanly');
    assert.equal(chunked.complete, false, 'truncated chunked response must be marked incomplete');
    assert.equal(chunked.errored, true, 'client must observe stream error on mid-stream reset');

    const lengthMismatch = await requestStream('/length-reset');
    assert.equal(lengthMismatch.status, 200);
    assert.equal(lengthMismatch.ended, false, 'truncated content-length response must not end cleanly');
    assert.equal(lengthMismatch.complete, false, 'truncated content-length response must be marked incomplete');
    assert.equal(lengthMismatch.errored, true, 'client must observe stream error on content-length truncation');

    // Empty 204 and normal 200 responses still complete cleanly after upstream errors.
    const empty = await requestStream('/empty');
    assert.equal(empty.status, 204);
    assert.equal(empty.ended, true);
    assert.equal(empty.complete, true);
    assert.equal(empty.errored, false);

    const ok = await requestStream('/ok');
    assert.equal(ok.status, 200);
    assert.equal(ok.body, 'ok');
    assert.equal(ok.ended, true);
    assert.equal(ok.complete, true);
    assert.equal(ok.errored, false);
  } finally {
    front.close();
    upstream.close();
  }
});

test('proxyShare returns 502 when upstream is unreachable before headers are sent', async () => {
  const closed = http.createServer();
  await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
  const deadPort = (closed.address() as { port: number }).port;
  await new Promise<void>((r) => closed.close(() => r()));

  const share = createShare({ port: deadPort, label: 'Dead', owner: 'alice' });
  const front = http.createServer((req, res) => {
    proxyShare(req, res, share, '/', '', { prefix: false });
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const frontPort = (front.address() as { port: number }).port;

  try {
    const res = await fetch(`http://127.0.0.1:${frontPort}/`);
    assert.equal(res.status, 502);
    assert.match(await res.text(), new RegExp(`Nothing is listening on port ${deadPort}`));
  } finally {
    front.close();
  }
});

// A request body that is not a JSON object, or a broken %-escape in the path, is the caller's mistake: answered with
// 400, never 500. A body over the route's limit gets a 413 the client sees, never a dropped connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Ctx } from './ctx.ts';
import { Router, failed, json, readBody, readOptionalBody } from './routes/router.ts';

const read = (raw: string) => readBody(Readable.from([raw]) as unknown as http.IncomingMessage);
/** The status a route's error is answered with. */
function status(err: unknown): number {
  let code = 0;
  failed({ writeHead: (c: number) => void (code = c), end: () => {} } as unknown as http.ServerResponse, err);
  return code;
}

test('a body that is not a JSON object is a 400', async () => {
  for (const raw of ['{bad', 'null', '1', '"text"']) {
    const err = await read(raw).then(
      () => assert.fail(`accepted ${raw}`),
      (e: unknown) => e,
    );
    assert.equal(status(err), 400, raw);
  }
  assert.equal(status(new Error('boom')), 500);
});

test('objects, batches (the MCP endpoint) and an empty body are read', async () => {
  assert.deepEqual(await read('{"a":1}'), { a: 1 });
  assert.deepEqual(await read('[{"id":1}]'), [{ id: 1 }]);
  assert.deepEqual(await read(''), {});
});

test('a broken %-escape in a path part is a 400 in every route', () => {
  let err: unknown;
  try {
    decodeURIComponent('%E0%A4%A');
  } catch (e) {
    err = e;
  }
  assert.equal(status(err), 400);
});

test('a JSON body over its limit gets its 413 while it is still being sent, also from a route that answers errors itself', async () => {
  const router = new Router();
  router.add(async (_ctx, req, res, url) => {
    if (url.pathname !== '/api/own') return false;
    try {
      await readBody(req, 4096);
      return json(res, 200, {});
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
  });
  router.add(async (_ctx, req, res) => (await readBody(req, 4096), json(res, 200, {})));
  const ctx = { person: null, actor: { kind: 'person' } } as unknown as Ctx;
  const seen: http.IncomingMessage[] = [];
  // As index.ts: a route's error goes to `failed`.
  const server = http.createServer((req, res) => void router.handle(ctx, (seen[seen.length] = req), res, new URL(req.url ?? '/', 'http://127.0.0.1')).catch((err) => failed(res, err)));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  for (const path of ['/api/x', '/api/own']) {
    const req = http.request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path, method: 'POST', headers: { 'content-type': 'application/json' } }).on('error', () => {});
    req.write(`{"text":"${'a'.repeat(1024 * 1024)}`);
    const [res] = (await once(req, 'response')) as [http.IncomingMessage];
    assert.equal(res.statusCode, 413, path);
    req.end('"}');
    assert.deepEqual(JSON.parse(Buffer.concat(await res.toArray()).toString()), { error: 'The request is too large.' });
  }
  await new Promise((r) => server.close(r));
  assert.ok(seen.every((r) => r.complete), 'the rest of each body was taken, so the connection was not reset');
});

test('an optional body that is not JSON reads as none; over its limit it is still refused', async () => {
  assert.deepEqual(await readOptionalBody(Readable.from(['not json']) as unknown as http.IncomingMessage), {});
  await assert.rejects(() => readOptionalBody(Readable.from(['{"a":"' + 'a'.repeat(200) + '"}']) as unknown as http.IncomingMessage, 100), /too large/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from './api.ts';

test('api coalesces concurrent identical GET requests and keeps sequential GETs fresh', async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  let release!: () => void;
  let gate = new Promise<void>((r) => {
    release = r;
  });

  globalThis.fetch = (async () => {
    const n = ++calls;
    await gate;
    return new Response(JSON.stringify({ name: `run-${n}` }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  try {
    const p1 = api.settings();
    const p2 = api.settings();
    const p3 = api.settings();
    release();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(calls, 1, 'three concurrent GET /api/settings share one HTTP request');
    assert.equal(r1.name, 'run-1');
    assert.equal(r2.name, 'run-1');
    assert.equal(r3.name, 'run-1');

    // A sequential GET after the first settles must issue a fresh request.
    gate = Promise.resolve();
    const r4 = await api.settings();
    assert.equal(calls, 2, 'subsequent GET fetches fresh data');
    assert.equal(r4.name, 'run-2');
  } finally {
    globalThis.fetch = realFetch;
  }
});

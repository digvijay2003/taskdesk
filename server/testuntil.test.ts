import assert from 'node:assert/strict';
import { test } from 'node:test';
import { until } from './testuntil.ts';

test('until resolves immediately when already truthy and returns the value', async () => {
  let detailCalls = 0;
  const result = await until('ready value', () => 'done', 1000, {
    detail: () => {
      detailCalls++;
      return 'should not run';
    },
  });
  assert.equal(result, 'done');
  assert.equal(detailCalls, 0);
});

test('until polls sync and async predicates until truthy', async () => {
  let n = 0;
  const syncVal = await until('three ticks', () => (++n >= 3 ? n : false), 2000, { poll: 5 });
  assert.equal(syncVal, 3);

  let m = 0;
  const asyncVal = await until('async condition', async () => (++m >= 2 ? { ok: true } : null), 2000, { poll: 5 });
  assert.deepEqual(asyncVal, { ok: true });
});

test('until throws a clear message naming what it waited for on timeout', async () => {
  await assert.rejects(
    () => until('the stop line', () => false, 40, { poll: 10 }),
    /timed out after 40 ms waiting for: the stop line/,
  );

  await assert.rejects(
    () => until('the stop line', () => false, 40, { poll: 10, detail: () => 'seen: []' }),
    /timed out after 40 ms waiting for: the stop line\nseen: \[\]/,
  );
});

test('until: a system clock set forward does not end the wait early', async (t) => {
  let calls = 0;
  const realNow = Date.now;
  t.mock.method(Date, 'now', () => realNow() + (calls ? 60_000 : 0));
  assert.equal(await until('the third look', () => ++calls === 3, 5_000, { poll: 1 }), true);
});

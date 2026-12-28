// The refresh service: one renewal per login at a time, a refused refresh token never sent again, back-off after a
// passing failure, the schedule, the sign-in log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRefreshService, FIRST_BACKOFF_MS, type Login, type RenewAdapter, RenewError } from './refresh.ts';

type Row = { kind: string; provider: string; account: string; reason?: string; detail?: Record<string, unknown> };

function setup(opts: { deadlineMs?: number } = {}) {
  let clock = 1_000_000;
  const rows: Row[] = [];
  const service = createRefreshService({ now: () => clock, deadlineMs: opts.deadlineMs ?? 60_000, log: (e) => (rows.push(e as Row), { ...e, at: clock }) as never });
  return { service, rows, tick: (ms: number) => (clock += ms), now: () => clock };
}

const login = (account = 'a'): Login => ({ provider: 'claude', account, person: null });

test('one renewal per login at a time: parallel callers share it; another login runs on its own', async () => {
  const { service, rows } = setup();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  service.register({ provider: 'claude', list: () => [], dueAt: async () => null, renew: async (l) => (calls++, await gate, `token-${l.account}`) } satisfies RenewAdapter<string>);
  const all = Promise.all([service.renew(login(), { force: true, reason: 'a' }), service.renew(login(), { force: false, reason: 'b' }), service.renew(login('b'), { force: true, reason: 'c' })]);
  release();
  assert.deepEqual(await all, ['token-a', 'token-a', 'token-b']);
  assert.equal(calls, 2);
  assert.deepEqual(rows.map((r) => `${r.account} ${r.kind}`), ['a renewed', 'b renewed']);
  assert.equal(rows[0].detail?.reason, 'a');
});

test('a refresh token refused for good is never sent again, until the login has a new one', async () => {
  const { service, rows } = setup();
  let fp = 'rt-1';
  let calls = 0;
  service.register({
    provider: 'claude',
    list: () => [],
    dueAt: async () => 0,
    fingerprint: () => fp,
    renew: async () => {
      calls++;
      if (fp === 'rt-1') throw new RenewError('Claude refused (400: invalid_grant).', { terminal: true, status: 400 });
      return 'ok';
    },
  });
  await assert.rejects(service.renew(login(), { force: true, reason: 'turn' }), /invalid_grant/);
  await assert.rejects(service.renew(login(), { force: true, reason: 'turn' }), /invalid_grant/);
  assert.equal(calls, 1, 'the refused token went out once');
  assert.ok(service.refusedNow(login()));
  assert.deepEqual(await service.round(), [], 'the schedule skips it too');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].detail?.terminal, true);
  assert.equal(rows[0].detail?.status, 400);
  fp = 'rt-2'; // the person signed in again
  assert.equal(service.refusedNow(login()), null);
  assert.equal(await service.renew(login(), { force: false, reason: 'turn' }), 'ok');
  assert.equal(calls, 2);
});

test('the schedule renews what is due, waits longer after each passing failure, and goes on past a broken adapter', async () => {
  const { service, rows, tick, now } = setup();
  let fail = true;
  const renewed: string[] = [];
  service.register({
    provider: 'codex',
    list: () => [{ provider: 'codex', account: 'due', person: 'p' }, { provider: 'codex', account: 'later', person: 'p' }, { provider: 'codex', account: 'none', person: 'p' }],
    dueAt: async (l) => (l.account === 'due' ? now() - 1 : l.account === 'later' ? now() + 3_600_000 : null),
    renew: async (l) => {
      if (fail) throw new Error('network down');
      renewed.push(l.account);
      return true;
    },
  });
  service.register({ provider: 'antigravity', list: () => { throw new Error('broken'); }, dueAt: async () => 0, renew: async () => true });
  assert.deepEqual(await service.round(), []);
  assert.equal(rows.at(-1)?.detail?.terminal, false);
  assert.deepEqual(await service.round(), [], 'waits after the failure');
  assert.equal(rows.length, 1, 'not tried again at once');
  tick(FIRST_BACKOFF_MS + 1);
  assert.deepEqual(await service.round(), []);
  assert.equal(rows.length, 2, 'tried after the first wait');
  tick(FIRST_BACKOFF_MS + 1);
  await service.round();
  assert.equal(rows.length, 2, 'the second wait is twice as long');
  fail = false;
  await service.renew({ provider: 'codex', account: 'due', person: 'p' }, { force: true, reason: 'codex asked' });
  assert.deepEqual(renewed, ['due'], 'a caller that needs it now does not wait for the back-off');
  tick(FIRST_BACKOFF_MS * 2);
  assert.deepEqual(await service.round(), ['codex/p/due'], 'a success ends the back-off');
});

test('a renewal that hangs ends at the deadline as a passing failure and blocks concurrent duplicates while finishing', async () => {
  const { service, rows } = setup({ deadlineMs: 50 });
  let release!: () => void;
  const gate = new Promise<string>((r) => (release = () => r('late')));
  let calls = 0;
  let aborted = false;
  service.register({
    provider: 'claude',
    list: () => [],
    dueAt: async () => null,
    renew: async (_l, _w, signal) => {
      calls++;
      signal?.addEventListener('abort', () => (aborted = true));
      return gate;
    },
  });
  await assert.rejects(service.renew(login(), { force: true, reason: 'turn' }), /took longer than/);
  assert.equal(aborted, true, 'deadline aborts the adapter signal');
  assert.equal(rows[0].kind, 'renew_failed');
  assert.equal(rows[0].detail?.terminal, false);
  await assert.rejects(service.renew(login(), { force: true, reason: 'turn' }), /still finishing/, 'no second concurrent renewal on the same rotating token');
  assert.equal(calls, 1);
  release();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  assert.equal(await service.renew(login(), { force: true, reason: 'turn' }), 'late', 'once the old attempt settled, a new renewal runs');
  assert.equal(calls, 2);
});

test('a new sign-in (changed fingerprint) resets backoff, and a throwing fingerprint does not abort round()', async () => {
  const { service, now } = setup();
  let fp = 'rt-1';
  let fail = true;
  service.register({
    provider: 'codex',
    list: () => [{ provider: 'codex', account: 'bad-fp', person: 'p' }, { provider: 'codex', account: 'a', person: 'p' }],
    fingerprint: (l) => {
      if (l.account === 'bad-fp') throw new Error('boom');
      return fp;
    },
    dueAt: async () => now() - 1,
    renew: async () => {
      if (fail) throw new Error('network down');
      return true;
    },
  });
  assert.deepEqual(await service.round(), []);
  fail = false;
  assert.deepEqual(await service.round(), [], 'still in backoff for rt-1');
  fp = 'rt-2'; // re-signed in: backoff resets
  assert.deepEqual(await service.round(), ['codex/p/a'], 'new fingerprint clears backoff and throwing fingerprint did not block it');
});

test('an unknown provider is an error, never a silent pass', async () => {
  const { service } = setup();
  await assert.rejects(service.renew({ provider: 'acp', account: 'x', person: null }, { force: true, reason: 't' }), /No sign-in adapter/);
});

// Serialised Antigravity token-file refresh (server/agyfresh.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRefreshService } from './auth/refresh.ts';
import {
  AGY_PRE_TURN_LEAD_MS,
  _resetAgyFresh,
  agyRenewal,
  freshAgyBeforeCopy,
  freshAgyBeforeTurn,
  invalidateAgyFresh,
  needsAgyRefresh,
  type AgyFreshDeps,
} from './agyfresh.ts';

const HOUR = 3_600_000;

function makeHarness(startNow = 1_800_000_000_000) {
  let now = startNow;
  const events: { kind: string; provider: string; account?: string | null; person?: string | null; detail?: Record<string, unknown> }[] = [];
  const svc = createRefreshService({
    now: () => now,
    deadlineMs: 60_000,
    log: (e) => (events.push(e), null as never),
  });
  return {
    svc,
    events,
    now: () => now,
    advance: (ms: number) => (now += ms),
  };
}

test('needsAgyRefresh triggers only when a token file with refresh token is expired or within lead window', () => {
  const now = 1_800_000_000_000;
  assert.equal(needsAgyRefresh({ exists: false }, now), false);
  assert.equal(needsAgyRefresh({ exists: true, hasRefreshToken: false, expiry: now - 1000 }, now), false);
  assert.equal(needsAgyRefresh({ exists: true, hasRefreshToken: true, expiry: now + HOUR }, now), false);
  assert.equal(needsAgyRefresh({ exists: true, hasRefreshToken: true, expiry: now + AGY_PRE_TURN_LEAD_MS }, now), true);
  assert.equal(needsAgyRefresh({ exists: true, hasRefreshToken: true, expiry: now - 5_000 }, now), true);
  assert.equal(needsAgyRefresh({ exists: true, hasRefreshToken: true, expiry: null }, now), true);
});

test('freshAgyBeforeTurn serialises 5 parallel turns across expiry into a single renewal and caches fresh expiry', async () => {
  _resetAgyFresh();
  const h = makeHarness();
  let expiry = h.now() - 5_000;
  let mtime = 100;
  let renewCalls = 0;
  let factCalls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));

  const deps: AgyFreshDeps = {
    targets: () => [{ id: 'antigravity', kind: 'antigravity', person: 'alice' }],
    facts: async () => {
      factCalls++;
      return { exists: true, hasRefreshToken: true, expiry, mtime };
    },
    renew: async () => {
      renewCalls++;
      await gate;
      expiry = h.now() + HOUR;
      mtime = 200;
      return { ok: true, out: 'gemini-4-neon\tGemini 4 Neon' };
    },
    now: h.now,
    personOf: (u) => (u === 'td-alice' ? 'alice' : undefined),
  };
  h.svc.register(agyRenewal(deps));

  // 5 parallel turns arrive right after the 1-hour token expired.
  const turns = Array.from({ length: 5 }, () => freshAgyBeforeTurn({ id: 'antigravity', kind: 'antigravity' }, 'alice', deps, h.svc));
  release();
  await Promise.all(turns);

  assert.equal(renewCalls, 1, '5 parallel turns must share exactly one agy renewal');
  assert.equal(h.events.filter((e) => e.kind === 'renewed').length, 1);

  // Subsequent turn within 30s hits the in-memory fresh cache without calling facts or renew.
  const factsBefore = factCalls;
  await freshAgyBeforeTurn({ id: 'antigravity', kind: 'antigravity' }, 'alice', deps, h.svc);
  assert.equal(factCalls, factsBefore);
  assert.equal(renewCalls, 1);

  // Shared copy path resolves Linux user -> owner and reuses the same guard.
  invalidateAgyFresh('alice', 'antigravity');
  expiry = h.now() - 1000;
  await freshAgyBeforeCopy({ id: 'antigravity', kind: 'antigravity' }, 'td-alice', deps, h.svc);
  assert.equal(renewCalls, 2);
  _resetAgyFresh();
});

test('terminal Google auth error logs terminal renew_failed and stops resending until token file changes', async () => {
  _resetAgyFresh();
  const h = makeHarness();
  let mtime = 1;
  let calls = 0;
  const deps: AgyFreshDeps = {
    targets: () => [{ id: 'antigravity', kind: 'antigravity', person: null }],
    facts: async () => ({ exists: true, hasRefreshToken: true, expiry: h.now() - 10_000, mtime }),
    renew: async () => {
      calls++;
      // The hint kept for the log is cut at 160: never through an emoji.
      return { ok: false, out: `invalid_grant ${'x'.repeat(145)}📅tail` };
    },
    now: h.now,
  };
  h.svc.register(agyRenewal(deps));
  await freshAgyBeforeTurn({ id: 'antigravity', kind: 'antigravity' }, null, deps, h.svc);
  assert.ok(h.events.some((e) => e.kind === 'renew_failed' && e.provider === 'antigravity' && e.detail?.terminal === true));
  const failed = h.events.find((e) => e.kind === 'renew_failed') as { reason?: string } | undefined;
  assert.ok(!/[\uD800-\uDBFF]/.test(String(failed?.reason)), 'no half of a surrogate pair in the reason');
  assert.equal(calls, 1);

  // Second turn while token file is unchanged must not spam Google again.
  await freshAgyBeforeTurn({ id: 'antigravity', kind: 'antigravity' }, null, deps, h.svc);
  assert.equal(calls, 1);

  // Once a fresh sign-in writes a new token file (new mtime), refusal clears.
  mtime = 2;
  await freshAgyBeforeTurn({ id: 'antigravity', kind: 'antigravity' }, null, deps, h.svc);
  assert.equal(calls, 2);
  _resetAgyFresh();
});

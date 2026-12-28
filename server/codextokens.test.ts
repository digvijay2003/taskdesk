// The Codex token broker: a teammate's Codex gets the owner's access token, renewed through the owner's own login,
// and never runs on a copy of the login.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-codextokens-'));
const { sharedCodexAuth, resetCodexTokens, EXPIRY_MARGIN_MS } = await import('./codextokens.ts');
const { tokenRefreshAnswer, isTokenRefresh, loginParams } = await import('./codexauth.ts');

const p = { id: 'codex', kind: 'codex' as const };
const HOUR = 3_600_000;

function deps(start: { token: string; exp: number | null } | null, o: { fail?: boolean; gate?: Promise<void>; answerWithinMs?: number } = {}) {
  let now = 1_000_000_000_000;
  let file = start;
  const calls = { read: 0, renew: 0 };
  const state = { fail: !!o.fail };
  return {
    calls,
    state,
    tick: (ms: number) => (now += ms),
    setFile: (f: typeof file) => (file = f),
    d: {
      now: () => now,
      answerWithinMs: o.answerWithinMs,
      read: async () => (calls.read++, file ? { accessToken: file.token, chatgptAccountId: 'acct', chatgptPlanType: 'plus', exp: file.exp } : null),
      renew: async () => {
        calls.renew++;
        if (o.gate) await o.gate;
        if (!file || state.fail) return false;
        file = { token: `${file.token}+`, exp: now + 10 * 24 * HOUR };
        return true;
      },
    },
  };
}

test('tokens: the owner\'s current token, read as the owner and kept a while; no renewal while it is valid', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  assert.deepEqual(await auth.tokens(), { accessToken: 'a', chatgptAccountId: 'acct', chatgptPlanType: 'plus' });
  await auth.tokens();
  assert.equal(t.calls.read, 1, 'cached');
  t.tick(6 * 60_000);
  await auth.tokens();
  assert.equal(t.calls.read, 1, 'still cached at 6 min');
  t.tick(5 * 60_000);
  await auth.tokens();
  assert.equal(t.calls.read, 2, 'read again after the fixed cache time (not sliding): the owner\'s own Codex may have renewed it');
  assert.equal(t.calls.renew, 0);
});

test('tokens: a token about to expire is renewed through the owner\'s login first', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + EXPIRY_MARGIN_MS - 1 });
  const got = await sharedCodexAuth(p, 'alice', t.d).tokens();
  assert.equal(got.accessToken, 'a+');
  assert.equal(t.calls.renew, 1);
});

test('refresh: a newer token in the owner\'s file is the answer at once, without a renewal', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await auth.tokens();
  t.setFile({ token: 'b', exp: 1_000_000_000_000 + 9 * 24 * HOUR }); // the owner's own Codex renewed it
  assert.equal((await auth.refresh()).accessToken, 'b');
  assert.equal(t.calls.renew, 0);
});

test('refresh: several turns asking at once renew the login once; each gets the new token', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const one = sharedCodexAuth(p, 'alice', t.d);
  const two = sharedCodexAuth(p, 'alice', t.d);
  await one.tokens();
  await two.tokens();
  const [x, y] = await Promise.all([one.refresh(), two.refresh()]);
  assert.equal(x.accessToken, 'a+');
  assert.equal(y.accessToken, 'a+');
  assert.equal(t.calls.renew, 1);
  t.tick(61_000);
  assert.equal((await one.refresh()).accessToken, 'a++', 'a minute later the same turn asking again renews again');
  assert.equal(t.calls.renew, 2);
});

test('refresh: concurrent or back-to-back 401s in one turn both get the renewed token, without renewing twice', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await auth.tokens();
  const [x, y] = await Promise.all([auth.refresh(), auth.refresh()]);
  assert.equal(x.accessToken, 'a+');
  assert.equal(y.accessToken, 'a+');
  t.tick(200);
  assert.equal((await auth.refresh()).accessToken, 'a+', 'a second 401 right after gets the same new token');
  assert.equal(t.calls.renew, 1);
  t.tick(15_000);
  await assert.rejects(auth.refresh(), /could not be renewed/, 'later rejection of the new token within 60 s is not silently handed the same token back');
  assert.equal(t.calls.renew, 1);
});

test('refresh: a failed renewal is an error, never the token Codex gave back; not tried again within a minute', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR }, { fail: true });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await auth.tokens();
  await assert.rejects(auth.refresh(), /could not be renewed/);
  await assert.rejects(auth.refresh(), /could not be renewed/);
  assert.equal(t.calls.renew, 1, 'a failure counts too: no renewal storm');
  t.tick(61_000);
  t.state.fail = false;
  assert.equal((await auth.refresh()).accessToken, 'a+');
  assert.equal(t.calls.renew, 2);
});

test('refresh: a slow renewal answers Codex in time with an error and goes on; the next ask gets its token and cache clears', async () => {
  resetCodexTokens();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR }, { gate, answerWithinMs: 20 });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await auth.tokens();
  await assert.rejects(auth.refresh(), /could not be renewed just now/);
  // While the slow renewal is still running, cache was NOT repopulated with the rejected token.
  release();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  const freshTurn = sharedCodexAuth(p, 'alice', t.d);
  assert.equal((await freshTurn.tokens()).accessToken, 'a+', 'cache cleared when the background renewal finished');
  assert.equal((await auth.refresh()).accessToken, 'a+', 'the renewal went on and the file has the new token');
  assert.equal(t.calls.renew, 1);
});

test('refresh: on reattach (tokens() never called on this instance), refresh renews instead of returning the rejected token', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const reattached = sharedCodexAuth(p, 'alice', t.d);
  assert.equal((await reattached.refresh()).accessToken, 'a+');
  assert.equal(t.calls.renew, 1);
  t.tick(200);
  assert.equal((await reattached.refresh()).accessToken, 'a+', 'back-to-back 401 right after reattach renewal still gets a+');
  assert.equal(t.calls.renew, 1);
});

test('refresh: adopting a file-updated token sets the concurrent-401 window for back-to-back asks', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await auth.tokens();
  t.setFile({ token: 'b', exp: 1_000_000_000_000 + 9 * 24 * HOUR });
  assert.equal((await auth.refresh()).accessToken, 'b');
  t.tick(200);
  assert.equal((await auth.refresh()).accessToken, 'b');
  assert.equal(t.calls.renew, 0);
});

test('a revoked sharing grant refuses tokens and refresh immediately', async () => {
  resetCodexTokens();
  let ok = true;
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 5 * 24 * HOUR });
  const auth = sharedCodexAuth(p, 'alice', { ...t.d, allowed: () => ok });
  assert.equal((await auth.tokens()).accessToken, 'a');
  ok = false;
  await assert.rejects(auth.tokens(), /no longer shared/);
  await assert.rejects(auth.refresh(), /no longer shared/);
  assert.equal(t.calls.renew, 0);
});

test('tokens: a token due for renewal still goes out when the renewal fails, while ChatGPT takes it', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + EXPIRY_MARGIN_MS - 1 }, { fail: true });
  assert.equal((await sharedCodexAuth(p, 'alice', t.d).tokens()).accessToken, 'a');
  resetCodexTokens();
  t.setFile({ token: 'a', exp: 1_000_000_000_000 + 30_000 });
  await assert.rejects(sharedCodexAuth(p, 'alice', t.d).tokens(), /could not be renewed/);
});

test('tokens: a stop ends the wait for a renewal', async () => {
  resetCodexTokens();
  const t = deps({ token: 'a', exp: 1_000_000_000_000 + 30_000 }, { gate: new Promise<void>(() => {}) });
  const stop = new AbortController();
  const got = sharedCodexAuth(p, 'alice', t.d).tokens(stop.signal);
  stop.abort();
  await assert.rejects(got, /stopped/);
});

test('a login that is gone fails with words for the person, never a token', async () => {
  resetCodexTokens();
  const t = deps(null);
  const auth = sharedCodexAuth(p, 'alice', t.d);
  await assert.rejects(auth.tokens(), /sign in to ChatGPT again/);
  await assert.rejects(auth.refresh(), /sign in to ChatGPT again/);
  const answer = await tokenRefreshAnswer({ id: 7, method: 'account/chatgptAuthTokens/refresh' }, auth);
  assert.equal(answer.id, 7);
  assert.equal(answer.error?.code, -32000);
  assert.equal(answer.result, undefined);
});

test('the answer to Codex\'s request and the login params leave out a missing plan', async () => {
  assert.ok(isTokenRefresh({ id: 1, method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized' } }));
  assert.ok(!isTokenRefresh({ method: 'account/chatgptAuthTokens/refresh' }), 'a notification needs no answer');
  assert.ok(!isTokenRefresh({ id: 1, method: 'item/commandExecution/requestApproval' }));
  const auth = { tokens: async () => ({ accessToken: 'x', chatgptAccountId: 'a', chatgptPlanType: null }), refresh: async () => ({ accessToken: 'y', chatgptAccountId: 'a', chatgptPlanType: null }) };
  assert.deepEqual(await tokenRefreshAnswer({ id: 'r', method: 'account/chatgptAuthTokens/refresh' }, auth), { id: 'r', result: { accessToken: 'y', chatgptAccountId: 'a' } });
  assert.deepEqual(loginParams({ accessToken: 'x', chatgptAccountId: 'a', chatgptPlanType: 'pro' }), { type: 'chatgptAuthTokens', accessToken: 'x', chatgptAccountId: 'a', chatgptPlanType: 'pro' });
});

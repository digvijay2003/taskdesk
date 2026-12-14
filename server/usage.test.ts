// The usage overview in multiplayer: each account is checked (the usage endpoint, else a one-token probe whose
// rate-limit headers carry the numbers), a refusal becomes the account's problem, a limit its reset time, and the
// list says what state each account is in, when it was checked and which tasks run on it. Claude is a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usage-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data);
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.TASKDESK_MODE = 'server';
for (const [label, token, email, owner] of [
  ['OK', 'tok-ok', 'ok@example.com', 'company'],
  ['ORG', 'tok-org', 'org@example.com', 'company'],
  ['FULL', 'tok-full', 'full@example.com', 'company'],
  ['FLAKY', 'tok-flaky', 'flaky@example.com', 'company'],
  ['ULTRA', 'tok-ultra', 'ultra@example.com', 'company'],
  ['IDLE', 'tok-idle', 'idle@example.com', 'company'],
]) {
  process.env[`TASKDESK_ACCOUNT_${label}_TOKEN`] = token;
  process.env[`TASKDESK_ACCOUNT_${label}_EMAIL`] = email;
  process.env[`TASKDESK_ACCOUNT_${label}_OWNER`] = owner;
}
process.env.TASKDESK_ACCOUNT_ULTRA_PLAN = 'Ultra';
const person = (id: string, admin: boolean) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', true)] }));

const NOW = Date.now();
const H5 = Math.floor(NOW / 1000) + 3 * 3600;
const D7 = Math.floor(NOW / 1000) + 4 * 86400;
const calls: { url: string; token: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const token = String((init?.headers as Record<string, string>)?.Authorization ?? '').replace('Bearer ', '');
  calls.push({ url, token });
  // The usage endpoint refuses setup-token tokens (no profile scope).
  if (url.includes('/api/oauth/usage')) return new Response('{"error":"scope"}', { status: 403 });
  const h = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`anthropic-ratelimit-unified-${k}`, v]));
  if (token === 'tok-ok')
    return new Response('{"type":"message"}', { status: 200, headers: h({ status: 'allowed', '5h-utilization': '0.42', '5h-reset': String(H5), '7d-utilization': '0.1', '7d-reset': String(D7) }) });
  // Only a weekly window in the headers: Claude Ultra, and also some Pro/Max-priced accounts.
  if (token === 'tok-ultra' || token === 'tok-idle')
    return new Response('{"type":"message"}', { status: 200, headers: h({ status: 'allowed', '7d-status': 'allowed', '7d-utilization': '0.25', '7d-reset': String(D7), 'representative-claim': 'seven_day' }) });
  if (token === 'tok-org')
    return new Response('{"type":"error","error":{"type":"permission_error","message":"OAuth authentication is currently not allowed for this organization."}}', { status: 403 });
  if (token === 'tok-full') return new Response('{"type":"error","error":{"type":"rate_limit_error","message":"limit"}}', { status: 429, headers: h({ status: 'rejected', reset: String(D7), '7d-utilization': '1.0', '7d-reset': String(D7) }) });
  throw new Error('network down');
}) as typeof fetch;
process.on('exit', () => {
  globalThis.fetch = realFetch;
});

const accounts = await import('./accounts.ts');
const store = await import('./store.ts');
const ctx = { person: 'sam', actor: { kind: 'person' as const, person: 'sam' } };

test('every account is checked: numbers from the probe headers, a refusal as a problem, a limit with its reset', async () => {
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  store.updateTask(t.id, { status: 'working', account: 'ok' });
  const list = await accounts.listAccountsFor(ctx);
  const by = Object.fromEntries(list.map((a) => [a.id, a]));
  assert.equal(by.ok.state, 'ok');
  assert.deepEqual(by.ok.usage?.fiveHour, { pct: 42, resetsAt: H5 * 1000 });
  assert.deepEqual(by.ok.usage?.sevenDay, { pct: 10, resetsAt: D7 * 1000 });
  assert.equal(by.ok.usageFrom, 'probe');
  assert.ok(by.ok.checkedAt && by.ok.checkedAt >= NOW);
  assert.deepEqual(by.ok.tasks.map((x) => x.id), [t.id]);
  assert.equal(by.org.state, 'problem');
  assert.equal(by.org.problem, 'OAuth authentication is currently not allowed for this organization.');
  assert.equal(by.org.usage, null);
  assert.equal(by.full.state, 'limited');
  assert.equal(by.full.limitedUntil, D7 * 1000, 'usable again at the weekly reset');
  assert.equal(by.full.usage?.sevenDay?.pct, 100);
  assert.equal(by.full.usage?.fiveHour, null, 'not checked yet');
  assert.equal(by.ultra.state, 'ok', 'no 5-hour window is not a problem');
  assert.equal(by.ultra.usage?.noFiveHour, true, 'the plan says Ultra');
  assert.equal(by.ultra.usage?.fiveHour, null);
  assert.deepEqual(by.ultra.usage?.sevenDay, { pct: 25, resetsAt: D7 * 1000 });
  assert.equal(by.idle.usage?.noFiveHour, true, 'weekly headers only: Claude reports no 5-hour limit, without a plan');
  assert.equal(by.idle.usage?.fiveHour, null, 'no made-up 0 %');
  assert.equal(by.ok.usage?.noFiveHour, undefined, 'an account with a 5-hour window is not flagged');
  assert.equal(by.flaky.state, 'ok', 'no answer: the state stays');
  assert.equal(by.flaky.checkedAt, null);
  // The probe sends the account's own token; the token is never in the list.
  assert.ok(calls.some((c) => c.url.endsWith('/v1/messages') && c.token === 'tok-org'));
  assert.ok(!JSON.stringify(list).includes('tok-'));
});

test('fresh numbers are not checked again; refresh checks all; a problem account that works again is cleared', async () => {
  const n = calls.length;
  await accounts.listAccountsFor(ctx);
  assert.equal(calls.length, n, 'nothing is due');
  // The organization turned Claude Code back on.
  const old = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? '');
    if (token.endsWith('tok-org') && String(input).endsWith('/v1/messages'))
      return new Response('{}', { status: 200, headers: { 'anthropic-ratelimit-unified-status': 'allowed', 'anthropic-ratelimit-unified-7d-utilization': '0.3' } });
    return old(input, init);
  }) as typeof fetch;
  try {
    const list = await accounts.listAccountsFor(ctx, { refresh: true });
    const org = list.find((a) => a.id === 'org')!;
    assert.equal(org.state, 'ok');
    assert.equal(org.problem, null);
    assert.equal(org.usage?.sevenDay?.pct, 30);
  } finally {
    globalThis.fetch = old;
  }
});

test('refresh ends a limit at once when Claude has room again (the plan was upgraded)', async () => {
  assert.equal((await accounts.listAccountsFor(ctx)).find((a) => a.id === 'full')!.state, 'limited');
  const old = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? '');
    if (token.endsWith('tok-full') && String(input).endsWith('/v1/messages'))
      return new Response('{}', { status: 200, headers: { 'anthropic-ratelimit-unified-status': 'allowed', 'anthropic-ratelimit-unified-5h-utilization': '0.05', 'anthropic-ratelimit-unified-5h-reset': String(H5), 'anthropic-ratelimit-unified-7d-utilization': '0.2', 'anthropic-ratelimit-unified-7d-reset': String(D7) } });
    return old(input, init);
  }) as typeof fetch;
  try {
    const full = (await accounts.listAccountsFor(ctx, { refresh: true })).find((a) => a.id === 'full')!;
    assert.equal(full.state, 'ok');
    assert.equal(full.limitedUntil, null);
    assert.equal(full.usage?.fiveHour?.pct, 5);
  } finally {
    globalThis.fetch = old;
  }
});

test('removing an account during refresh does not apply its check result to the next account', async () => {
  const old = globalThis.fetch;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let orgStarted!: () => void;
  const waited = new Promise<void>((r) => (orgStarted = r));
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? '');
    if (token.endsWith('tok-org') && url.endsWith('/v1/messages')) {
      orgStarted();
      await gate;
      return new Response('{"type":"error","error":{"type":"authentication_error","message":"OAuth token has been revoked."}}', { status: 401 });
    }
    return old(input, init);
  }) as typeof fetch;
  try {
    const pending = accounts.listAccountsFor(ctx, { refresh: true });
    await waited;
    // Removing `org` while the checks are in flight shifts `ultra` into `org`'s old index.
    accounts.removeAccountMp(ctx, 'org');
    release();
    const list = await pending;
    assert.equal(list.some((a) => a.id === 'org'), false);
    const ultra = list.find((a) => a.id === 'ultra')!;
    assert.equal(ultra.state, 'ok');
    assert.equal(ultra.expired, false);
    assert.equal(ultra.problem, null);
  } finally {
    globalThis.fetch = old;
  }
});

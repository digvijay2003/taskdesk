import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountLabel, accountOf, capHit, agentIdOf, firstInOrder, movedOrder, providerOf, statusLoader } from './provideraccount.ts';

const codex2 = { id: 'codex-2', name: 'OpenAI Codex', email: 'b@example.com' };
const codex3 = { id: 'codex-3', name: 'OpenAI Codex' };
const providers = [
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'OpenAI Codex', accountIds: ['codex', 'codex-3', 'codex-2'], accounts: [{ id: 'codex', name: 'OpenAI Codex', email: 'a@example.com' }, codex3, codex2] },
  { id: 'openrouter', name: 'OpenRouter' },
];

test('providerOf finds the agent of an account id', () => {
  assert.equal(providerOf('codex-3', providers)?.id, 'codex');
  assert.equal(providerOf('codex', providers)?.id, 'codex');
  assert.equal(providerOf('openrouter', providers)?.id, 'openrouter');
  assert.equal(providerOf(undefined, providers)?.id, 'claude');
  assert.equal(providerOf('antigravity-2', providers), undefined);
});

test('agentIdOf maps an account to its agent and keeps unknown ids', () => {
  assert.equal(agentIdOf('codex-2', providers), 'codex');
  assert.equal(agentIdOf('antigravity-2', providers), 'antigravity-2');
  assert.equal(agentIdOf('', providers), 'claude');
});

test('accountOf names only a further account', () => {
  assert.equal(accountOf('codex-2', providers), codex2);
  assert.equal(accountOf('codex', providers), null);
  assert.equal(accountOf('openrouter', providers), null);
});

test('accountLabel prefers the email', () => {
  assert.equal(accountLabel(codex2), 'b@example.com');
  assert.equal(accountLabel(codex3), 'OpenAI Codex');
});

test('movedOrder swaps neighbours and stays at the ends', () => {
  assert.deepEqual(movedOrder(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(movedOrder(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(movedOrder(['a', 'b', 'c'], 'x', 1), ['a', 'b', 'c']);
});

test('firstInOrder puts one id first and drops stale ones', () => {
  assert.deepEqual(firstInOrder(['codex-2', 'gone'], ['codex', 'codex-2', 'codex-3'], 'codex-3'), ['codex-3', 'codex-2', 'codex']);
  assert.deepEqual(firstInOrder([], ['codex', 'codex-2'], 'g1', ['codex', 'codex-2', 'g1']), ['g1', 'codex', 'codex-2']);
});

test('statusLoader reads agents with accounts from the whole list, once', async () => {
  const calls: string[] = [];
  const load = statusLoader(
    async (id) => (calls.push(id), { id, folded: false }),
    async () => (calls.push('*'), [{ id: 'codex', folded: true }]),
  );
  const a = await load([{ id: 'codex', accountIds: ['codex', 'codex-2'] }, { id: 'openrouter' }]);
  const b = await load([{ id: 'codex', accountIds: ['codex', 'codex-2'] }]);
  assert.deepEqual(a, [{ id: 'codex', folded: true }, { id: 'openrouter', folded: false }]);
  assert.deepEqual(b, [{ id: 'codex', folded: true }]);
  assert.deepEqual(calls, ['*', 'openrouter']);
});

test('a task on an account reads as its agent, never as the account id', async () => {
  const { formatModelName, freeFallbacks } = await import('./defaultModel.ts');
  const models = [{ provider: 'codex', id: 'gpt-5.5', label: 'GPT-5.5' }];
  assert.equal(formatModelName(models, providers, { provider: 'codex-3', model: 'gpt-5.5' }), 'GPT-5.5 · OpenAI Codex');
  const ready = [{ id: 'codex', kind: 'codex' as const, name: 'OpenAI Codex', ready: true, status: 'Signed in', accountIds: ['codex', 'codex-3'] }];
  assert.deepEqual(freeFallbacks(ready, 'codex-3'), []);
  assert.equal(freeFallbacks(ready, 'claude').length, 1);
});

test('capHit: an account at its usage cap until the window resets (server fallback.ts overWindowCap)', () => {
  const now = 1_000;
  const usage = [{ window: '5h', pct: 82, resetsAt: now + 500 }, { window: 'week', pct: 40, resetsAt: now + 9_000 }];
  assert.equal(capHit({ usage }, now), null);
  assert.equal(capHit({ usage, cap: { fiveHour: 90 } }, now), null);
  assert.deepEqual(capHit({ usage, cap: { fiveHour: 80 } }, now), { until: now + 500 });
  assert.deepEqual(capHit({ usage, cap: { fiveHour: 80, sevenDay: 40 } }, now), { until: now + 9_000 });
  assert.equal(capHit({ usage: [{ window: '5h', pct: 99, resetsAt: now - 1 }], cap: { fiveHour: 50 } }, now), null);
});

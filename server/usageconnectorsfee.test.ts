// AI cost on a shared server: a company account and the `-connectors` login a person added next to it
// (accounts.ts startConnectorsLogin) are one Claude subscription, so one fee.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-connfee-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'usage'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_PRICES = 'off';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam')] }));
fs.writeFileSync(path.join(data, 'usage', 'plan-prices.json'), JSON.stringify({ claude: { plans: [{ id: 'max_20x', name: 'Max 20x', monthly: 200 }], fetched: Date.now() } }));

const accounts = await import('./accounts.ts');
const store = await import('./tokenstore.ts');
const reg = await import('./serveraccounts.ts');
const fees = await import('./fees.ts');
const { callApi } = await import('./tools.ts');
fees.resetPlanPrices(data);

const FULL = `sk-ant-oat01-${'f'.repeat(30)}`;
// Anthropic's profile answers the full login (Max 20x) and refuses the setup-token one.
globalThis.fetch = (async (_url: string | URL, init?: RequestInit) =>
  new Headers(init?.headers).get('authorization') === `Bearer ${FULL}`
    ? new Response(JSON.stringify({ organization: { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_20x' } }))
    : new Response('{}', { status: 403 })) as typeof fetch;

const call = async (method: 'GET' | 'POST', url: string, body?: Record<string, unknown>) =>
  (await callApi({ person: 'sam', actor: { kind: 'person', person: 'sam' } }, method, url, body)).body as { total: { subscriptions: number } };

test('a shared account and its -connectors login count one subscription', async () => {
  const r = reg.loadRegistry();
  r.accounts.push(
    { id: 'team-example-com', label: 'TEAM_EXAMPLE_COM', email: 'team@example.com', plan: '', org: '', owner: 'company', sharedWith: ['*'] },
    { id: 'team-example-com-connectors', label: 'TEAM_EXAMPLE_COM_CONNECTORS', email: 'team@example.com', plan: '', org: '', owner: 'sam', sharedWith: [], full: true },
  );
  reg.saveRegistry(r);
  accounts._resetRegistry();
  store.writeToken('team-example-com', `sk-ant-oat01-${'s'.repeat(30)}`);
  store.writeToken('team-example-com-connectors', FULL);
  await call('POST', '/api/usage/plan', { account: 'team-example-com', plan: 'max_20x' });
  const report = await call('GET', '/api/usage?days=30&report=1&waitPlans=1');
  assert.equal(report.total.subscriptions, fees.feeFor(200, 30));
});

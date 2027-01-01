// AI cost on one computer: each Claude account is a subscription of its own, whichever one is in use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usageaccounts-'));
Object.defineProperty(process, 'platform', { value: 'darwin' });
delete process.env.TASKDESK_MODE;
Object.assign(process.env, { HOME: root, USER: 'me', TASKDESK_DATA: path.join(root, 'data'), PATH: `${root}/bin:${process.env.PATH}` });
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text, { mode: 0o755 });
};
// A fake Keychain: one file per service and account.
put('bin/security', `#!/bin/sh\necho "password: \\"$(cat "${root}/keys/$3/$5")\\"" >&2\n`);
const login = (accessToken: string) => JSON.stringify({ claudeAiOauth: { accessToken, refreshToken: accessToken, expiresAt: Date.now() + 8 * 3_600_000 } });
put('keys/Claude Code-credentials/me', login('max'));
put('keys/taskdesk-accounts/home@example.com', login('pro'));
put('.config/taskdesk/accounts.json', JSON.stringify({ active: 'work@example.com', accounts: [{ email: 'work@example.com' }, { email: 'home@example.com' }] }));
const plans = [{ id: 'pro', name: 'Pro', monthly: 20 }, { id: 'max_20x', name: 'Max 20x', monthly: 200 }];
put('data/usage/plan-prices.json', JSON.stringify({ claude: { fetched: Date.now(), plans } }));
globalThis.fetch = (async (_url: unknown, init?: RequestInit) =>
  Response.json({ organization: new Headers(init?.headers).get('authorization') === 'Bearer max' ? { organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_20x' } : { organization_type: 'claude_pro' } })) as typeof fetch;

const { resetPlanPrices } = await import('./fees.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
resetPlanPrices(process.env.TASKDESK_DATA!);
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

test('two Claude accounts on one computer each count at their own plan', async () => {
  const r = (await callApi(LOCAL_CTX, 'GET', '/api/usage?days=30&report=1&waitPlans=1')).body as { fees: { label: string; monthly: number | null }[] };
  assert.deepEqual(r.fees.map((f) => [f.label, f.monthly]), [['work@example.com', 200], ['home@example.com', 20]]);
});

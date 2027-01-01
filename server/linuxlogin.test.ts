// A Linux computer (the desktop app's own service, not server mode): Claude Code keeps its login in
// ~/.claude/.credentials.json, and the service reads it there (accounts.ts readItem), not with macOS's security.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

Object.defineProperty(process, 'platform', { value: 'linux' });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-linuxlogin-'));
delete process.env.TASKDESK_MODE;
process.env.HOME = path.join(root, 'home');
process.env.TASKDESK_DATA = path.join(root, 'data');
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit');
fs.mkdirSync(path.join(process.env.HOME, '.claude'), { recursive: true });
const ACCESS = 'sk-ant-oat01-LiveLiveLiveLive0123456789_-abcdef'; // private-scan: allow fake token
fs.writeFileSync(path.join(process.env.HOME, '.claude/.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: ACCESS, refreshToken: 'sk-ant-ort01-x', expiresAt: Date.now() + 8 * 3600_000, subscriptionType: 'max' } }));
fs.writeFileSync(path.join(process.env.HOME, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'ann@example.com', organizationName: 'Ann', planDisplayName: 'Max' } }));
const fake = path.join(root, 'fake-claude');
fs.writeFileSync(fake, `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = fake;
globalThis.fetch = (async () =>
  new Response(JSON.stringify({ five_hour: { utilization: 42, resets_at: new Date(Date.now() + 3600_000).toISOString() }, seven_day: { utilization: 10, resets_at: new Date(Date.now() + 86400_000).toISOString() } }), { status: 200 })) as typeof fetch;

const accounts = await import('./accounts.ts');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('a Linux computer reads Claude Code login from ~/.claude/.credentials.json: usage, plan and the token for a place', async () => {
  assert.ok(await accounts.readLive());
  assert.equal(await accounts.placeClaudeToken(), ACCESS);
  assert.deepEqual(accounts.claudeSubscriptions().map((a) => a.id), ['ann@example.com']);
  assert.equal(await accounts.planTokenOf('ann@example.com'), ACCESS);
  assert.equal((await accounts.listAccounts(true))[0]?.usage?.fiveHour?.pct, 42);
});

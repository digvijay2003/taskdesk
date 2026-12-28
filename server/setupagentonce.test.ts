// POST /api/setup-items/agent: two quick clicks start one "Set up Dreamshift" task (routes/setup.ts startSetupAgent).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-setuponce-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// No real GitHub login can leak in: gh reads its config from here.
process.env.GH_CONFIG_DIR = path.join(dir, 'gh');
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const start = (body: Record<string, unknown> = {}) => callApi(LOCAL_CTX, 'POST', '/api/setup-items/agent', body);

test('no model yet: no setup chat starts, the answer says to connect one first (#5763)', async () => {
  const r = await start();
  assert.equal(r.status, 400);
  assert.match((r.body as { error: string }).error, /^Connect a model first/);
  assert.equal(store.listTasks().length, 0);
});

test('two starts at once: one setup task, both answers name it', async () => {
  // A Claude Code that says it is signed in (and fails any turn): a model is ready now.
  fs.writeFileSync(process.env.TASKDESK_CLAUDE!, '#!/bin/sh\n[ "$1" = auth ] && echo \'{"loggedIn":true}\' && exit 0\nexit 1\n', { mode: 0o755 });
  (await import('./modelready.ts')).invalidateClaudeLogin();
  // A server judges its own sign-in: Claude Code's login file (a single-user server).
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'test-token' } }));
  const [a, b] = await Promise.all([start(), start({ ids: ['github'] })]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal((b.body as { id: string }).id, (a.body as { id: string }).id);
  assert.equal(store.listTasks().length, 1);
});

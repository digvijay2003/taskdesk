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

test('two starts at once: one setup task, both answers name it', async () => {
  const [a, b] = await Promise.all([start(), start({ ids: ['github'] })]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal((b.body as { id: string }).id, (a.body as { id: string }).id);
  assert.equal(store.listTasks().length, 1);
});

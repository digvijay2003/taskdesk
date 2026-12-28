// POST /api/tasks/:id/move-job (routes/tasks.ts): a paused job stays paused where it moves, so it does not run at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-movejob-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

test('a paused job stays paused when it moves', async () => {
  const from = store.createTask({ prompt: 'p', cwd: dir, model: 'opus' });
  const into = store.createTask({ prompt: 'b', cwd: dir, model: 'opus' });
  store.updateTask(from.id, { workflow: { jobs: [{ id: 'j1', cron: '0 9 * * *', prompt: 'check', nextRunAt: Date.now(), paused: 123 }] } });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${from.id}/move-job`, { jobId: 'j1', to: into.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(store.getTask(into.id)!.workflow!.jobs[0]!.paused, 123);
});

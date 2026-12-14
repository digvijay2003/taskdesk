// An incoming webhook with "May reply to existing tasks" posts only into the webhook person's own tasks: never into
// another person's task on a shared server, even one they may write in (a Bot's team).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhookreply-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { replyTaskFromWebhook } = await import('./routes/tasks.ts');

test('a webhook reply goes only into the webhook person’s own task', () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  store.updateTask(t.id, { owner: 'ann', status: 'input' });
  const before = store.getEvents(t.id).length;
  const r = replyTaskFromWebhook({ person: 'bob', actor: { kind: 'system' } }, t.id, { prompt: 'hi', webhookName: 'ci' });
  assert.equal(r.status, 403);
  assert.equal(store.getEvents(t.id).length, before, 'nothing posted');
});

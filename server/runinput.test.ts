// A fresh scheduled run reads its changing input once. A repeated call is a wrong next action, not a reason to
// return the same gate output again (some models otherwise loop on run_input instead of report_done or api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-run-input-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });

const store = await import('./store.ts');
const { dreamshiftTools } = await import('./tools.ts');
const out = () => ({ ask: null, done: null });
const tools = (id: string) => Object.fromEntries([...dreamshiftTools(id, out)].map((t) => [t.name, t.handler]));
const resultText = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;

test('run_input returns the input once, then points to the real next tool; a new run reads once again', async () => {
  const t = store.createTask({ prompt: 'Watch', cwd: dir, model: 'sonnet' });
  const freshRun = { jobId: 'j1', sessionId: 'session-1', lastUuid: null, startedAt: 100, input: 'NEW_MAIL message-1' };
  store.updateTask(t.id, { freshRun });
  const own = tools(t.id);

  const first = await own.run_input({});
  assert.ok(!first.isError);
  assert.match(resultText(first), /NEW_MAIL message-1/);
  assert.equal(store.getTask(t.id)?.freshRun?.inputRead, true);

  const repeated = await own.run_input({});
  assert.equal(repeated.isError, true);
  assert.match(resultText(repeated), /already read for this scheduled run/);
  assert.match(resultText(repeated), /`api`/);
  assert.match(resultText(repeated), /`report_done`/);
  assert.match(resultText(repeated), /`ask_user`/);
  assert.doesNotMatch(resultText(repeated), /NEW_MAIL message-1/);

  store.updateTask(t.id, { freshRun: { ...freshRun, startedAt: 200, input: 'NEW_MAIL message-2' } });
  const nextRun = await own.run_input({});
  assert.ok(!nextRun.isError);
  assert.match(resultText(nextRun), /NEW_MAIL message-2/);
});

test('run_input outside a fresh scheduled run keeps its plain no-run answer', async () => {
  const t = store.createTask({ prompt: 'Chat', cwd: dir, model: 'sonnet' });
  const own = tools(t.id);
  const result = await own.run_input({});
  assert.ok(!result.isError);
  assert.match(resultText(result), /No scheduled run in progress/);
});

// Startup on a server with more open chats than fit in the event cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

test('recovery restores cards and pending speech in one read per open chat', async (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-recoverhistory-'));
  process.env.HOME = process.env.TASKDESK_DATA = dir;
  process.env.TASKDESK_EVENTS_BUDGET_MB = '0';
  fs.mkdirSync(path.join(dir, 'events'));
  // Write directly to disk to leave both the cards and the full event lists cold.
  const chats = ['pending', 'hidden', 'finished', 'idle', 'archived'].map((state) => {
    const t = { id: state, title: state, prompt: 'Check', cwd: dir, model: 'm', status: state === 'archived' ? 'archived' : 'input',
      busy: false, pending: state === 'idle' ? null : 'ask', plan: null, queue: [], createdAt: 1, updatedAt: 1 };
    const file = path.join(dir, 'events', t.id + '.jsonl');
    const events: object[] = [
      { kind: 'ask', id: 'card', at: 1, deciding: state === 'pending', question: 'Continue?', options: [], links: [], commands: [] },
      { kind: 'user', id: 'speech', at: 2, by: 'person', mode: 'continue', text: '', voice: { id: t.id, seconds: 1, state: 'pending' } },
    ];
    if (state === 'finished') events.push({ patch: 'speech', fields: { voice: { id: t.id, seconds: 1, state: 'done' } } });
    if (state === 'hidden') events.push({ patch: 'speech', fields: { hidden: 'rewind' } });
    fs.writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
    return { t, file };
  });
  // An empty saved transcript finishes the pending message without starting an agent.
  fs.mkdirSync(path.join(dir, 'voice'), { recursive: true });
  for (const { t } of chats) fs.writeFileSync(path.join(dir, 'voice', t.id + '.json'), JSON.stringify({ state: 'empty' }));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(chats.map(({ t }) => t)));
  const store = await import('./store.ts');
  const { recover } = await import('./runner.ts');
  ctx.after(() => {
    store.flushTasks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const read = ctx.mock.method(fs, 'readFileSync');
  recover();
  const files = read.mock.calls.map((c) => c.arguments[0]);
  read.mock.restore();
  // Active/pending-ask chats are read once synchronously; idle and archived chats are not read synchronously during boot.
  assert.deepEqual(chats.map(({ file }) => files.filter((p) => p === file).length), [1, 1, 1, 0, 0]);
  assert.deepEqual(chats.map(({ t }) => !!store.getTask(t.id)?.asking), [true, true, true, false, false]);
  const states = () => chats.map(({ t }) => {
    const e = store.rawEvents(t.id).find((ev) => ev.kind === 'user');
    return e?.voice?.state;
  });
  await until('speech and idle card recovery', () => !!store.getTask('idle')?.asking && states()[0] === 'empty' && states()[3] === 'empty');
  assert.deepEqual(chats.map(({ t }) => !!store.getTask(t.id)?.asking), [true, true, true, true, false]);
  assert.deepEqual(states(), ['empty', 'pending', 'done', 'empty', 'pending']);
});

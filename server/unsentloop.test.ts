// notRead: after a crash, the person's messages no engine had go to the next turn: rows still Queued, and the turn's own
// message before its engine got it (Task.unsent, runner.ts engineGot; #2514, #8138, #8063, #7313), Dreamshift's own notes
// of the cut turn too (#7668).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-unsentloop-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'loop'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { notRead } = await import('./runner.ts');

const task = (text: string, sessionId: string) => {
  const t = store.createTask({ prompt: text, cwd: dir, model: 'm' });
  store.addEvent(t.id, { kind: 'user', by: 'person', mode: 'continue', text });
  return { id: t.id, sessionId };
};

test('a turn\'s own message its engine did not have yet waits through a crash', () => {
  const { id } = task('Count the files', 'loop-a');
  const ev = store.getEvents(id).at(-1)!;
  assert.deepEqual(notRead(store.getTask(id)!, []), []);
  store.updateTask(id, { unsent: [ev.id] });
  assert.deepEqual(notRead(store.getTask(id)!, []), [{ text: 'Count the files', evIds: [ev.id] }]);
});

test('a restart recovers only queued rows that no other list holds (#3719)', () => {
  const { id } = task('Run the tests', 'claude-session');
  const row = (text: string) => store.addEvent(id, { kind: 'user', by: 'person', mode: 'continue', text, queued: true });
  const lost = row('Keep the API');
  const kept = row('Run lint');
  store.updateTask(id, { unread: [{ text: 'Run lint', evIds: [kept.id] }] });
  assert.deepEqual(notRead(store.getTask(id)!, []), [{ text: 'Keep the API', evIds: [lost.id] }]);
});

test('Dreamshift\'s own note the cut turn did not read reaches the agent after a restart (#7668)', () => {
  const { id } = task('Run the tests', 'claude-session');
  const note = (text: string, more = {}) => store.addEvent(id, { kind: 'user', by: 'system', mode: 'continue', text, queued: true, ...more });
  store.patchEvent(id, note('A note an earlier turn left').id, { at: 0 });
  store.updateTask(id, { turnStartedAt: 1 });
  note('Continue where you stopped.', { resume: true });
  const split = note('The person split the docs off');
  assert.deepEqual(notRead(store.getTask(id)!, []), [{ text: 'The person split the docs off', evIds: [split.id] }]);
});

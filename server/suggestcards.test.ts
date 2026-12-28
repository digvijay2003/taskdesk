// A suggestion card of Dreamshift (a bug report offer, "Merge with …?") must not pull a task whose agent still works out
// of Working: it counts for Needs input only once the agent stops. A question card counts at once (Tim, 11.12.2026: many
// working tasks showed under Needs input).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-suggestcards-'));
const store = await import('./store.ts');
const { viewOf } = await import('./push.ts');

const card = (id: string, proposal?: object) => store.addEvent(id, { kind: 'ask', question: 'Q?', options: [], links: [], commands: [], ...(proposal ? { proposal } : {}) } as never);

test('a suggestion card keeps a working task in Working and counts once the agent stops', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  store.updateTask(t.id, { status: 'working', busy: true, pending: null });
  card(t.id, { kind: 'bug', report: 'br_1' });
  assert.equal(store.getTask(t.id)!.asking, false);
  assert.equal(viewOf(store.getTask(t.id)!), 'working');
  store.updateTask(t.id, { status: 'input', busy: false, pending: 'reply' });
  assert.equal(store.getTask(t.id)!.asking, true);
  assert.equal(viewOf(store.getTask(t.id)!), 'input');
  // the agent works again: back to Working
  store.updateTask(t.id, { status: 'working', busy: true, pending: null });
  assert.equal(viewOf(store.getTask(t.id)!), 'working');
});

test('a merge suggestion on a working task stays out of Needs input', () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
  store.updateTask(t.id, { status: 'working', busy: true, pending: null });
  card(t.id, { kind: 'merge', other: 'x' });
  assert.equal(viewOf(store.getTask(t.id)!), 'working');
});

test('a question card and a Mac command card count while the agent works', () => {
  for (const proposal of [undefined, { kind: 'mac' }]) {
    const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm' });
    store.updateTask(t.id, { status: 'working', busy: true, pending: null });
    card(t.id, proposal);
    assert.equal(store.getTask(t.id)!.asking, true);
    assert.equal(viewOf(store.getTask(t.id)!), 'input');
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneInInbox, inboxLoaded, stepFromLeft, upNext } from './inbox.ts';

test('up next: the task that waits longest, never the current one', () => {
  const tasks = [
    { id: 'a', title: 'A', updatedAt: 30 },
    { id: 'b', title: 'B', updatedAt: 10 },
    { id: 'c', title: 'C', updatedAt: 20 },
  ];
  assert.equal(upNext(tasks, null)?.id, 'b');
  assert.equal(upNext(tasks, 'b')?.id, 'c');
  assert.equal(upNext([tasks[0]], 'a'), null);
  assert.equal(upNext([], null), null);
});

test('J/K after a decision: on from the place the task left in Needs you, Working rows skipped', () => {
  // Before the reply: a b c (Needs you), x (Working). b got a reply and now sits in Working: a c x b.
  const list = [{ id: 'a' }, { id: 'c' }, { id: 'x' }, { id: 'b' }];
  const input = (t: { id: string }) => t.id === 'a' || t.id === 'c';
  assert.equal(stepFromLeft(list, 'b', 1, 1, input)?.id, 'c');
  assert.equal(stepFromLeft(list, 'b', 1, -1, input)?.id, 'a');
  // The last one in Needs you: J wraps to the first, K on the first wraps to the last.
  assert.equal(stepFromLeft(list, 'b', 2, 1, input)?.id, 'a');
  assert.equal(stepFromLeft(list, 'b', 0, -1, input)?.id, 'c');
  assert.equal(stepFromLeft(list, 'b', 0, 1, () => false), null);
});

test('next task skips a conversation\'s session whose conversation is done in the Inbox (#1597)', () => {
  const now = 1_000;
  const ids = doneInInbox([
    { task: 'done', state: 'done' },
    { task: 'fyi', state: 'fyi' },
    { task: 'snoozed', state: 'done', snoozeUntil: now + 1 },
    { state: 'done' },
  ], now);
  assert.deepEqual([...ids], ['done']);
  assert.equal(doneInInbox(undefined, now).size, 0);
});

test('the Inbox keeps only a real answer: {} from a body that was not JSON is dropped', () => {
  assert.equal(inboxLoaded({}), false);
  assert.equal(inboxLoaded({ sources: [], threads: [] }), true);
});

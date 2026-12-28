import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from './api.ts';
import { resetTasks, sameValue, setTasks, shareTasks, subscribeTasks, tasksNow } from './taskstore.ts';
import { getMe, setMe, subscribeMe } from './team.ts';
import { isServerMode, setMode, subscribeMode } from './mode.ts';

const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({ id, title: id, status: 'idle', createdAt: 1, updatedAt: 1, ...extra }) as Task;

test('sameValue: JSON values all the way down', () => {
  assert.ok(sameValue({ a: [1, { b: 'x' }], c: null }, { a: [1, { b: 'x' }], c: null }));
  assert.ok(!sameValue({ a: [1, { b: 'x' }] }, { a: [1, { b: 'y' }] }));
  assert.ok(!sameValue({ a: 1 }, { a: 1, b: undefined }));
  assert.ok(!sameValue([1, 2], { 0: 1, 1: 2 }));
  assert.ok(!sameValue(null, {}));
});

test('shareTasks: an equal task keeps its object, an equal list stays the same list', () => {
  const a = task('a');
  const b = task('b', { workflow: { jobs: [] } } as Partial<Task>);
  const prev = [a, b];
  // A full load: new objects with the same content.
  const loaded = [task('a'), task('b', { workflow: { jobs: [] } } as Partial<Task>)];
  assert.equal(shareTasks(prev, loaded), prev);
  // One task changed: only it is new, the other keeps its object.
  const next = shareTasks(prev, [task('a', { title: 'renamed' }), task('b', { workflow: { jobs: [] } } as Partial<Task>)]);
  assert.notEqual(next, prev);
  assert.equal(next[0].title, 'renamed');
  assert.equal(next[1], b);
  // A new order is a new list with the same objects.
  const swapped = shareTasks(prev, [task('b', { workflow: { jobs: [] } } as Partial<Task>), task('a')]);
  assert.notEqual(swapped, prev);
  assert.equal(swapped[0], b);
  assert.equal(swapped[1], a);
  // Removed and added tasks.
  assert.deepEqual(shareTasks(prev, [task('c')]).map((t) => t.id), ['c']);
  assert.equal(shareTasks(prev, [a]).length, 1);
});

test('setTasks: listeners hear only real changes, and each task keeps its object while equal', () => {
  resetTasks();
  let heard = 0;
  const off = subscribeTasks(() => heard++);
  setTasks([task('a'), task('b')]);
  assert.equal(heard, 1);
  const [a, b] = tasksNow();
  // The full load every minute, nothing changed: no one draws.
  setTasks([task('a'), task('b')]);
  assert.equal(heard, 1);
  // A live message of one task (App.tsx: the list with that task swapped).
  setTasks((list) => list.map((t) => (t.id === 'a' ? task('a', { busy: true }) : t)));
  assert.equal(heard, 2);
  assert.notEqual(tasksNow()[0], a);
  assert.equal(tasksNow()[1], b);
  // The same live message again (the service sends a task twice): nothing.
  setTasks((list) => list.map((t) => (t.id === 'a' ? task('a', { busy: true }) : t)));
  assert.equal(heard, 2);
  off();
  setTasks([]);
  assert.equal(heard, 2);
  resetTasks();
});

test('setMe and setMode tell their listeners only about a change', () => {
  let me = 0;
  const offMe = subscribeMe(() => me++);
  setMe({ person: 'alice', multiplayer: true, people: [{ id: 'alice', name: 'Alice', admin: true }] });
  setMe({ person: 'alice', multiplayer: true, people: [{ id: 'alice', name: 'Alice', admin: true }] });
  assert.equal(me, 1);
  assert.equal(getMe().person, 'alice');
  setMe(null);
  assert.equal(me, 2);
  offMe();

  let mode = 0;
  const offMode = subscribeMode(() => mode++);
  setMode('server', 'Box');
  setMode('server', 'Box');
  assert.equal(mode, 1);
  assert.ok(isServerMode());
  setMode(undefined);
  assert.equal(mode, 2);
  offMode();
});

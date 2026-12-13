import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromDisk, intern, keepOnly, listsKey, TaskFileCache, toDisk } from './taskfile.ts';

const list = () => [{ name: 'review', description: 'Review a PR' }, { name: 'init', description: 'Make CLAUDE.md' }];

test('the same list is one shared array', () => {
  const a = intern(list());
  const b = intern(list());
  assert.equal(a, b);
  assert.notEqual(intern([{ name: 'other' }]), a);
});

test('tasks.json names each list once and reads back the same tasks', () => {
  const tasks = [
    { id: 't1', commands: list() },
    { id: 't2', commands: list() },
    { id: 't3', commands: [{ name: 'x' }] },
    { id: 't4' },
    { id: 't5', commands: [] },
  ];
  const disk = toDisk(tasks);
  assert.equal(Object.keys(disk.commands).length, 2);
  assert.ok(disk.tasks.every((t) => !('commands' in t) || (t as { commands: unknown[] }).commands.length === 0));
  assert.equal((disk.tasks[0] as { commandsRef?: string }).commandsRef, (disk.tasks[1] as { commandsRef?: string }).commandsRef);
  assert.deepEqual(tasks[0].commands, list(), 'the tasks in memory keep their lists');
  const back = fromDisk(JSON.parse(JSON.stringify(disk.tasks)), JSON.parse(JSON.stringify(disk.commands)));
  assert.deepEqual(back, JSON.parse(JSON.stringify(tasks)));
  assert.equal(back[0].commands, back[1].commands, 'read back as one shared array');
});

test('an older tasks.json with lists inline still loads, and a missing list leaves none', () => {
  const back = fromDisk([{ id: 'a', commands: list() }, { id: 'b', commandsRef: 'gone' }] as { id: string; commands?: unknown[]; commandsRef?: string }[], {});
  assert.deepEqual(back[0].commands, list());
  assert.equal(back[1].commands, undefined);
  assert.equal('commandsRef' in back[1], false);
});

test('when task-commands.json could not be parsed (null), fromDisk keeps commandsRef intact', () => {
  const back = fromDisk([{ id: 'a', commandsRef: 'keepme' }] as { id: string; commands?: unknown[]; commandsRef?: string }[], null);
  assert.equal(back[0].commands, undefined);
  assert.equal(back[0].commandsRef, 'keepme');
});

test('the lists file is written again only when the set of lists changes', () => {
  const one = toDisk([{ id: 'a', commands: list() }]).commands;
  const same = toDisk([{ id: 'a', commands: list() }, { id: 'b', commands: list() }]).commands;
  assert.equal(listsKey(one), listsKey(same));
  assert.notEqual(listsKey(one), listsKey(toDisk([{ id: 'a', commands: [{ name: 'new' }] }]).commands));
});

test('a list forgotten while unused works again when a task uses it', () => {
  const a = intern([{ name: 'old' }]);
  keepOnly({});
  const disk = toDisk([{ id: 'a', commands: a }]);
  const ref = (disk.tasks[0] as unknown as { commandsRef: string }).commandsRef;
  assert.deepEqual(disk.commands[ref], [{ name: 'old' }]);
});

test('TaskFileCache: only changed tasks are stringified, the bytes equal a full write', () => {
  type T = { id: string; n: number; commands?: unknown[] };
  const cache = new TaskFileCache<T>(1_000_000); // checks one task in turn per write
  const tasks: T[] = Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, n: i, ...(i % 3 ? {} : { commands: list() }) }));
  const full = () => JSON.stringify(toDisk(tasks).tasks);
  let b = cache.build(tasks);
  assert.equal(b.stringified, 50, 'the first write makes every task');
  assert.equal(b.data.toString(), full());
  assert.equal(Object.keys(b.commands).length, 1);
  b.done();
  tasks[20].n = 99;
  cache.changed('t20');
  b = cache.build(tasks);
  assert.equal(b.stringified, 2, 'the changed task and the one checked in turn');
  assert.equal(b.data.toString(), full());
  b.done();
  // A failed write (no done()) keeps the mark: the next build makes it again.
  tasks[30].n = 77;
  cache.changed('t30');
  cache.build(tasks);
  b = cache.build(tasks);
  assert.equal(b.stringified, 2);
  assert.equal(b.data.toString(), full());
  b.done();
  // A task removed from the list leaves the file; a new one comes in.
  tasks.splice(0, 1);
  cache.forget('t0');
  tasks.unshift({ id: 'new', n: -1 });
  cache.changed('new');
  b = cache.build(tasks);
  assert.equal(b.data.toString(), full());
  b.done();
  // all(): every task again.
  cache.all();
  b = cache.build(tasks);
  assert.equal(b.stringified, 50);
  b.done();
  // No tasks: an empty list, as JSON.stringify writes it.
  assert.equal(new TaskFileCache().build([]).data.toString(), '[]');
  // Text outside ASCII: the bytes are the full write's UTF-8.
  const wide = [{ id: 'u', title: 'Grüße 👋 \u2028' }];
  assert.equal(new TaskFileCache().build(wide).data.toString(), JSON.stringify(wide));
});

test('TaskFileCache: a change made past changed() is written within sweepWrites writes, and reported', () => {
  const missed: string[] = [];
  const cache = new TaskFileCache<{ id: string; n: number }>(10, (id) => missed.push(id));
  const tasks = Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, n: i }));
  const full = () => JSON.stringify(tasks);
  cache.build(tasks).done();
  tasks[37].n = 555; // no changed()
  let writes = 0;
  for (;;) {
    const b = cache.build(tasks);
    b.done();
    writes++;
    if (b.data.toString() === full()) break;
    assert.ok(writes < 10, 'caught within sweepWrites writes');
  }
  assert.deepEqual(missed, ['t37']);
  // Each write checks only its share (50 / 10), not every task.
  const b = cache.build(tasks);
  assert.equal(b.stringified, 5);
});

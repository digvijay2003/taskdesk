import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPriority, peekTop, priorityBack, priorityFirst, priorityFor, priorityLeft } from './priority.ts';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

test('a priority with an end stops being one after it', () => {
  assert.equal(isPriority({}), false);
  assert.equal(isPriority({ priority: null }), false);
  assert.equal(isPriority({ priority: { at: NOW, until: null } }, NOW + 1e9), true);
  assert.equal(isPriority({ priority: { at: NOW, until: NOW + MIN } }, NOW), true);
  assert.equal(isPriority({ priority: { at: NOW, until: NOW + MIN } }, NOW + MIN), false);
});

test('priorityFor: minutes or until turned off, capped at a week', () => {
  assert.deepEqual(priorityFor(undefined, NOW), { at: NOW, until: null });
  assert.deepEqual(priorityFor(0, NOW), { at: NOW, until: null });
  assert.deepEqual(priorityFor('60', NOW), { at: NOW, until: null });
  assert.deepEqual(priorityFor(60, NOW), { at: NOW, until: NOW + 60 * MIN });
  assert.equal(priorityFor(1e9, NOW).until, NOW + 7 * 24 * 60 * MIN);
});

test('priority tasks first, the rest keeps its order', () => {
  const list = [{ id: 'a' }, { id: 'b', priority: { at: NOW, until: null } }, { id: 'c' }, { id: 'd', priority: { at: NOW, until: NOW - 1 } }, { id: 'e', priority: { at: NOW, until: null } }];
  assert.deepEqual(priorityFirst(list, NOW).map((t) => t.id), ['b', 'e', 'a', 'c', 'd']);
});

test('time left', () => {
  assert.equal(priorityLeft({ priority: { at: NOW, until: null } }, NOW), null);
  assert.equal(priorityLeft({ priority: { at: NOW, until: NOW + 42 * MIN } }, NOW), '42 min');
  assert.equal(priorityLeft({ priority: { at: NOW, until: NOW + 125 * MIN } }, NOW), '2 h 5 min');
  assert.equal(priorityLeft({ priority: { at: NOW, until: NOW + 120 * MIN } }, NOW), '2 h');
});

import { rankFirst } from './priority.ts';
test('rankFirst: ranked tasks by rank, the rest keep their order, priority sort still wins on top', () => {
  const l = [{ id: 'a' }, { id: 'b', rank: 2 }, { id: 'c', rank: 1 }, { id: 'd' }];
  assert.deepEqual(rankFirst(l).map((t) => t.id), ['c', 'b', 'a', 'd']);
  const withPrio = priorityFirst([{ id: 'x', rank: 1 }, { id: 'p', priority: { at: 0, until: null } }]);
  assert.deepEqual(withPrio.map((t) => t.id), ['p', 'x']);
});

test('priorityBack: every case of web/priority.cases.json (the phones run the same)', () => {
  const file = JSON.parse(readFileSync(new URL('./priority.cases.json', import.meta.url), 'utf8'));
  assert.ok(file.cases.length >= 5);
  for (const c of file.cases) assert.deepEqual(priorityBack(c.before, file.now), c.back, c.name);
});

test('peekTop: every pop-up case of web/priority.cases.json (the phones run the same)', () => {
  const file = JSON.parse(readFileSync(new URL('./priority.cases.json', import.meta.url), 'utf8'));
  assert.ok(file.popup.length >= 5);
  for (const c of file.popup) {
    const shows = peekTop<string>(c.waiting, (id) => id, c.answering);
    assert.equal(shows, c.shows, c.name);
    assert.deepEqual(c.waiting.slice(0, Math.max(0, c.waiting.indexOf(shows))), c.left, c.name);
  }
});

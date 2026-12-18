import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatOf, endSync, finishSync, hasChat, liveEvent, loadedChats, resetChats, setChat, startSync, updateChat, withLiveEvent } from './eventstore.ts';
import type { ChatEvent } from './api.ts';

const ev = (id: string, text = id): ChatEvent => ({ id, at: 1, kind: 'assistant', text });

test('a live event: new at the end, changed in place, hidden out', () => {
  const a = ev('a');
  const b = ev('b');
  const list = [a, b];
  assert.deepEqual(withLiveEvent(list, ev('c')).map((e) => e.id), ['a', 'b', 'c']);
  const b2 = ev('b', 'changed');
  const changed = withLiveEvent(list, b2);
  assert.equal(changed[1], b2);
  assert.equal(changed[0], a, 'the others stay the same objects');
  assert.deepEqual(withLiveEvent(list, { ...a, hidden: 'rewound' }).map((e) => e.id), ['b']);
  assert.equal(withLiveEvent(list, { ...ev('x'), hidden: 'cancelled' }), list, 'hiding one it does not have changes nothing');
});

test('a live event only reaches a loaded chat', () => {
  resetChats();
  liveEvent('t1', ev('a'));
  assert.equal(hasChat('t1'), false);
  setChat('t1', []);
  liveEvent('t1', ev('a'));
  assert.deepEqual(chatOf('t1')?.map((e) => e.id), ['a']);
  assert.deepEqual(loadedChats(), ['t1']);
});

test('the same list changes nothing', () => {
  resetChats();
  const list = [ev('a')];
  setChat('t2', list);
  updateChat('t2', (l) => l);
  assert.equal(chatOf('t2'), list);
  updateChat('t2', () => undefined);
  assert.equal(hasChat('t2'), false);
});

test('after a reconnect, live events that come before the answer stay below the missed ones', () => {
  resetChats();
  setChat('t', [ev('a'), ev('b')]);
  const sync = startSync('t', 'p.2');
  liveEvent('t', ev('e'), 'p.5'); // in the answer too
  liveEvent('t', ev('f'), 'p.6'); // newer than the answer
  assert.equal(finishSync('t', sync, { events: [ev('c'), ev('d'), ev('e')], removed: [], version: 'p.5' }), true);
  assert.deepEqual(chatOf('t')?.map((e) => e.id), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('an answer older than a live change never takes it back', () => {
  resetChats();
  setChat('t', [ev('card', 'open')]);
  const sync = startSync('t', 'p.1');
  liveEvent('t', ev('card', 'answered'), 'p.4');
  liveEvent('t', { ...ev('b'), hidden: 'cancelled' }, 'p.5'); // missed while away, hidden before the answer came
  finishSync('t', sync, { events: [ev('card', 'asked again'), ev('b')], removed: [], version: 'p.3' });
  assert.deepEqual(chatOf('t'), [ev('card', 'answered')]);
});

test('a second drop during a sync asks from where the first one did', () => {
  resetChats();
  setChat('t', [ev('a')]);
  const first = startSync('t', 'p.1');
  liveEvent('t', ev('c'), 'p.3');
  const second = startSync('t', 'p.3'); // the live event moved the chat's version past the missed `b`
  assert.equal(second.since, 'p.1');
  assert.equal(endSync('t', first), false, 'the first answer does not count any more');
  finishSync('t', second, { events: [ev('b'), ev('c'), ev('d')], removed: [], version: 'p.4' });
  assert.deepEqual(chatOf('t')?.map((e) => e.id), ['a', 'b', 'c', 'd']);
});

test('a live message hidden again before the answer does not keep the missed ones below', () => {
  resetChats();
  setChat('t', [ev('a')]);
  const sync = startSync('t', 'p.1');
  liveEvent('t', ev('c'), 'p.3');
  liveEvent('t', ev('d'), 'p.4'); // cancelled at p.5: the answer says so before its live event comes
  finishSync('t', sync, { events: [ev('b'), ev('c')], removed: ['d'], version: 'p.5' });
  assert.deepEqual(chatOf('t')?.map((e) => e.id), ['a', 'b', 'c']);
});

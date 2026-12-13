import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOUR_SCREEN_KEY, forgetFlow, keepFlow, savedFlow } from './tourresume.ts';
import type { Flow } from './setupflow.ts';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const flow: Flow = { at: 'access', history: ['hello', 'model', 'computer'], answers: { dev: false, computerUse: true } };

test('nothing kept: no flow', () => {
  assert.equal(savedFlow(mem()), null);
  assert.equal(savedFlow(null), null);
});

test('a restart goes on at the kept screen, with Back and the answers', () => {
  const s = mem();
  keepFlow(flow, s);
  assert.ok(s.m.get(TOUR_SCREEN_KEY));
  assert.deepEqual(savedFlow(s), flow);
});

test('an older app kept only the screen; a screen this wizard does not have is no flow', () => {
  const s = mem();
  s.m.set(TOUR_SCREEN_KEY, 'model');
  assert.deepEqual(savedFlow(s), { at: 'model', history: [], answers: {} });
  s.m.set(TOUR_SCREEN_KEY, 'sessions');
  assert.equal(savedFlow(s), null);
  // The gone install screen (L1) is dropped like any unknown one: in the history, and as the screen shown.
  s.m.set(TOUR_SCREEN_KEY, JSON.stringify({ at: 'hello', history: ['nope', 'install', 'where'], answers: {} }));
  assert.deepEqual(savedFlow(s)?.history, ['where']);
  s.m.set(TOUR_SCREEN_KEY, JSON.stringify({ at: 'install', history: ['where'], answers: {} }));
  assert.equal(savedFlow(s), null);
});

test('the end of the tour forgets it', () => {
  const s = mem();
  keepFlow(flow, s);
  forgetFlow(s);
  assert.equal(savedFlow(s), null);
});

test('broken storage never breaks the tour', () => {
  const bad = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
  keepFlow(flow, bad);
  forgetFlow(bad);
  assert.equal(savedFlow(bad), null);
});

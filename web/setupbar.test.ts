import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FITS, crowded } from './setupbar.ts';

const bar = { left: 20, right: 1260 };

test('levels go from the widest to the phases on their own row', () => {
  assert.deepEqual([...FITS], ['full', 'mark', 'compact', 'short', 'stack']);
});

test('phases with room on both sides fit', () => {
  assert.equal(crowded(bar, { left: 450, right: 830 }, { left: 92, right: 199 }, { left: 1185, right: 1260 }), false);
});

test('phases that reach the brand or the right group, or leave the bar, do not fit', () => {
  assert.equal(crowded(bar, { left: 205, right: 585 }, { left: 92, right: 199 }, null), true);
  assert.equal(crowded(bar, { left: 450, right: 1180 }, null, { left: 1185, right: 1260 }), true);
  assert.equal(crowded(bar, { left: 10, right: 400 }, null, null), true);
});

test('no phases: nothing to crowd', () => {
  assert.equal(crowded(bar, null, { left: 92, right: 199 }, null), false);
});

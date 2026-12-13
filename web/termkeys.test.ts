import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPasteKey } from './termkeys.ts';

const key = (k: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}, type = 'keydown') => ({
  type,
  key: k,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

test('Windows and Linux: Ctrl+V, Ctrl+Shift+V and Shift+Insert paste (#1827)', () => {
  assert.equal(isPasteKey(key('v', { ctrlKey: true }), false), true);
  assert.equal(isPasteKey(key('V', { ctrlKey: true, shiftKey: true }), false), true);
  assert.equal(isPasteKey(key('Insert', { shiftKey: true }), false), true);
});

test('other keys stay with the terminal', () => {
  assert.equal(isPasteKey(key('c', { ctrlKey: true }), false), false);
  assert.equal(isPasteKey(key('v'), false), false);
  assert.equal(isPasteKey(key('v', { ctrlKey: true, altKey: true }), false), false);
  assert.equal(isPasteKey(key('Insert'), false), false);
  assert.equal(isPasteKey(key('v', { ctrlKey: true }, 'keyup'), false), false);
});

test('the Mac: ⌘V pastes by itself, Ctrl+V stays ^V', () => {
  assert.equal(isPasteKey(key('v', { ctrlKey: true }), true), false);
  assert.equal(isPasteKey(key('v', { metaKey: true }), true), false);
});

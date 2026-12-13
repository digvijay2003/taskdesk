const test = require('node:test');
const assert = require('node:assert/strict');
const { keyLabel } = require('./dictation.cjs');

test('keyLabel: built-in keys, function keys, HID specs, and unknown specs', () => {
  assert.equal(keyLabel('fn'), 'None');
  assert.equal(keyLabel('key:61'), 'Right Option (⌥)');
  assert.equal(keyLabel('key:54'), 'Right Command (⌘)');
  assert.equal(keyLabel('key:62'), 'Right Control (⌃)');
  assert.equal(keyLabel('key:105'), 'F13');
  assert.equal(keyLabel('key:90'), 'F20');
  assert.equal(keyLabel('hidpp:259'), 'Dictation key 🎤 (Logitech)');
  assert.equal(keyLabel('hid:42'), 'Special key (42)');
  assert.equal(keyLabel('key:999'), 'key:999');
  assert.equal(keyLabel('custom-spec'), 'custom-spec');
});

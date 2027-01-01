const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const port = require('./clip.cjs');

// Text around the limits: plain letters, an emoji (two UTF-16 units) at and across the cut, a cut at 0 and 1, and
// clusters of several code points (a family joined by ZWJ, two flags, a skin tone, an accent, CR LF).
const TEXTS = ['', 'a', 'short', 'hello world', 'one two  three', 'ab\u{1F600}c', 'abcd🚀efg', `x🚀${'y'.repeat(8)}`, '🚀🚀🚀', 'done 🚀',
  '👨\u200d👩\u200d👧 family', '🇩🇪🇫🇷 flags', '👍🏽ok', 'cafe\u0301 au lait', 'a\r\nb'];
const SIZES = [0, 1, 2, 3, 4, 5, 6, 9, 50];

test('the desktop app cuts text as the kit does (kit/lib/clip.mjs)', async () => {
  const kit = await import(pathToFileURL(path.join(__dirname, '..', 'kit', 'lib', 'clip.mjs')).href);
  for (const fn of ['clip', 'clipEnd', 'clipDots']) {
    for (const s of TEXTS) for (const n of SIZES) assert.equal(port[fn](s, n), kit[fn](s, n), `${fn}(${JSON.stringify(s)}, ${n})`);
  }
});

test('clip, clipEnd and clipDots never cut through a family, a flag or a skin tone', () => {
  assert.equal(port.clip('👨\u200d👩\u200d👧 family', 3), '');
  assert.equal(port.clipDots('🇩🇪🇫🇷 flags', 4), '…');
  assert.equal(port.clipDots('🇩🇪🇫🇷 flags', 6), '🇩🇪…');
  assert.equal(port.clip('👍🏽ok', 3), '');
  assert.equal(port.clipEnd('👨\u200d👩\u200d👧 family', 13), ' family');
});

test('clip, clipEnd and clipDots never leave half an emoji', () => {
  assert.equal(port.clip('ab\u{1F600}c', 3), 'ab');
  assert.equal(port.clip('ab\u{1F600}c', 4), 'ab\u{1F600}');
  assert.equal(port.clipEnd(`x🚀${'y'.repeat(8)}`, 9), 'y'.repeat(8));
  assert.equal(port.clipDots('abcd🚀efg', 6), 'abcd…');
  assert.equal(port.clipDots('hello', 5), 'hello');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clip, clipDots, clipEnd } from './clip.ts';

test('clip never cuts an emoji in half', () => {
  assert.equal(clip('ab\u{1F600}c', 3), 'ab');
  assert.equal(clip('ab\u{1F600}c', 4), 'ab\u{1F600}');
  assert.equal(clip('short', 10), 'short');
});

test('clipEnd keeps whole emojis at the cut', () => {
  const out = `${'x'.repeat(10)}🚀${'y'.repeat(1499)}`;
  assert.equal(clipEnd(out, 1500), 'y'.repeat(1499));
  assert.equal(clipEnd(`x🚀${'y'.repeat(1498)}`, 1500), `🚀${'y'.repeat(1498)}`);
  assert.equal(clipEnd('done 🚀', 1500), 'done 🚀');
  assert.equal(clipEnd('', 1500), '');
  assert.equal(clipEnd('abc', 0), '');
});

test('clipDots: at most max characters, "…" last when cut, never half an emoji', () => {
  assert.equal(clipDots('hello', 5), 'hello');
  assert.equal(clipDots('hello world', 6), 'hello…');
  assert.equal(clipDots('abcd🚀efg', 6), 'abcd…');
  assert.equal(clipDots('🚀🚀🚀', 4), '🚀…');
  assert.equal(clipDots('hello world', 7), 'hello…');
});

// One character a person sees can be several code points: a family joined by ZWJ, a flag (two regional indicators),
// an emoji with a skin tone, a letter with a combining accent, CR LF.
const CLUSTERS = ['👨\u200d👩\u200d👧 family', '🇩🇪🇫🇷 flags', '👍🏽ok', 'cafe\u0301 au lait', 'a\r\nb', `${'x'.repeat(300)}🇩🇪🇫🇷${'漢'.repeat(300)}`];
const boundaries = (s: string) => new Set([...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].map((g) => g.index).concat(s.length));

test('clip, clipEnd and clipDots cut only between whole clusters', () => {
  assert.equal(clip('👨\u200d👩\u200d👧 family', 3), '');
  assert.equal(clip('👨\u200d👩\u200d👧 family', 8), '👨\u200d👩\u200d👧');
  assert.equal(clipDots('🇩🇪🇫🇷 flags', 4), '…');
  assert.equal(clipDots('🇩🇪🇫🇷 flags', 6), '🇩🇪…');
  assert.equal(clip('👍🏽ok', 3), '');
  assert.equal(clip('👍🏽ok', 4), '👍🏽');
  assert.equal(clip('cafe\u0301', 4), 'caf');
  for (const s of CLUSTERS) {
    const ok = boundaries(s);
    for (let n = 0; n <= s.length + 1; n++) {
      const head = clip(s, n);
      assert.ok(head.length <= n && ok.has(head.length) && s.startsWith(head), `clip(${JSON.stringify(s)}, ${n})`);
      const tail = clipEnd(s, n);
      assert.ok(tail.length <= n && ok.has(s.length - tail.length) && s.endsWith(tail), `clipEnd(${JSON.stringify(s)}, ${n})`);
      const dots = clipDots(s, n);
      assert.ok(dots.length <= Math.max(n, 1), `clipDots(${JSON.stringify(s)}, ${n})`);
    }
  }
});

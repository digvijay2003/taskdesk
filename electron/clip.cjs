// The desktop app's text cuts: the CommonJS port of kit/lib/clip.mjs (the app ships only electron/; the phone apps'
// Create my server bundle carries this file too, scripts/phonesetup-bundle.mjs). electron/clip.test.cjs checks that
// both give the same answers. A text cut by UTF-16 units in electron/ uses it instead of slice. Cuts land on grapheme
// cluster boundaries (Intl.Segmenter, in Electron and both phones' web views), so no emoji is cut through.

const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
// How far a cut looks around itself for the clusters next to it. A cluster or a run of flags longer than this (never
// in real text) may be cut at the window's edge, never through a surrogate pair.
const WINDOW = 256;

const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;

/** Whether `i` is a boundary without asking the segmenter: the ends, or between two characters below U+0300 (Latin,
 *  digits, punctuation, controls; none of them joins a cluster) other than CR LF. */
function sure(s, i) {
  if (i <= 0 || i >= s.length) return true;
  const a = s.charCodeAt(i - 1);
  const b = s.charCodeAt(i);
  return a < 0x300 && b < 0x300 && !(a === 13 && b === 10);
}

/** The grapheme boundary nearest to `i` in `s`: at or before it (`up` false), or at or after it (`up` true). */
function boundary(s, i, up) {
  if (sure(s, i)) return Math.max(0, Math.min(i, s.length));
  if (!SEG) return isHigh(s.charCodeAt(i - 1)) && isLow(s.charCodeAt(i)) ? i + (up ? 1 : -1) : i;
  let from = i - 1;
  while (from > 0 && from > i - WINDOW && !sure(s, from)) from--;
  // A boundary depends on the text before it and the one character after it.
  let to = up ? i + 1 : Math.min(s.length, i + 2);
  if (up) while (to < s.length && to < i + WINDOW && !sure(s, to)) to++;
  let before = from;
  for (const { index } of SEG.segment(s.slice(from, to))) {
    const at = from + index;
    if (at >= i) return up ? at : at === i ? i : before;
    before = at;
  }
  return up ? to : before;
}

/** The first `n` UTF-16 units of `s` at most, ending on a grapheme boundary (so maybe fewer). */
function clip(s, n) {
  if (s.length <= n) return s;
  return s.slice(0, n > 0 ? boundary(s, n, false) : 0);
}

/** The last `n` UTF-16 units of `s` at most ('' for 0), starting on a grapheme boundary. Output, stderr and log tails. */
const clipEnd = (s, n) => (n <= 0 ? '' : s.length <= n ? s : s.slice(boundary(s, s.length - n, true)));

/** `s` cut to at most `n` units with "…" as the last one when it was longer (no space left before the "…"). */
const clipDots = (s, n) => (s.length <= n ? s : `${clip(s, n - 1).trimEnd()}…`);

module.exports = { clip, clipEnd, clipDots };

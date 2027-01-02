// How Dreamshift folds text to compare it: case, accents, compatibility forms and a few letters spelled out, with the
// way back to the original offsets. The one rule for every search (web/search.ts and its cases web/search.cases.json,
// ported to ios/Dreamshift/SearchMatch.swift and SearchMatch.kt: change the three together), the memory search
// (memstore.mjs) and the overlap of chat titles (server/overlap.ts). Names → ids and slugs use asciiFold in letters.mjs
// instead (ASCII only). Pure, no dependencies. Offsets are UTF-16 units.

/** Letters that do not come apart under NFD, the final sigma, the apostrophes ’/‘ (what phone/Uzbek keyboards type)
 *  and ʼ/ʻ (Uzbek oʻ/gʻ), the Kazakh and Uzbek Cyrillic letters that a Russian keyboard does not have (қ as к, ұ and
 *  ү as у, һ and ҳ as х; not і, as Ukrainian has і and и), the Ukrainian ґ, which many people write as г,
 *  the Lao and Thai letters that keyboards also type as two (ຳ ໜ ໝ ำ), and the Arabic-script letters that Arabic,
 *  Persian and Urdu keyboards type differently (Persian ی and Arabic ى as Arabic ي, Persian ک as Arabic ك, ة and Urdu
 *  ہ and ۃ as ه). Both cases of a letter, so the order with lower case does not matter. */
const SPECIAL = {
  ß: 'ss', ẞ: 'ss', æ: 'ae', Æ: 'ae', œ: 'oe', Œ: 'oe', ø: 'o', Ø: 'o', ł: 'l', Ł: 'l',
  đ: 'd', Đ: 'd', ð: 'd', Ð: 'd', þ: 'th', Þ: 'th', ı: 'i', İ: 'i', ς: 'σ',
  '’': "'", '‘': "'", 'ʼ': "'", 'ʻ': "'",
  ә: 'а', Ә: 'а', ғ: 'г', Ғ: 'г', қ: 'к', Қ: 'к', ң: 'н', Ң: 'н', ө: 'о', Ө: 'о',
  ұ: 'у', Ұ: 'у', ү: 'у', Ү: 'у', һ: 'х', Һ: 'х', ҳ: 'х', Ҳ: 'х', ґ: 'г', Ґ: 'г',
  '\u0eb3': '\u0ecd\u0eb2', '\u0edc': '\u0eab\u0e99', '\u0edd': '\u0eab\u0ea1', '\u0e33': '\u0e4d\u0e32',
  '\u06cc': '\u064a', '\u0649': '\u064a', '\u06a9': '\u0643', '\u0629': '\u0647',
  '\u06c1': '\u0647', '\u06c3': '\u0647',
}

/** Lao and Thai "am" with a tone mark (ນ້ຳ, น้ำ): the ring and the tone look the same in either order; the tone first. */
const toneFirst = (s) => s.replace(/([\u0e4d\u0ecd])([\u0e48-\u0e4b\u0ec8-\u0ecb])(?=[\u0e32\u0eb2])/g, '$2$1')

/** The combining accents NFD splits off Latin, Greek and Cyrillic letters (U+0300–U+036F), and the Arabic vowel and
 *  hamza marks (U+064B–U+065F, U+0670), which most Arabic and Persian text leaves out (مُحَمَّد as محمد, أ as ا). Only
 *  these are dropped: the kana's voicing marks and other scripts' signs change the letter, so they stay. */
const isAccent = (u) => (u >= 0x300 && u <= 0x36f) || (u >= 0x64b && u <= 0x65f) || u === 0x670

/** A vowel sign or voicing mark, not an accent that is dropped anyway. */
const SIGN = /(?![\u0300-\u036f\u064b-\u065f\u0670])\p{M}/u
/** `piece` and the sign after it as the one letter NFC makes of them (ে + া as ো, カ + ゛ as ガ), or null when they stay
 *  two: some keyboards and file systems write such a letter as two characters. */
function joined(piece, sign) {
  if (!sign || !SIGN.test(sign)) return null
  const one = (piece + sign).normalize('NFC')
  return one.length === String.fromCodePoint(one.codePointAt(0)).length ? one : null
}

/** Invisible format characters (Unicode Cf: the zero-width non-joiner and joiner, bidi marks, the soft hyphen) and
 *  the Arabic tatweel ـ, which only stretches a word: dropped in every script, so می‌خواهم finds میخواهم. */
const FORMAT = /\p{Cf}/u
const isInvisible = (ch, u) => u === 0x640 || FORMAT.test(ch)

const DIGIT = /\p{Nd}/u
/** The value of a decimal digit of any script (۴, ٢, ४ as 4, 2, 4). Unicode keeps every script's digits 0 to 9 in
 *  one run of code points, so the value is the distance from the run's start. */
function digitValue(u) {
  let zero = u
  while (zero > 0 && DIGIT.test(String.fromCodePoint(zero - 1))) zero--
  return String((u - zero) % 10)
}

/** Whitespace, the same list on every platform (JavaScript's \s and Kotlin's isWhitespace differ on no-break spaces). */
export function isSpace(u) {
  return u === 0x20 || (u >= 0x09 && u <= 0x0d) || u === 0x85 || u === 0xa0 || u === 0x1680 || (u >= 0x2000 && u <= 0x200a) ||
    u === 0x2028 || u === 0x2029 || u === 0x202f || u === 0x205f || u === 0x3000 || u === 0xfeff
}

/** One character (a code point, or a half-width katakana with its voicing mark) folded: compatibility forms as their
 *  plain letter (full-width ＡＢＣ１２３ as abc123, half-width ｶﾀｶﾅ as カタカナ, ﬁ as fi, ① as 1: NFKD/NFKC), accents
 *  off, invisible format characters dropped, digits of every script as ASCII digits, special letters spelled out,
 *  lower case. */
function foldChar(ch) {
  const sp = SPECIAL[ch]
  if (sp !== undefined) return sp
  const u = ch.codePointAt(0)
  if (isSpace(u)) return ' '
  if (isInvisible(ch, u)) return ''
  // Hangul compatibility jamo (ㄱ ㅏ, what a Korean keyboard types alone) stay: NFKC would make them conjoining jamo.
  if (u >= 0x3131 && u <= 0x318e) return ch
  const d = ch.normalize('NFKD')
  let bare = ''
  for (const c of d) if (!isAccent(c.codePointAt(0))) bare += c
  // Without an accent, the composed form: a kana keeps its voicing mark, a Hangul syllable its jamo.
  const base = bare.length === d.length ? ch.normalize('NFKC') : bare
  let out = ''
  for (const c of base) {
    const cu = c.codePointAt(0)
    out += SPECIAL[c] ?? (cu > 0x7f && DIGIT.test(c) ? digitValue(cu) : c.toLowerCase())
  }
  return out
}

/** `fold` with the way back to the original: the folded text and, for every UTF-16 unit of it, where its original
 *  character starts (`from`) and ends (`to`). A highlight in the folded text covers whole original characters (the
 *  "ss" of "ß" both point at the ß; an accent typed as its own character goes with the letter before it). */
export function foldMap(original, collapseSpaces = false) {
  const s = toneFirst(original)
  let text = ''
  const from = []
  const to = []
  for (let i = 0; i < s.length; ) {
    let cp = s.codePointAt(i)
    let end = i + (cp > 0xffff ? 2 : 1)
    // Unicode Hangul composition (L + V, then LV + T). Keep every original jamo in the highlight span.
    const next = s.charCodeAt(end)
    if (cp >= 0x1100 && cp <= 0x1112 && next >= 0x1161 && next <= 0x1175) {
      cp = 0xac00 + ((cp - 0x1100) * 21 + next - 0x1161) * 28
      end++
    }
    const trailing = s.charCodeAt(end)
    if (cp >= 0xac00 && cp <= 0xd7a3 && (cp - 0xac00) % 28 === 0 && trailing >= 0x11a8 && trailing <= 0x11c2) {
      cp += trailing - 0x11a7
      end++
    }
    // A half-width katakana and its half-width voicing mark (ｶﾞ, ﾊﾟ) are one letter (ガ, パ).
    const mark = s.charCodeAt(end)
    let piece = String.fromCodePoint(cp)
    if (cp >= 0xff66 && cp <= 0xff9d && (mark === 0xff9e || mark === 0xff9f)) {
      piece += s[end]
      end++
    }
    // A vowel sign or voicing mark typed as a character of its own, in any script (Sinhala ෝ is up to three).
    for (let one; end < s.length && (one = joined(piece, String.fromCodePoint(s.codePointAt(end)))); piece = one) {
      end += s.codePointAt(end) > 0xffff ? 2 : 1
    }
    const out = foldChar(piece)
    if (!out) {
      // A lone accent: it belongs to the letter before it.
      const last = from.length - 1
      for (let k = last; k >= 0 && from[k] === from[last]; k--) to[k] = end
    } else if (collapseSpaces && out === ' ' && text.endsWith(' ')) {
      to[to.length - 1] = end
    } else {
      for (let k = 0; k < out.length; k++) (from.push(i), to.push(end))
      text += out
    }
    i = end
  }
  return { text, from, to }
}

/** A modern vowel or trailing jamo can compose with the preceding character, a half-width voicing mark with the
 *  katakana before it, a vowel sign with the sign before it; use the same grouping as foldMap. */
const GROUPED = /[\u1161-\u1175\u11a8-\u11c2\uff9e\uff9f]|(?![\u0300-\u036f\u064b-\u065f\u0670])\p{M}/u
/** What `fold` changes beyond ASCII lower case: every character past ASCII, and the ASCII whitespace that is not a space. */
const SLOW = /[^\x00-\x7f]|[\t-\r]/gu

/** Case- and accent-insensitive form: NFKD without accents (full-width and half-width forms as their plain letter),
 *  the Kazakh and Uzbek Cyrillic letters ә→а, ғ→г, қ→к, ң→н, ө→о, ұ/ү→у, һ/ҳ→х, the Ukrainian ґ→г,
 *  ß→ss, æ→ae, œ→oe, ø→o, ł→l, đ/ð→d, þ→th, ı/İ→i, ’/‘/ʼ/ʻ→', digits of every script as 0–9, invisible format
 *  characters and the tatweel dropped, the Arabic-script pairs ی/ى→ي, ک→ك, ة/ہ/ۃ→ه, lower case, every whitespace a plain
 *  space. Compare only folded text with folded text. */
export const fold = (s) => (GROUPED.test(s) ? foldMap(s).text : toneFirst(s).replace(SLOW, foldChar).toLowerCase())


// Learning dictionary words from corrections, like Wispr Flow: when the person fixes a dictated word by hand (a name
// speech to text misspelled: "Acme Corp" → "AcmeCorp", "Meyerhof" → "Meyerhoff"), the fixed spelling goes into
// their speech dictionary (server/speech/prefs.ts), so the next dictation spells it right. Only fixes that look like a
// spelling: the new word is close to the old one and is a name or term (a capital inside the sentence, a digit or a
// mixed-case word); rewording ("gut" → "super") teaches nothing. Pure, tested in dictlearn.test.ts.

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’._-]*[\p{L}\p{N}]|[\p{L}\p{N}]/gu;
const words = (s: string) => s.match(WORD) ?? [];

/** Edit distance (Levenshtein), case-insensitive. */
function distance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}

/** A name or term: a capital after the first letter, a digit, or a capital word that is not at a sentence start. */
function termLike(w: string, sentenceStart: boolean): boolean {
  if (w.length < 3 || w.length > 40) return false;
  if (/\p{N}/u.test(w) && /\p{L}/u.test(w)) return true;
  if (/^.+\p{Lu}/u.test(w)) return true;
  return !sentenceStart && /^\p{Lu}/u.test(w);
}

/** Pairs of tokens that differ between `before` and `after`: runs replaced one for one, or several old tokens joined
 *  into one new one ("Acme Corp" → "AcmeCorp"). */
function replaced(a: string[], b: string[]): { old: string; now: string; at: number }[] {
  // Longest common subsequence of the tokens (texts are short: one dictation).
  const n = a.length;
  const m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: { old: string; now: string; at: number }[] = [];
  let i = 0;
  let j = 0;
  const flush = (ra: string[], rb: string[], at: number) => {
    if (!ra.length || !rb.length) return;
    if (ra.length === rb.length) ra.forEach((o, k) => out.push({ old: o, now: rb[k], at: at + k }));
    else if (rb.length === 1 && ra.length <= 3) out.push({ old: ra.join(''), now: rb[0], at });
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    const si = i;
    const sj = j;
    while ((i < n || j < m) && !(i < n && j < m && a[i] === b[j] && L[i][j] === L[i + 1][j + 1] + 1)) {
      if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) j++;
      else i++;
    }
    flush(a.slice(si, i), b.slice(sj, j), sj);
  }
  return out;
}

/** The words to learn when the dictated text `said` became `now` by the person's edits (at most 5). */
export function learnWords(said: string, now: string): string[] {
  const a = words(said);
  const b = words(now);
  if (!a.length || !b.length || said === now) return [];
  // A text the person mostly rewrote teaches nothing.
  if (Math.abs(a.length - b.length) > Math.max(3, a.length / 2)) return [];
  const starts = new Set<number>();
  let k = 0;
  for (const m of now.matchAll(WORD)) {
    // Not trimmed first: that would drop the new line itself, and a capital at the start of a line was learned.
    if (/(?:^|[.!?:\n])\s*$/.test(now.slice(0, m.index))) starts.add(k);
    k++;
  }
  const out: string[] = [];
  for (const r of replaced(a, b)) {
    if (r.old === r.now) continue;
    const d = distance(r.old, r.now);
    const close = d <= Math.max(1, Math.ceil(Math.max(r.old.length, r.now.length) * 0.4));
    if (!close || !termLike(r.now, starts.has(r.at))) continue;
    if (!out.includes(r.now)) out.push(r.now);
  }
  return out.slice(0, 5);
}

/** Watches an input/textarea after dictated text `said` was inserted at `at`: compares the dictated span when the
 *  person sends it (box empties), leaves the box, or 3 minutes pass, and calls `onLearn` with any fixed names/terms. */
export function watchDictationEdits(
  el: HTMLTextAreaElement | HTMLInputElement,
  at: number,
  said: string,
  onLearn: (learned: string[]) => void,
): () => void {
  const prefix = el.value.slice(0, at);
  const suffix = el.value.slice(at + said.length);
  let now = said;
  let stopped = false;
  const read = () => {
    const v = el.value;
    if (v.length >= prefix.length + suffix.length && v.startsWith(prefix) && v.endsWith(suffix)) {
      now = v.slice(prefix.length, v.length - suffix.length);
    }
  };
  const done = () => {
    if (stopped) return;
    stopped = true;
    el.removeEventListener('input', onInput);
    el.removeEventListener('blur', done);
    clearTimeout(timer);
    const learned = learnWords(said, now);
    if (learned.length) onLearn(learned);
  };
  const onInput = () => (el.value ? read() : done());
  const timer = setTimeout(done, 180_000);
  el.addEventListener('input', onInput);
  el.addEventListener('blur', done);
  return done;
}

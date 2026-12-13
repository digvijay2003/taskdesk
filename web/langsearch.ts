// The search of the "Add a language" picker in Settings › Voice (pure, tested in langsearch.test.ts).

export type LangRow = { code: string; /** in the app's language */ name: string; /** in the language itself */ native: string };

/** Lower case without accents, so "maori" finds "Māori" and "francais" finds "Français". */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** How well a row matches the query: 0 best, -1 no match. Code and name starts beat word starts beat a match inside (only from 3 letters, so "ma" does not find "German"). */
export function scoreLang(row: LangRow, query: string): number {
  const q = fold(query.trim());
  if (!q) return 0;
  const name = fold(row.name);
  const native = fold(row.native);
  if (row.code === q || name === q || native === q) return 0;
  if (name.startsWith(q)) return 1;
  if (native.startsWith(q)) return 2;
  const words = `${name} ${native}`.split(/[\s(),-]+/);
  if (words.some((w) => w.startsWith(q))) return 3;
  if (q.length >= 3 && (name.includes(q) || native.includes(q))) return 4;
  return -1;
}

/** The list to show. Empty query: the suggested languages first (in their order), then all the others A–Z.
 *  A query: one list, best matches first, then A–Z. */
export function langList(rows: readonly LangRow[], query: string, suggested: readonly string[]): { suggested: LangRow[]; rest: LangRow[] } {
  const az = (a: LangRow, b: LangRow) => a.name.localeCompare(b.name);
  if (!query.trim()) {
    const top = suggested.map((c) => rows.find((r) => r.code === c)).filter((r): r is LangRow => !!r);
    return { suggested: top, rest: rows.filter((r) => !suggested.includes(r.code)).sort(az) };
  }
  const hits = rows.map((r) => ({ r, s: scoreLang(r, query) })).filter((x) => x.s >= 0);
  hits.sort((a, b) => a.s - b.s || az(a.r, b.r));
  return { suggested: [], rest: hits.map((x) => x.r) };
}

/** The languages to suggest: the browser's own languages, then the most spoken ones; only offered ones, at most 6. */
export function suggestLangs(offered: readonly string[], browser: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of [...browser.map((l) => l.split("-")[0].toLowerCase()), "en", "de", "es", "fr", "it", "pt"]) {
    if (offered.includes(c) && !out.includes(c)) out.push(c);
    if (out.length === 6) break;
  }
  return out;
}

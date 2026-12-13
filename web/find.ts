// ⌘F in a task: find text in its chat. Pure parts (tested in find.test.ts); the bar is ChatFind.tsx.

/** The event App sends on ⌘F (or Ctrl+F) while a task is open. */
export const OPEN_FIND = "taskdesk:find";

/** Lower case with the same length, so offsets stay right: "İ" would become two characters. The Turkish İ and ı count
 *  as i, in every locale (toLocaleLowerCase makes "I" an "ı" in Turkish, and "file" would not find "FILE"). */
const fold = (s: string) => s.replace(/[İı]/g, "i").toLowerCase();

/** Where `query` occurs in `text`: start offsets, case-insensitive, no overlaps. An empty query finds nothing. */
export function matchesIn(text: string, query: string): number[] {
  const q = fold(query);
  if (!q.trim()) return [];
  const t = fold(text);
  const out: number[] = [];
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) out.push(i);
  return out;
}

/** The next match index after a step (↵ = +1, ⇧↵ = -1), wrapping around; -1 when there is none. */
export function stepMatch(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}

/** The counter text: "3 of 12", "No results", or nothing while the field is empty. */
export function findCount(current: number, count: number, query: string): string {
  if (!query.trim()) return "";
  if (count === 0) return "No results";
  return `${current + 1} of ${count}`;
}

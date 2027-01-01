// Pinned tasks (like Claude desktop's pinned sessions), each person's own: the `pin` action sets `Task.pins[person]`
// (person id, '' in single-user mode). The sidebar shows the viewer's pinned tasks in a Pinned group on top of every
// list but Archive, oldest pin first, and leaves them out below. Pure, tested in pins.test.ts.

export type Pinnable = { id: string; pins?: Record<string, number> | null; pinned?: number | null; owner?: string | null; status?: string };

/** When `who` pinned the task (0: not). The older one-for-all `pinned` counts as the owner's pin (single-user: '').
 *  COMPAT-UNTIL 2027-07-12: the `pinned` part, for servers before per-person pins. */
export function pinnedAt(t: Pinnable, who: string): number {
  const own = t.pins?.[who];
  if (own) return own;
  if (t.pinned && (t.owner ?? '') === who) return t.pinned;
  return 0;
}

/** Whether a task shows in `who`'s Pinned group (an archived task goes back to Archive, its pin kept for unarchive). */
export function isPinned(t: Pinnable, who: string): boolean {
  return pinnedAt(t, who) > 0 && t.status !== 'archived';
}

/** The task's pins after `who` pins (`on`) or unpins it at `now`; the older `pinned` moves to the owner first. */
export function pinsAfter(t: Pinnable, who: string, on: boolean, now: number): Record<string, number> {
  const pins: Record<string, number> = { ...(t.pins ?? {}) };
  const owner = t.owner ?? '';
  if (t.pinned && !pins[owner]) pins[owner] = t.pinned;
  if (on) pins[who] = pins[who] || now;
  else delete pins[who];
  return pins;
}

/** A tab's rows with `who`'s Pinned group on top: every task they pinned (from `all`, whatever its list), then the
 *  tab's other rows in their order. Archive shows as it is. */
export function withPins<T extends Pinnable>(rows: T[], all: T[], archive: boolean, who: string): T[] {
  if (archive) return rows;
  const pins = all.filter((t) => isPinned(t, who)).sort((a, b) => pinnedAt(a, who) - pinnedAt(b, who));
  if (!pins.length) return rows;
  return [...pins, ...rows.filter((t) => !isPinned(t, who))];
}

/** Head keys of the two groups the pins add (never a folder's or issue group's name). */
export const PINNED_HEAD = '\u0000pinned';
export const REST_HEAD = '\u0000rest';

/** The sidebar's sections with the Pinned group on top: `rows` already has the pins first (withPins); `sectionize`
 *  sorts the other rows as the person's sidebar setting says. Without pins (or in Archive) it is `sectionize` alone. */
export function pinSections<T extends Pinnable>(
  rows: T[],
  archive: boolean,
  who: string,
  sectionize: (rest: T[]) => { t: T; head: string | null }[],
): { t: T; head: string | null }[] {
  const pins = archive ? [] : rows.filter((t) => isPinned(t, who));
  if (!pins.length) return sectionize(rows);
  const rest = sectionize(rows.filter((t) => !isPinned(t, who)));
  if (rest.length && rest[0].head === null) rest[0] = { ...rest[0], head: REST_HEAD };
  return [...pins.map((t, i) => ({ t, head: i === 0 ? PINNED_HEAD : null })), ...rest];
}

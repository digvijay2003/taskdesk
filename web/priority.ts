// Priority tasks: a task the person must not miss (an agent that watches a meeting and brings them its questions).
// It is pinned at the top of its list, its cards drop in as a pop-up over other tasks (Peek.tsx) and push as
// time-sensitive (server/push.ts). Pure and shared with the server; the iPhone (TaskItem.isPriority) and Android
// (Priority.kt) have the same rule.

export type Priority = { at: number; until: number | null };
type HasPriority = { priority?: Priority | null };

/** Priority now: set and not past its end. */
export const isPriority = (t: HasPriority, now = Date.now()): boolean => !!t.priority && (t.priority.until == null || t.priority.until > now);

/** The value to store for "priority for `minutes`" (none or 0: until turned off). */
export function priorityFor(minutes: unknown, now = Date.now()): Priority {
  const m = typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 7 * 24 * 60) : 0;
  return { at: now, until: m ? now + Math.round(m * 60_000) : null };
}

/** The call that puts back the priority a task had before a change (Z, web/App.tsx): on again with the time it still
 *  has left, or off (none before, or its time ran out since). */
export function priorityBack(before: Priority | null | undefined, now = Date.now()): { on: boolean; minutes: number } {
  if (!before || (before.until != null && before.until <= now)) return { on: false, minutes: 0 };
  return { on: true, minutes: before.until == null ? 0 : Math.max(1, Math.ceil((before.until - now) / 60_000)) };
}

/** Priority tasks first, the order otherwise kept (a stable sort). */
export function priorityFirst<T extends HasPriority>(list: T[], now = Date.now()): T[] {
  return list
    .map((t, i) => ({ t, i, p: isPriority(t, now) ? 0 : 1 }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.t);
}

/** The pop-up's chat (Peek.tsx): the newest waiting one, but the one being answered (`held`, its key) stays while it waits. */
export function peekTop<T>(list: T[], key: (t: T) => string, held: string | null): T | null {
  return list.find((t) => key(t) === held) ?? list[0] ?? null;
}

/** Smart order (server/rank.ts): tasks with a rank first, by rank; the others keep their order (a stable sort). */
export function rankFirst<T extends { rank?: number | null }>(list: T[]): T[] {
  return list
    .map((t, i) => ({ t, i, r: t.rank ?? Infinity }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r < b.r ? -1 : 1))
    .map((x) => x.t);
}

/** "42 min", "2 h 5 min" left, or null without an end. */
export function priorityLeft(t: HasPriority, now = Date.now()): string | null {
  const until = t.priority?.until;
  if (until == null) return null;
  const m = Math.max(0, Math.ceil((until - now) / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** The choices of the priority menu (minutes; 0 = until turned off). */
export const PRIORITY_CHOICES: { label: string; minutes: number }[] = [
  { label: 'Until I turn it off', minutes: 0 }, // i18n-ignore (translated at render)
  { label: 'For 1 hour', minutes: 60 }, // i18n-ignore (translated at render)
  { label: 'For 2 hours', minutes: 120 }, // i18n-ignore (translated at render)
  { label: 'For 4 hours', minutes: 240 }, // i18n-ignore (translated at render)
];

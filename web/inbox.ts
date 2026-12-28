// The inbox flow (docs/cards.md §3): after a decision in a task, which task opens next. Pure, tested in inbox.test.ts.

/** The task in Needs you that waits longest (oldest updatedAt), never the current one; null when none is left. */
export function upNext<T extends { id: string; updatedAt: number }>(needsYou: T[], currentId: string | null): T | null {
  let best: T | null = null;
  for (const t of needsYou) if (t.id !== currentId && (!best || t.updatedAt < best.updatedAt)) best = t;
  return best;
}

/**
 * An Inbox conversation's session whose conversation is done in the Inbox (archived, not snoozed) has nothing for the
 * person while no card waits: it never opens as the next task (#1597). The ids of those sessions.
 */
export function doneInInbox(threads: readonly { task?: string; state: string; snoozeUntil?: number }[] | undefined, now = Date.now()): Set<string> {
  const ids = new Set<string>();
  for (const t of threads ?? []) if (t.task && t.state === "done" && !(t.snoozeUntil && t.snoozeUntil > now)) ids.add(t.task);
  return ids;
}

/**
 * A GET /api/inbox answer the Inbox can show: a body that was not JSON (the service restarting) reaches the app as {},
 * and keeping that crashed every page on `threads.length`.
 */
export function inboxLoaded(d: unknown): boolean {
  const x = d as { threads?: unknown; sources?: unknown } | null;
  return !!x && Array.isArray(x.threads) && Array.isArray(x.sources);
}

/**
 * J/K right after a decision in the Active list: the decided task moved down into Working, but J/K go on from the place
 * it left in Needs you, to the next (delta 1) or previous (-1) task that needs the person, wrapping around. `at` is the
 * index the decided task had in the list; the rows below it moved up by one. Null when none needs the person.
 */
export function stepFromLeft<T extends { id: string }>(list: T[], leftId: string, at: number, delta: number, needsYou: (t: T) => boolean): T | null {
  const rows = list.map((t, i) => ({ t, i })).filter(({ t }) => t.id !== leftId && needsYou(t));
  if (!rows.length) return null;
  if (delta > 0) return (rows.find(({ i }) => i >= at) ?? rows[0]).t;
  return ([...rows].reverse().find(({ i }) => i < at) ?? rows[rows.length - 1]).t;
}

// Unread tasks (a dot at the row's end, like an unread mail), each person's own: `Task.seen[person]` is when they last looked at the task,
// or -1 when they marked it unread. A task is unread while it has news (it came into its list after that) (a working task too). Tasks from before this existed count as read (UNREAD_FROM). Pure, tested in unread.test.ts.

export type Seeable = { seen?: Record<string, number> | null; viewAt?: number; updatedAt?: number; busy?: boolean; status?: string; channel?: string };

/** Tasks whose news is older than this were read before the feature existed. */
export const UNREAD_FROM = Date.UTC(2026, 11, 8, 15, 0, 0);

/** Whether `who` has not seen the task's latest news (the row's dot). */
export function isUnread(t: Seeable, who: string): boolean {
  if (t.status === 'archived' || t.channel) return false;
  const seen = t.seen?.[who];
  if (seen === -1) return true;
  return newsAt(t) > (seen ?? UNREAD_FROM);
}

/** When the task's latest news came (what `seen` is compared with). */
export const newsAt = (t: Seeable): number => t.viewAt ?? t.updatedAt ?? 0;

/** Whether a sidebar row shows its unread dot. The open task's row stays plain while its news shows (opening it reads it),
 *  but one the person marked unread right there (row menu) shows it at once, or the click would seem to do nothing. */
export function unreadRow(t: Seeable, who: string, selected: boolean): boolean {
  if (!isUnread(t, who)) return false;
  return !selected || t.seen?.[who] === -1;
}

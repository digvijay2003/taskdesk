// The Slack view of a conversation (docs/inbox.md, "Reading Slack"), kept in the page so a Slack conversation opens
// in its Slack look at once: a view read once is shown again right away (and read again behind when the
// conversation got new messages), and the conversations the person is likely to open next are read ahead (the top
// of the list, the row under the mouse, J/K's neighbours). One read per conversation at a time.
import type { SlackView } from "../kit/lib/slackview.mjs";
import { api } from "./api.ts";

type Brief = { id: string; messages: { id: string }[]; count?: number };
/** What a view was read for: the number of messages and the newest one (a new message reads it again). Pure. */
export const viewKey = (t: Brief): string => `${t.count ?? t.messages.length}|${t.messages.at(-1)?.id ?? ""}`;

const views = new Map<string, { key: string; v: SlackView }>();
const reading = new Map<string, Promise<SlackView | null>>();
const MAX = 60;

/** The view read last for this conversation (also one read before its newest message: better than none). */
export function cachedSlack(id: string): { view: SlackView; fresh: (t: Brief) => boolean } | null {
  const c = views.get(id);
  return c ? { view: c.v, fresh: (t) => c.key === viewKey(t) } : null;
}

/** Reads the view (once at a time per conversation) and keeps it. null when Slack could not be read. */
export function loadSlack(t: Brief, fresh = false): Promise<SlackView | null> {
  const key = viewKey(t);
  const c = views.get(t.id);
  if (!fresh && c?.key === key) return Promise.resolve(c.v);
  const was = reading.get(t.id);
  if (was && !fresh) return was;
  const p = api.inboxSlack(t.id, fresh).then(
    (r) => {
      if (!r.ok) return null;
      views.delete(t.id);
      views.set(t.id, { key, v: r });
      while (views.size > MAX) views.delete(views.keys().next().value as string);
      return r;
    },
    () => null,
  );
  reading.set(t.id, p);
  void p.finally(() => reading.get(t.id) === p && reading.delete(t.id));
  return p;
}

/** Reads ahead the ones not kept yet, a few at a time (each read is a handful of Slack calls). */
export function prefetchSlack(list: Brief[], max = 5): void {
  let n = 0;
  for (const t of list) {
    if (n >= max) break;
    const c = views.get(t.id);
    if (c?.key === viewKey(t) || reading.has(t.id)) continue;
    n++;
    void loadSlack(t);
  }
}

/** Changes a kept view in place (the person's own reaction), so it shows again as they left it. */
export function patchSlack(id: string, f: (v: SlackView) => SlackView): void {
  const c = views.get(id);
  if (c) views.set(id, { key: c.key, v: f(c.v) });
}

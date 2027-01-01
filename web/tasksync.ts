// Keeping the app's task list in step with the service (App.tsx). Live `task` messages over the WebSocket keep it
// current; a full load of `/api/tasks` puts it right again after a reconnect, every minute and when the window comes
// back. Without it, one load that failed (or a message that never came) left the list wrong until a restart of the
// app: tasks missing from Needs you, a finished task still under Working. Pure, tested in tasksync.test.ts.

import { clip } from '../shared/text/clip.ts';

type Synced = { id: string; createdAt: number; updatedAt: number; status?: string };

/** The title of a chat forked from `title`: at most `max` characters, ending in " (fork)", never split through an
 *  emoji. The marker stays visible even when the original title is long (a plain slice used to cut it off). */
export const forkedTitle = (title: string, max = 90): string => `${clip(title, max - ' (fork)'.length)} (fork)`;

/** Fields the list leaves out (server/tasklist.ts): the open task's session details. The whole task
 *  (GET /api/tasks/<id>) and the live `task` messages carry them. */
export const HEAVY = ['commands', 'mcp', 'subagents', 'relay', 'notes'] as const;

/** The loaded copy, with the session details of the live copy when the load (a slim list) has none. */
function keepHeavy<T extends Synced>(loaded: T, live: T | undefined): T {
  if (!live) return loaded;
  let out: T | null = null;
  for (const k of HEAVY) {
    if (k in loaded || !(k in live)) continue;
    out ??= { ...loaded };
    (out as Record<string, unknown>)[k] = (live as Record<string, unknown>)[k];
  }
  // A slim list cuts an archived task's prompt and brief (server/tasklist.ts ARCHIVED_TEXT); keep the full copy
  // when the task has not changed (same updatedAt).
  if (loaded.status === 'archived' && loaded.updatedAt === live.updatedAt) {
    const loadedRec = loaded as Record<string, unknown>;
    const liveRec = live as Record<string, unknown>;
    for (const k of ['prompt', 'brief'] as const) {
      if (typeof liveRec[k] === 'string' && typeof loadedRec[k] === 'string' && liveRec[k].length > loadedRec[k].length) {
        out ??= { ...loaded };
        (out as Record<string, unknown>)[k] = liveRec[k];
      }
    }
  }
  return out ?? loaded;
}

/**
 * The list after a full load that was asked for at `askedAt`. The loaded list wins, except where a live message
 * came while the load ran: a task changed after it (newer `updatedAt`) keeps the live copy, and a task created after
 * `askedAt` that the load does not have yet stays. `withArchive: false` (the list without the archive, which comes in
 * pages): archived tasks the app has stay, unless the load has them.
 */
export function mergeLoaded<T extends Synced>(live: T[], loaded: T[], askedAt: number, withArchive = true): T[] {
  const byId = new Map<string, T>();
  for (const t of live) if (!byId.has(t.id)) byId.set(t.id, t);
  const ids = new Set(loaded.map((t) => t.id));
  const seen = new Set<string>();
  const fresh: T[] = [];
  for (const t of live) {
    if (ids.has(t.id) || seen.has(t.id)) continue;
    if (t.createdAt >= askedAt || (!withArchive && t.status === 'archived')) {
      seen.add(t.id);
      fresh.push(t);
    }
  }
  const merged: T[] = [];
  for (const t of loaded) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const l = byId.get(t.id);
    merged.push(l && l.updatedAt > t.updatedAt ? l : keepHeavy(t, l));
  }
  return fresh.length ? [...fresh, ...merged] : merged;
}

/** Tasks loaded on their own (a page of the archive, one task): added, or put in place of an older copy. */
export function mergeSome<T extends Synced>(live: T[], got: T[]): T[] {
  if (!got.length) return live;
  const byId = new Map<string, T>();
  for (const g of got) if (!byId.has(g.id)) byId.set(g.id, g);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const t of live) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const g = byId.get(t.id);
    if (!g) {
      out.push(t);
      continue;
    }
    byId.delete(t.id);
    out.push(g.updatedAt >= t.updatedAt ? keepHeavy(g, t) : t);
  }
  return byId.size ? [...out, ...byId.values()] : out;
}

/** How long to wait before the next try of a full load that failed: 1 s, 2 s, 4 s … at most 30 s. */
export const loadRetryMs = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));

/** A full load while connected, also when no message was missed: cheap insurance against a lost one. */
export const RESYNC_MS = 60_000;

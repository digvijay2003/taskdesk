// The service's task list, outside React state (like web/eventstore.ts for the chats). It was a useState at the top of
// App.tsx, and every live `task` message, the full load every minute (tasksync.ts RESYNC_MS) and each page of the
// archive replaced it: new objects for every task, so every sidebar row and every memo drew again, also when nothing
// had changed. Here each change goes through `shareTasks`: a task equal to the copy the list has keeps that copy (the
// same object), and a list with nothing new stays the same list, so React's `memo` and `useSyncExternalStore` see that
// only the changed task changed and only what shows it draws again (desktop-smooth.md, "Task list and sidebar rows").
import { useRef, useSyncExternalStore } from "react";
import type { Task } from "./api.ts";

/** Whether two JSON values (what the service sends) are equal, all the way down. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  for (const k of ka) if (!(k in rb) || !sameValue(ra[k], rb[k])) return false;
  return true;
}

/**
 * `next` with the objects of `prev` wherever they are equal: a task that did not change stays the same object, and a
 * list with the same tasks in the same order is `prev` itself. Only new objects are compared (a task object is never
 * changed in place), so a live message of one task compares one task.
 */
export function shareTasks<T extends { id: string }>(prev: readonly T[], next: readonly T[]): T[] {
  if (prev === next) return next as T[];
  const byId = new Map<string, T>();
  for (const t of prev) if (!byId.has(t.id)) byId.set(t.id, t);
  let same = prev.length === next.length;
  const out = new Array<T>(next.length);
  for (let i = 0; i < next.length; i++) {
    const n = next[i];
    const p = byId.get(n.id);
    const keep = p !== undefined && (p === n || sameValue(p, n)) ? p : n;
    out[i] = keep;
    if (same && keep !== prev[i]) same = false;
  }
  return same ? (prev as T[]) : out;
}

let list: Task[] = [];
const subs = new Set<() => void>();

/** The task list now (for handlers and effects that must not draw again with it). */
export const tasksNow = (): Task[] => list;

/** Replaces the list, like a React state setter. Nothing new: no one hears about it. */
export function setTasks(next: Task[] | ((prev: Task[]) => Task[])): void {
  const shared = shareTasks(list, typeof next === "function" ? next(list) : next);
  if (shared === list) return;
  list = shared;
  for (const fn of [...subs]) fn();
}

/** Listens for changes of the list; returns the unsubscribe. */
export function subscribeTasks(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

/** The task list; draws again only when a task in it changed. */
export function useTaskList(): Task[] {
  return useSyncExternalStore(subscribeTasks, tasksNow);
}

/** For tests: an empty list and no listeners. */
export function resetTasks(): void {
  list = [];
  subs.clear();
}

/** A list derived from the tasks (App.tsx `tasks`: side chats rolled up, the fixed Bots named) with the objects of its
 *  last value wherever they are equal, so a row of a task that did not change gets the same object again. */
export function useSharedList<T extends { id: string }>(next: T[]): T[] {
  const last = useRef<T[]>([]);
  const out = shareTasks(last.current, next);
  last.current = out;
  return out;
}

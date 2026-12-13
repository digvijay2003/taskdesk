// How tasks.json is written. It is rewritten after every task change (a busy server: dozens of times a minute), so its
// size is the service's CPU: on one server 25 of its 29 MB were the sessions' slash-command lists (`Task.commands`,
// about 34 KB each), copied into 724 tasks although there were only 25 different lists. So a list is kept once: in
// memory every task with the same list shares one array (`intern`), and on disk tasks.json names it by its hash
// (`commandsRef`) while the lists are in task-commands.json, rewritten only when the set of lists changes. An older
// Taskdesk that reads this tasks.json only misses the lists until each task's next session reports them again.
// Pure, tested in taskfile.test.ts.

import crypto from 'node:crypto';

type WithCommands = { commands?: unknown[] | null; commandsRef?: string };

const byKey = new Map<string, unknown[]>();
const keyOf = new WeakMap<unknown[], string>();

/** The one shared array for this list (the same content gives the same array), and its hash. */
export function intern<T>(list: T[]): T[] {
  const known = keyOf.get(list);
  if (known) {
    const had = byKey.get(known);
    if (had) return had as T[];
    byKey.set(known, list); // forgotten by keepOnly while unused, in use again
    return list;
  }
  const key = crypto.createHash('sha1').update(JSON.stringify(list)).digest('base64url').slice(0, 16);
  const had = byKey.get(key);
  if (had) return had as T[];
  byKey.set(key, list);
  keyOf.set(list, key);
  return list;
}

/** One task as tasks.json has it: `commandsRef` instead of its list, and that list (null when it has none). */
export function taskToDisk<T extends WithCommands>(t: T): { task: T; ref: string | null; list: unknown[] | null } {
  if (!Array.isArray(t.commands) || !t.commands.length) return { task: t, ref: null, list: null };
  const shared = intern(t.commands);
  t.commands = shared; // a list set past updateTask is hashed once, not at every write
  const ref = keyOf.get(shared)!;
  const { commands: _, ...rest } = t;
  return { task: { ...rest, commandsRef: ref } as T, ref, list: shared };
}

/** What tasks.json and task-commands.json get: tasks with `commandsRef` instead of their list, and the lists in use. */
export function toDisk<T extends WithCommands>(tasks: T[]): { tasks: T[]; commands: Record<string, unknown[]> } {
  const commands: Record<string, unknown[]> = {};
  const out = tasks.map((t) => {
    const d = taskToDisk(t);
    if (d.ref) commands[d.ref] = d.list!;
    return d.task;
  });
  return { tasks: out, commands };
}

/** Tasks as read from disk: each `commandsRef` back to its (shared) list; a list kept inline (an older file) is shared too.
 *  When `commands` is null (task-commands.json was corrupt), keep `commandsRef` intact instead of dropping it. */
export function fromDisk<T extends WithCommands>(tasks: T[], commands: Record<string, unknown[]> | null): T[] {
  for (const t of tasks) {
    if (t.commandsRef) {
      if (!commands) continue;
      const list = commands[t.commandsRef];
      if (Array.isArray(list)) t.commands = intern(list);
      delete t.commandsRef;
    } else if (Array.isArray(t.commands) && t.commands.length) t.commands = intern(t.commands);
  }
  return tasks;
}

/** A key for the set of lists in use: task-commands.json is written only when it changes. */
export const listsKey = (commands: Record<string, unknown[]>) => Object.keys(commands).sort().join(',');

/** Forgets the lists no task uses any more (an old Claude Code version's), so memory does not grow over months. */
export function keepOnly(commands: Record<string, unknown[]>) {
  for (const key of [...byKey.keys()]) if (!(key in commands)) byKey.delete(key);
}

/** tasks.json kept as one JSON text per task (as UTF-8 bytes), so a write stringifies only the tasks that changed
 *  since the last one (a busy server rewrote 1600 tasks, about 15 ms, once a second for a handful of changed ones) and
 *  only copies the bytes of the rest. The file is byte for byte what `JSON.stringify(toDisk(tasks).tasks)` gives, so
 *  every reader (also an older Taskdesk after a rollback) reads it as before. `changed(id)` must be called for every
 *  change of a task; `all()` when that is not known (every task is stringified at the next write).
 *  As a net for a change made past the store, each write also stringifies a few more tasks in turn (all of them over
 *  `sweepWrites` writes, about a minute on a busy server, so no write stalls), writes their new text and reports the
 *  ones whose text differed without a `changed` (`onMissed`). */
export class TaskFileCache<T extends WithCommands & { id: string }> {
  private kept = new Map<string, { bytes: Buffer; ref: string | null; list: unknown[] | null }>();
  private dirty = new Set<string>();
  private everything = true;
  private cursor = 0;
  private sweepWrites: number;
  private onMissed: (id: string) => void;
  constructor(sweepWrites = 60, onMissed: (id: string) => void = () => {}) {
    this.sweepWrites = Math.max(1, sweepWrites);
    this.onMissed = onMissed;
  }
  changed(id: string) {
    this.dirty.add(id);
  }
  all() {
    this.everything = true;
  }
  forget(id: string) {
    this.kept.delete(id);
    this.dirty.delete(id);
  }
  /** The file's bytes and the lists in use. `done()` after they are on disk (a failed write keeps the marks). */
  build(tasks: T[]): { data: Buffer; commands: Record<string, unknown[]>; stringified: number; done: () => void } {
    const full = this.everything;
    const n = tasks.length;
    // The tasks this write checks again: [from, from + count) around the list.
    const count = full || !n ? 0 : Math.min(n, Math.ceil(n / this.sweepWrites));
    const from = n ? this.cursor % n : 0;
    const swept = (i: number) => count > 0 && (i - from + n) % n < count;
    const commands: Record<string, unknown[]> = {};
    const parts: Buffer[] = [OPEN];
    let size = 2; // [ and ]
    let stringified = 0;
    for (let i = 0; i < n; i++) {
      const t = tasks[i];
      const had = this.kept.get(t.id);
      let d = full || !had || this.dirty.has(t.id) || swept(i) ? undefined : had;
      if (!d) {
        const disk = taskToDisk(t);
        d = { bytes: Buffer.from(JSON.stringify(disk.task)), ref: disk.ref, list: disk.list };
        stringified++;
        if (!full && had && !this.dirty.has(t.id) && !had.bytes.equals(d.bytes)) this.onMissed(t.id);
        this.kept.set(t.id, d);
      }
      if (i) {
        parts.push(COMMA);
        size++;
      }
      parts.push(d.bytes);
      size += d.bytes.length;
      if (d.ref) commands[d.ref] = d.list!;
    }
    parts.push(CLOSE);
    // A task no longer in the list (deleteTask forgets it; this is the net) leaves the cache.
    if (full && this.kept.size > n) {
      const ids = new Set(tasks.map((t) => t.id));
      for (const id of this.kept.keys()) if (!ids.has(id)) this.kept.delete(id);
    }
    const marked = new Set(this.dirty);
    return {
      data: Buffer.concat(parts, size),
      commands,
      stringified,
      done: () => {
        for (const id of marked) this.dirty.delete(id);
        if (full) this.everything = false;
        this.cursor = from + count;
      },
    };
  }
}

const OPEN = Buffer.from('[');
const COMMA = Buffer.from(',');
const CLOSE = Buffer.from(']');

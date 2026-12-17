// The loaded chats, outside React state (like web/streamstore.ts). They were one state object in App, so a live event
// of any loaded task (30+ agents work at once on a server) drew the whole app again: the sidebar, every memo and the
// open chat, ~13 ms per event with a long chat open and ~50 ms once it had drawn many rows. Now a component subscribes
// to the chats it shows (`useChats`), and an event of another task draws nothing.
import { useCallback, useRef, useSyncExternalStore } from "react";
import type { ChatEvent, StackCard, StackSnapshot } from "./api.ts";
import { applyDelta, newerVersion } from "./chatload.ts";

const lists = new Map<string, ChatEvent[]>();
const subs = new Map<string, Set<() => void>>();
// A chat loaded only from its end (a page, server/store.ts eventsPage): how many older events the service still has,
// and where its loaded run starts (`from`, the `before` of the next older page).
export type Older = { older: number; from?: string };
const olders = new Map<string, Older>();

function notify(taskId: string) {
  for (const fn of [...(subs.get(taskId) ?? [])]) fn();
}

/** The service's events of a loaded chat (undefined: not loaded). */
export const chatOf = (taskId: string): ChatEvent[] | undefined => lists.get(taskId);
/** Whether a chat is loaded (also an empty one). */
export const hasChat = (taskId: string): boolean => lists.has(taskId);
/** The loaded chats. */
export const loadedChats = (): string[] => [...lists.keys()];

/** Replaces a chat (a load, a delta, a new task). The same list changes nothing. */
export function setChat(taskId: string, list: ChatEvent[]) {
  if (lists.get(taskId) === list) return;
  lists.set(taskId, list);
  notify(taskId);
}

/** Changes a chat with `fn` (it gets the list, undefined when not loaded; returning the same list changes nothing). */
export function updateChat(taskId: string, fn: (list: ChatEvent[] | undefined) => ChatEvent[] | undefined) {
  const before = lists.get(taskId);
  const next = fn(before);
  if (next === before) return;
  if (next) lists.set(taskId, next);
  else lists.delete(taskId);
  notify(taskId);
}

/** A chat leaves memory (a deleted task). */
export function dropChat(taskId: string) {
  olders.delete(taskId);
  syncs.delete(taskId);
  if (!lists.delete(taskId)) return;
  notify(taskId);
}

/** How much of a chat is not loaded yet (undefined: all of it is). */
export const olderOf = (taskId: string): Older | undefined => olders.get(taskId);
/** Sets what is not loaded yet (older 0: the whole chat is loaded). */
export function setOlder(taskId: string, o: Older | undefined) {
  const before = olders.get(taskId);
  const next = o && o.older > 0 ? o : undefined;
  if (before?.older === next?.older && before?.from === next?.from) return;
  if (next) olders.set(taskId, next);
  else olders.delete(taskId);
  notify(taskId);
}

/** The time a chat loaded in part starts at: a change of an event before it is not in the list (chatload.ts startOf). */
export function partStart(taskId: string): number | undefined {
  const from = olders.get(taskId)?.from;
  if (!from) return undefined;
  return lists.get(taskId)?.find((e) => e.id === from)?.at;
}

/** A live event (the WebSocket): new at the end, changed in place, hidden (rewound, cancelled) out. Only for a loaded
 *  chat: a chat not loaded gets it with its load. Pure apart from the list it returns. */
export function withLiveEvent(list: ChatEvent[], ev: ChatEvent): ChatEvent[] {
  let i = -1;
  // A live event is almost always new or one of the last: look from the end.
  for (let j = list.length - 1; j >= 0; j--) {
    if (list[j].id === ev.id) {
      i = j;
      break;
    }
  }
  if (ev.hidden) return i === -1 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
  if (i === -1) return [...list, ev];
  const next = list.slice();
  next[i] = ev;
  return next;
}

/** A chat's live event with the chat's version after it (`rev`). */
export function liveEvent(taskId: string, ev: ChatEvent, rev?: string) {
  const list = lists.get(taskId);
  if (!list) return;
  const sync = syncs.get(taskId);
  if (sync) sync.live.push({ ev, rev, added: !list.some((e) => e.id === ev.id) });
  updateChat(taskId, (list) => list && withLoadedEvent(list, ev, partStart(taskId)));
}

/** `withLiveEvent` for a chat loaded only from `start` on: a change of an older event it does not have (an old card
 *  answered) stays out. */
function withLoadedEvent(list: ChatEvent[], ev: ChatEvent, start: number | undefined): ChatEvent[] {
  if (start !== undefined && ev.at < start && !list.some((e) => e.id === ev.id)) return list;
  return withLiveEvent(list, ev);
}

// A chat that asks for what it missed (App.tsx syncChat, a reconnect) already gets live events again, and they often
// come before the answer. `live` keeps them, so the answer can go in where it belongs (finishSync).
export type Sync = { since: string; live: { ev: ChatEvent; rev?: string; /** new to the chat then, not a change of a row it had */ added: boolean }[] };
const syncs = new Map<string, Sync>();

/** A sync of a chat from `version` starts. One still under way (the connection dropped again) is replaced: the new one
 *  asks from where that one did, as live events moved the chat's version past what is still missing. */
export function startSync(taskId: string, version: string): Sync {
  const before = syncs.get(taskId);
  const sync = { since: before?.since ?? version, live: before?.live ?? [] };
  syncs.set(taskId, sync);
  return sync;
}

/** The sync ends without an answer to apply. False: it was replaced, its answer does not count. */
export function endSync(taskId: string, sync: Sync): boolean {
  return syncs.get(taskId) === sync && syncs.delete(taskId);
}

/** The sync's answer goes into the chat: what was missed first, then the live events newer than the answer again, so
 *  a missed message never lands below a newer one and an older state never replaces a live one. False: replaced. */
export function finishSync(taskId: string, sync: Sync, delta: { events: ChatEvent[]; removed: string[]; version?: string }): boolean {
  if (!endSync(taskId, sync)) return false;
  updateChat(taskId, (list) => {
    if (!list) return list;
    const start = partStart(taskId);
    const newer = sync.live.filter((l) => newerVersion(l.rev, delta.version));
    // The rows that came live at the chat's end go out and come in again, after the missed ones (one hidden since: only out).
    const again = new Set([...delta.events.map((e) => e.id), ...delta.removed, ...newer.map((l) => l.ev.id)]);
    const came = new Set(sync.live.filter((l) => l.added && again.has(l.ev.id)).map((l) => l.ev.id));
    let end = list.length;
    while (end && came.has(list[end - 1].id)) end--;
    const rest = end < list.length ? list.slice(0, end) : list;
    return newer.reduce((l, n) => withLoadedEvent(l, n.ev, start), applyDelta(rest, delta, start));
  });
  return true;
}

/** Applies an authoritative stack or card snapshot returned by `stack-pick` / `stack-undo` / `stack-ask` / `stack-close`
 *  directly into the loaded chat so there is zero gap between HTTP response and WebSocket delivery. */
export function patchStackEvent(taskId: string, stackId: string, patch: { stack?: StackSnapshot; card?: StackCard }) {
  if (!patch.stack && !patch.card) return;
  updateChat(taskId, (list) => {
    if (!list) return list;
    const i = list.findIndex((e) => e.id === stackId && e.kind === "stack");
    if (i < 0) return list;
    const cur = list[i];
    if (cur.kind !== "stack") return list;
    const nextCards = patch.stack
      ? patch.stack.cards
      : patch.card
        ? cur.cards.map((c) => (c.id === patch.card!.id ? patch.card! : c))
        : cur.cards;
    const nextClosed = patch.stack ? patch.stack.closed : cur.closed;
    const nextTitle = patch.stack?.title ?? cur.title;
    const nextEv: ChatEvent = { ...cur, title: nextTitle, cards: nextCards, ...(nextClosed ? { closed: nextClosed } : { closed: undefined }) };
    const next = list.slice();
    next[i] = nextEv;
    return next;
  });
}

function subscribe(ids: readonly string[], fn: () => void) {
  for (const id of ids) {
    let set = subs.get(id);
    if (!set) subs.set(id, (set = new Set()));
    set.add(fn);
  }
  return () => {
    for (const id of ids) {
      const set = subs.get(id);
      set?.delete(fn);
      if (set && !set.size) subs.delete(id);
    }
  };
}

/** The loaded chats of `ids` as one record (a chat not loaded is left out). It is the same object until one of these
 *  chats changes, so it can be a memo's dependency; changes of other chats draw nothing. */
export function useChats(ids: readonly string[]): Record<string, ChatEvent[]> {
  const key = ids.join(" ");
  const last = useRef<{ key: string; lists: (ChatEvent[] | undefined)[]; out: Record<string, ChatEvent[]> } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sub = useCallback((fn: () => void) => subscribe(key ? key.split(" ") : [], fn), [key]);
  const snap = useCallback(() => {
    const now = ids.map((id) => lists.get(id));
    const prev = last.current;
    if (prev && prev.key === key && prev.lists.length === now.length && prev.lists.every((l, i) => l === now[i])) return prev.out;
    const out: Record<string, ChatEvent[]> = {};
    ids.forEach((id, i) => {
      const l = now[i];
      if (l) out[id] = l;
    });
    last.current = { key, lists: now, out };
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useSyncExternalStore(sub, snap);
}

/** How many older events of a chat are not loaded (0: all are); draws again when it changes. */
export function useOlder(taskId: string | undefined): number {
  const sub = useCallback((fn: () => void) => subscribe(taskId ? [taskId] : [], fn), [taskId]);
  return useSyncExternalStore(sub, () => (taskId ? olders.get(taskId)?.older ?? 0 : 0));
}

/** For tests: forget every chat. */
export function resetChats() {
  lists.clear();
  olders.clear();
  syncs.clear();
}

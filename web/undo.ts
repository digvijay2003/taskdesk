// One undo history for the whole app (Tim, 07.12.2026): Z (and the toast's Undo) takes back the newest action, again
// and again, newest first, up to UNDO_MAX steps. Every action a person takes puts one step here: with its inverse, or
// with the reason it cannot be taken back (an agent already has the message, a key went to the server). Z on such a
// step says so ("Can't undo: …") and the next Z goes on with the step before it, so Z never silently does nothing.
//
// Pure apart from the shared `history` instance; tested in undo.test.ts.

import { chatWentOn, type ChatLike } from '../shared/items/chatwenton.ts';
import { t as tr } from './i18n.ts';
import { clipDots } from '../shared/text/clip.ts';

export const UNDO_MAX = 100;
/** The data an undo step changed, for a page that holds its own copy of it: it reloads once the step was taken back
 *  (`onUndone`, `useAfterUndo` in web/useAfterUndo.ts). Pages fed by the service's live events need none. */
export type UndoArea = "snippets" | "passwords" | "places" | "connectors" | "providers" | "favorites" | "voice" | "memory";

export type UndoStep = {
  /** What was done, in the person's words: "Archived “Fix login”". Shown as "Undone: …" or "Can't undo: …". */
  what: string;
  /** What it changed (UndoArea): the pages that show it reload after its undo ran. */
  area?: UndoArea;
  /** Takes the action back. A throw (or a rejected promise) shows as "Can't undo: what. <message>". */
  undo?: () => unknown;
  /** Set when the action cannot be taken back: why, in one short sentence. */
  cant?: string;
  /** Which step it is, for a page's own Undo of it (undoTopic): "memory:forget:<name>". */
  topic?: string;
  at: number;
};

export type History = {
  push(step: Omit<UndoStep, "at">): UndoStep;
  /** The newest step, taken off the history. */
  pop(): UndoStep | undefined;
  peek(): UndoStep | undefined;
  size(): number;
  /** Takes one step (or every step that matches) off without running it: a failed action, a task that is gone. */
  drop(which: UndoStep | ((s: UndoStep) => boolean)): void;
  clear(): void;
  list(): readonly UndoStep[];
};

export function makeHistory(max = UNDO_MAX, now: () => number = Date.now): History {
  let steps: UndoStep[] = [];
  return {
    push(step) {
      const s = { ...step, at: now() };
      steps = [...steps, s].slice(-max);
      return s;
    },
    pop: () => steps.pop(),
    peek: () => steps[steps.length - 1],
    size: () => steps.length,
    drop(which) {
      steps = steps.filter((s) => (typeof which === "function" ? !which(s) : s !== which));
    },
    clear() {
      steps = [];
    },
    list: () => steps,
  };
}

/** The app's one history. */
export const history = makeHistory();
const pending = new WeakSet<UndoStep>();

// While an undo runs (and inside quiet()), actions record nothing: taking a step back must not add a new step.
let muted = 0;
export function isMuted() {
  return muted > 0;
}
/** Runs fn without recording steps from its synchronous part (a call whose step the caller records itself). */
export function quiet<T>(fn: () => T): T {
  muted++;
  try {
    return fn();
  } finally {
    muted--;
  }
}

/** An action that can be taken back. Returns the step (to drop it when the action fails), or null while muted.
 *  `topic`: for undoTopic; `area`: the data it changes, when a page holds its own copy of it (UndoArea). */
export function record(what: string, undo: () => unknown, tag?: { topic?: string; area?: UndoArea }): UndoStep | null {
  if (muted) return null;
  return history.push({ what, undo, ...(tag?.topic ? { topic: tag.topic } : {}), ...(tag?.area ? { area: tag.area } : {}) });
}

const undoneSubs = new Set<(area: UndoArea) => void>();
/** The one signal after an undo step ran: `fn` runs once a step of `area` was taken back. Returns the unsubscribe. */
export function onUndone(area: UndoArea, fn: () => void): () => void {
  const f = (a: UndoArea) => a === area && fn();
  undoneSubs.add(f);
  return () => void undoneSubs.delete(f);
}

/** An action that cannot be taken back: Z says why instead of doing nothing. */
export function recordCant(what: string, why: string, topic?: string): UndoStep | null {
  if (muted) return null;
  return history.push({ what, cant: why, ...(topic ? { topic } : {}) });
}

/** Runs an action and records its step; the step goes again when the action fails (nothing happened to take back). */
export async function undoable<T>(what: string, run: () => Promise<T>, inverse: (result: T) => unknown): Promise<T> {
  let result: { v: T } | null = null;
  const step = record(what, () => {
    if (!result) throw new Error(tr("It has not finished yet."));
    return inverse(result.v);
  });
  if (step) pending.add(step);
  try {
    const v = await run();
    result = { v };
    return v;
  } catch (e) {
    if (step) history.drop(step);
    throw e;
  } finally {
    if (step) pending.delete(step);
  }
}

/** Keeps `step` in the history while `run` is still going: Z says it has not finished and leaves it for a later Z
 *  (as `undoable` does). For callers that record their own step (undoapi.ts withUndo). */
export function pendingWhile<T>(step: UndoStep | null, run: Promise<T>): Promise<T> {
  if (!step) return run;
  pending.add(step);
  return run.finally(() => pending.delete(step));
}

export type UndoOutcome = { ok: true; text: string } | { ok: false; text: string } | { ok: null; text: string };

/** Z: takes the newest step off and runs it. The text is what the toast says. */
export async function undoLast(h: History = history): Promise<UndoOutcome> {
  return runStep(h, h.peek());
}

/** A page's own Undo of one step (Settings › Memory's "Forgot … Undo"): the newest step with this topic, taken off and
 *  run like Z, so the history keeps no second step for it. */
export function undoTopic(topic: string, h: History = history): Promise<UndoOutcome> {
  return runStep(h, [...h.list()].reverse().find((s) => s.topic === topic));
}

async function runStep(h: History, step: UndoStep | undefined): Promise<UndoOutcome> {
  if (!step) return { ok: null, text: tr("Nothing to undo.") };
  if (pending.has(step)) {
    return { ok: false, text: tr("Can't undo: {what}. {why}", { what: step.what, why: tr("It has not finished yet.") }) };
  }
  h.drop(step);
  if (step.cant || !step.undo) return { ok: false, text: tr("Can't undo: {what}. {why}", { what: step.what, why: step.cant ?? "" }).trim() };
  muted++;
  let p: unknown;
  try {
    p = step.undo();
  } catch (e) {
    muted--;
    return { ok: false, text: tr("Can't undo: {what}. {why}", { what: step.what, why: (e as Error).message }) };
  }
  muted--;
  try {
    await p;
  } catch (e) {
    return { ok: false, text: tr("Can't undo: {what}. {why}", { what: step.what, why: (e as Error).message }) };
  }
  if (step.area) for (const f of [...undoneSubs]) f(step.area);
  return { ok: true, text: tr("Undone: {what}", { what: step.what }) };
}

/** A setting picked with the value it has already (each field the change sends is the same now): no call, no step.
 *  Missing values count as null, so a cap that is off equals one that was never set. */
export function samePick(now: Record<string, unknown> | null | undefined, next: Record<string, unknown>): boolean {
  return !!now && Object.entries(next).every(([k, v]) => (now[k] ?? null) === (v ?? null));
}

/** A short quote of a title for the toast: “Fix the login page”. */
export function quote(s: string | undefined | null, max = 40): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "it";
  return `“${clipDots(t, max)}”`;
}

/** What undoNewChat needs of the service: web/api.ts's calls (a test passes its own). */
export type NewChatCalls = {
  events(id: string): Promise<readonly ChatLike[]>;
  action(id: string, action: "undo-create"): Promise<unknown>;
};

export type RemoveChat = (id: string, call: () => Promise<void>) => Promise<void>;

/** Z on a chat just made (New chat, a fork, a hired Bot, a to-do handed to an agent, an agent that frees up the
 *  computer): deletes it while it has no work in it yet (`chatWentOn`, on the service's copy of the chat). The first
 *  check keeps a chat with work on screen. The server checks again before deleting it. */
export async function undoNewChat(id: string, calls: NewChatCalls, removeChat: RemoveChat): Promise<void> {
  if (chatWentOn(await calls.events(id))) throw new Error(tr("The chat has work in it now. Delete it from its menu."));
  await removeChat(id, async () => {
    await quiet(() => calls.action(id, "undo-create"));
  });
}

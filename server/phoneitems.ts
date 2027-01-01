// The chat page for a phone app that reads the typed item (`?item=2` on the phone's events route, server/mobile.ts):
// each event goes as its `item` plus the event fields the item does not carry, with no field twice. `?item=1` (the
// builds from iPhone 2579 and Android 574 until they sent `2`) gets the same, but keeps six small values on the event
// too (SHAPE_1_KEEPS), which those builds do not fill from the item. An app without the flag (every build before
// iPhone 2579 and Android 574) keeps the older shape, the event's fields with the item next to them (slimEvents), until
// issue #8671 removes it (the marker at the route in server/mobile.ts). The phone apps fill the older fields they
// still read from the item when the event leaves them out (iOS ItemFields.swift, Android ItemFields.kt), so every
// shape draws the same rows; shared/items/itemonly.cases.json holds the shapes of every kind of row, and all three run
// it.
//
// Runs on the phone's events as slimEvents made them (old shape, item next to it with its text), after the fold:
// foldEventsForWire reads the event's own text, act and tone.
import type { ChatItem } from '../shared/contracts/chatitem.gen.ts';

/** The query flag of an app that reads the item, and the shapes it names; the value is part of the route's ETag.
 *  `2` (the apps of today): every field once. `1` (iPhone 2579 and Android 574 up to the builds that send `2`): the
 *  same, except the six small values those builds do not fill from the item yet (`SHAPE_1_KEEPS`). */
export const ITEM_PARAM = 'item';
export const ITEM_SHAPE = '2';
// COMPAT-UNTIL 2027-07-06: phone builds that send item=1 (iPhone 2579 and up, Android 574 and up, before item=2)
export const ITEM_SHAPE_1 = '1';
export type ItemShape = typeof ITEM_SHAPE | typeof ITEM_SHAPE_1;
/** The item shape a request asks for, or null for the older shape (no flag, or a value this server does not know). */
export function itemShapeOf(q: URLSearchParams): ItemShape | null {
  const v = q.get(ITEM_PARAM);
  return v === ITEM_SHAPE || v === ITEM_SHAPE_1 ? v : null;
}

type Wire = Record<string, unknown>;

/** A tool step's fields the item has no place for: the rest (label, icon, arguments, command, output, an edit's
 *  lines) goes in the item. `summary` is the engine's own line, `sub` a subagent's progress (StepSub). */
const TOOL_KEEP = ['id', 'at', 'kind', 'name', 'summary', 'isError', 'quiet', 'running', 'sub'] as const;

/** Event fields no phone app reads (the engine's ids; the message's origin, read from the item). */
const UNREAD = ['sessionId', 'parentUuid', 'freshSession', 'origin'] as const;

/** Per event kind: event field → the item's field that holds the same value. The event's copy is left out when the two
 *  are equal (and not empty); the apps fill it from the item when it is missing. Each item field is made from that
 *  same event field (shared/items/chatitem.ts), so a missing event field never gains a value, except an activity's or
 *  a compaction's label that the server worked out for an old stored row (the row then shows the item's label). */
export const SAME: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  user: [['text', 'text']],
  assistant: [['text', 'text'], ['phase', 'phase']],
  status: [['text', 'text'], ['icon', 'icon'], ['tone', 'tone']],
  error: [['text', 'text']],
  orchestrator: [['text', 'text'], ['reason', 'detail']],
  activity: [
    ['text', 'text'], ['labelKey', 'labelKey'], ['labelVars', 'vars'], ['labelSubs', 'subs'], ['icon', 'icon'], ['act', 'act'], ['ref', 'ref'],
    ['who', 'who'], ['whoKey', 'whoKey'], ['whoVars', 'whoVars'], ['url', 'url'], ['title', 'title'], ['where', 'where'],
  ],
  compact: [
    ['summary', 'summary'], ['labelKey', 'labelKey'], ['icon', 'icon'], ['sizeKey', 'sizeKey'], ['sizeVars', 'sizeVars'],
    ['trigger', 'trigger'], ['before', 'before'], ['after', 'after'],
  ],
  command: [['command', 'command'], ['output', 'output'], ['exitCode', 'exitCode'], ['approvedBy', 'person']],
  ask: [['question', 'title'], ['closed', 'closedReason']],
  done: [['summary', 'title'], ['closed', 'closedReason']],
  stack: [['title', 'title'], ['closed', 'closedReason']],
};

/** The pairs of `SAME` that shape 1 keeps on the event: its builds read them from the event, not from the item. */
export const SHAPE_1_KEEPS: Readonly<Record<string, readonly string[]>> = { assistant: ['phase'], status: ['icon', 'tone'], compact: ['trigger', 'before', 'after'] };

/** `SAME` as a shape has it. */
export function sameFor(shape: ItemShape): Readonly<Record<string, readonly (readonly [string, string])[]>> {
  if (shape === ITEM_SHAPE) return SAME;
  return Object.fromEntries(Object.entries(SAME).map(([kind, pairs]) => [kind, pairs.filter(([ek]) => !SHAPE_1_KEEPS[kind]?.includes(ek))]));
}
const SAME_1 = sameFor(ITEM_SHAPE_1);

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object).filter((k) => (a as Wire)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Wire)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => equal((a as Wire)[k], (b as Wire)[k]));
}
const blank = (x: unknown) => x === undefined || x === '' || (typeof x === 'object' && x !== null && Object.keys(x).length === 0);

/** A tool step: the envelope keeps what the item cannot say, the item takes the phone's cut fields as the older
 *  shape had them (so both shapes show the same text: the step's label, its argument lines, command and output). */
function toolOnly(ev: Wire, item: ChatItem): Wire {
  const out: Wire = {};
  for (const k of TOOL_KEEP) if (ev[k] !== undefined) out[k] = ev[k];
  const it: Wire = { ...item };
  // Exactly as the older field had it (an empty list or text too), so the app fills in the same value.
  const set = (k: string, v: unknown) => {
    if (v === undefined) delete it[k];
    else it[k] = v;
  };
  set('label', ev.label);
  set('labelKey', ev.labelKey);
  set('vars', ev.labelVars);
  set('icon', ev.icon);
  set('act', ev.act);
  set('source', ev.source);
  const subs = { ...(it.subs as Wire | undefined) };
  delete subs.sub;
  if (ev.labelSub !== undefined) subs.sub = ev.labelSub;
  set('subs', Object.keys(subs).length ? subs : undefined);
  set('args', ev.kv);
  if (item.type === 'command') it.command = typeof ev.cmd === 'string' ? ev.cmd : '';
  else set('cmd', ev.cmd);
  // The output as the older shape cut it (a thought's is its text).
  if (item.type === 'reasoning') set('text', ev.result);
  else {
    set('output', ev.result);
    delete it.outputCut;
  }
  if (item.type === 'file_change') {
    set('added', ev.added);
    set('removed', ev.removed);
  } else {
    if (ev.added !== undefined) out.added = ev.added;
    if (ev.removed !== undefined) out.removed = ev.removed;
  }
  // A step list's own input (`args`, for builds before the plan came from Task.plan) stays out: the apps that read the
  // item show Task.plan and load the input on demand (Copy the input as JSON, GET …/events/:id/input).
  out.item = it;
  return out;
}

/** Any other event: the fields the item repeats are left out of the event; the item keeps its own. */
function eventOnly(ev: Wire, item: ChatItem, same: typeof SAME): Wire {
  const out: Wire = { ...ev };
  for (const k of UNREAD) delete out[k];
  const it = item as unknown as Wire;
  for (const [ek, ik] of same[String(ev.kind)] ?? []) if (!blank(ev[ek]) && equal(ev[ek], it[ik])) delete out[ek];
  out.item = item;
  return out;
}

/** One event of the phone's page in the item-only shape; an event without an item (a fold stub, a kind no app
 *  shows as an item) goes as it is. */
export function itemOnlyEvent<E extends object>(ev: E, shape: ItemShape = ITEM_SHAPE): E {
  const w = ev as Wire;
  const item = w.item as ChatItem | undefined;
  if (!item || typeof item !== 'object') return ev;
  return (w.kind === 'tool' ? toolOnly(w, item) : eventOnly(w, item, shape === ITEM_SHAPE ? SAME : SAME_1)) as E;
}

/** The page in the item-only shape `shape` asks for. */
export const itemOnlyEvents = (shape: ItemShape) => <E extends object>(list: E[]): E[] => list.map((e) => itemOnlyEvent(e, shape));

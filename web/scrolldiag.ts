// Diagnosis for "a chat stands somewhere above its end" (ChatScroll.tsx). Opening a chat must show its very bottom and a
// chat at its bottom follows what comes in (.claude/rules/chat-scroll.md), but in the desktop app a working chat still
// stood several messages up, and a test instance with the same chat never did. So the chat keeps a short trace (the
// scroll events that left the bottom, a tall card shown from its top, the sizes it saw, the person's input) and sends it
// to the error log (web/errors.ts → server/clienterrors.ts) when the chat let go of its bottom without the person
// scrolling just before, or when it is not at its bottom a few seconds after opening. Only numbers, never the chat's
// content. Pure; tested in scrolldiag.test.ts.

/** When after opening (ms) the chat checks that it is at its bottom. */
export const CHECKS = [1500, 6000, 15000];
/** The person's input (wheel, touch, a click in the chat, a scroll key) this close before the chat left its bottom
 *  makes the move theirs (ms). A trackpad's glide keeps sending wheel events, so it counts too. */
export const INPUT_GRACE = 1000;
/** Entries a trace keeps: the first FIRST (how it opened) and the newest (what came before a report). */
const MAX = 80;
const FIRST = 20;

export type Entry = { t: number; ev: string } & Record<string, number | string | boolean>;

export type Trace = {
  start: number;
  entries: Entry[];
  /** When the person last scrolled, clicked in the chat or pressed a scroll key (-Infinity: not yet). */
  lastInput: number;
  /** One report per chat open. */
  sent: boolean;
};

export function newTrace(now: number): Trace {
  return { start: now, entries: [], lastInput: -Infinity, sent: false };
}

/** Adds an entry (`t`: ms since the chat opened). A full trace drops its oldest entry after the first FIRST. */
export function note(trace: Trace, now: number, ev: string, data: Record<string, number | string | boolean> = {}): void {
  const round = (v: number | string | boolean) => (typeof v === 'number' ? Math.round(v) : v);
  trace.entries.push({ t: Math.round(now - trace.start), ev, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, round(v)])) });
  if (trace.entries.length > MAX) trace.entries.splice(FIRST, 1);
}

/** The person's input: noted once per burst (a trackpad sends dozens of wheel events). */
export function input(trace: Trace, now: number, how: string): void {
  if (now - trace.lastInput > INPUT_GRACE) note(trace, now, 'input', { how });
  trace.lastInput = now;
}

/** Whether a move now is the person's: their input came just before. */
export const byPerson = (trace: Trace, now: number): boolean => now - trace.lastInput <= INPUT_GRACE;

/** What a check finds: null when all is well (at its bottom, or the person moved it). `stuck`: the chat still means to
 *  follow its bottom; `gap`: px between its view and its end. */
export function verdict(trace: Trace, stuck: boolean, gap: number, now: number): string | null {
  if (trace.sent || gap <= 4) return null;
  if (!stuck) {
    // What let go of the bottom last: the person's own scroll is no bug.
    const left = [...trace.entries].reverse().find((e) => e.ev === 'leave' || e.ev === 'card');
    if (left?.person === true) return null;
    return `Chat stands away from its bottom (${left ? left.ev : 'let go'})`;
  }
  if (byPerson(trace, now)) return null;
  return 'Chat stands away from its bottom (follows but not down)';
}

/** The report's text: one line per entry, short keys, numbers only. */
export function traceText(trace: Trace, extra: Record<string, number | string | boolean>): string {
  const line = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ');
  const limit = 3900;
  const header = line(extra).slice(0, limit);
  const entries = trace.entries.map(line);
  const full = [header, ...entries].join('\n');
  if (full.length <= limit) return full;

  // Reserve room for the newest entries, where the movement that triggered the report is recorded.
  let opening = header;
  let openingCount = 0;
  while (openingCount < FIRST && opening.length + entries[openingCount].length + 1 <= limit / 2) {
    opening += `\n${entries[openingCount++]}`;
  }
  let remaining = limit - opening.length;
  let recentStart = entries.length;
  while (recentStart > openingCount && entries[recentStart - 1].length + 1 <= remaining) {
    remaining -= entries[--recentStart].length + 1;
  }
  return [opening, ...entries.slice(recentStart)].join('\n');
}

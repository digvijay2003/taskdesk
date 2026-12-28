// Silence watchdog for a running turn, the same for every engine (Claude Code, Codex, Antigravity and the other ACP
// agents, Dreamshift's own loop). Each engine's output reaches the chat as `assistant` and `tool` events, so the chat
// itself tells when the agent last did something. An engine that stops sending anything and never ends its turn (an
// agent that drops its answer to the prompt, a CLI that hangs) would keep the chat "working" for good, also across
// service restarts. `driveTurn` (runner.ts) checks this every minute and ends such a turn as an error.
import type { ChatEvent } from './store.ts';

const minutes = (name: string, fallback: number) => {
  const raw = process.env[name]?.trim();
  const v = raw ? Number(raw) : fallback;
  return Number.isFinite(v) && v >= 0 ? v * 60_000 : fallback * 60_000;
};

/** No output and no open tool call for this long: the engine stopped (0 turns the watchdog off). */
export const SILENCE_MS = minutes('TASKDESK_TURN_SILENCE_MIN', 30);
/** No output for this long while a tool call is still open (a long build, a subagent): the engine stopped too. */
export const TOOL_SILENCE_MS = minutes('TASKDESK_TURN_TOOL_SILENCE_MIN', 180);
/** How often a running turn is checked. */
export const WATCH_EVERY_MS = Math.max(200, Math.min(60_000, Math.floor((SILENCE_MS || 60_000) / 4)));

/** Dreamshift's own steps before the engine starts (routing, the git snapshot, the memory brief, Codex's model list,
 *  each a process of its own on a shared server) are no silence of the engine: until the engine starts, the turn gets
 *  at least this long. A preparation that hangs still ends, but never counts against the engine's own limit. */
export const PREP_MS = 2 * 60_000;

/**
 * The watchdog's clock for a running turn: from when, and with which limit. `start`: when the watchdog began;
 * `engineAt`: when the engine started (Run.engineAt), unset while Dreamshift still prepares the turn; `reattachedFrom`:
 * the turn's start before a restart (its engine runs already, and a restart must not reset the clock).
 */
export function turnClock(o: { start: number; engineAt?: number; reattachedFrom?: number; silenceMs?: number }): { since: number; silenceMs: number } {
  const silence = o.silenceMs ?? SILENCE_MS;
  if (o.reattachedFrom !== undefined) return { since: Math.min(o.start, o.reattachedFrom), silenceMs: silence };
  if (o.engineAt !== undefined) return { since: o.engineAt, silenceMs: silence };
  return { since: o.start, silenceMs: silence ? Math.max(silence, PREP_MS) : 0 };
}

/** The words of a stalled turn's error: an outage (turnfailure.ts), tried again on the same provider first, then another
 *  subscription may take over. */
export const STALLED = /\bstopped answering\b/;
export function stalledText(engine: string, quietMs: number): string {
  const min = Math.max(1, Math.round(quietMs / 60_000));
  return `${engine} stopped answering: nothing came from it for ${min} minute${min === 1 ? '' : 's'}, so Dreamshift ended the turn`;
}

type ToolLike = { kind: 'tool'; name?: string; status?: string; result?: string; isError?: boolean; quiet?: boolean };

/** A tool call that has not ended yet. Plan updates and thoughts are no work the agent waits for (an agent may leave
 *  its plan item "running"), so they never count. */
function openTool(e: ChatEvent): boolean {
  if (e.kind !== 'tool' || e.hidden) return false;
  const t = e as unknown as ToolLike;
  if (t.quiet || t.name === 'Thinking' || t.name === 'TodoWrite') return false;
  if (t.status) return t.status === 'running' || t.status === 'pending';
  return t.result === undefined && t.isError === undefined;
}

/** How far back the chat is read: the events of one turn, at most this many. */
const SCAN = 2000;

/**
 * When the turn last showed life and whether a tool call is still open. `since`: the turn's start (a reattached turn:
 * its start before the restart, so a restart does not start the clock again). `lastMsgAt`: the engine's last sign of
 * life the runner saw (Run.aliveAt: new or changed events, streamed text, Claude Code's messages, an ACP agent's updates).
 */
export function turnActivity(events: readonly ChatEvent[], since: number, lastMsgAt?: number): { lastAt: number; open: boolean } {
  let lastAt = Math.max(since, lastMsgAt ?? 0);
  let open = false;
  for (let i = events.length - 1, n = 0; i >= 0 && n < SCAN; i--, n++) {
    const e = events[i];
    if (e.at < since) break;
    if (e.hidden) continue;
    if (e.kind === 'assistant' || e.kind === 'tool') lastAt = Math.max(lastAt, e.at);
    if (!open && openTool(e)) open = true;
  }
  return { lastAt, open };
}

/** How long the turn has been quiet when that is too long, else null. */
export function stalledFor(events: readonly ChatEvent[], o: { since: number; now: number; lastMsgAt?: number; silenceMs?: number; toolSilenceMs?: number }): number | null {
  const silence = o.silenceMs ?? SILENCE_MS;
  if (!silence) return null;
  const { lastAt, open } = turnActivity(events, o.since, o.lastMsgAt);
  const quiet = o.now - lastAt;
  const limit = open ? Math.max(silence, o.toolSilenceMs ?? TOOL_SILENCE_MS) : silence;
  return quiet >= limit ? quiet : null;
}

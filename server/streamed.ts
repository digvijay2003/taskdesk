/** A turn's streamed output (`stream_event` of Claude Code): all events, and the main thread's text pieces the
 *  service sent on to the apps as `delta`. */
export type Streamed = { events: number; pieces: number; chars: number };

/**
 * One log line per turn. Zero events in a turn that wrote text: Claude Code sent no partial output. Events but no
 * text pieces: the output was there and the service did not pass it on.
 */
export function streamedLine(taskId: string, run: { streamed?: Streamed; reattached?: boolean }): string {
  const s = run.streamed ?? { events: 0, pieces: 0, chars: 0 };
  return `[${taskId}] streamed: ${s.events} event(s), ${s.pieces} text piece(s), ${s.chars} char(s)${run.reattached ? ' (reattached session)' : ''}`;
}

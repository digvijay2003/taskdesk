/**
 * A shared chat runs as its owner: a teammate's action waits on a card for the owner's OK (server/teammatemsg.ts
 * holdRequest), and the server answers it with `held: true` and the text to show. The one rule every app reads every
 * answer of a change with (cases: web/held.cases.json; the phones' Held.swift and Held.kt): the text, or null.
 */
export function heldText(answer: unknown): string | null {
  if (!answer || typeof answer !== 'object') return null;
  const a = answer as { held?: unknown; text?: unknown };
  return a.held === true && typeof a.text === 'string' && a.text.trim() ? a.text : null;
}

/** A caller's own success note ("Started on this server.", "Sent to …") after a held action would replace the held
 *  text api.ts already shows: it runs only when the answer was not held. */
export function unlessHeld(answer: unknown, note: () => void): void {
  if (!heldText(answer)) note();
}

// The GitHub star prompt, like T3 Code's: after more than five messages sent from this device, once per session, when the
// person is idle, and only when the GitHub login (`gh`, server/githubstar.ts) has not starred Dreamshift yet and the
// person never closed the prompt. StarPrompt.tsx shows it; App calls noteSent() for every message the person sends.

export const SENT_KEY = 'taskdesk:star-prompt:sent';
export const DISMISSED_KEY = 'taskdesk:star-prompt:dismissed';
/** Messages sent before the first ask (asks after the sixth, as T3 Code does). */
export const SENDS_BEFORE_ASKING = 5;
/** How long without input before the prompt shows. */
export const IDLE_MS = 30_000;
/** Fired once the count passes the mark (StarPrompt listens). */
export const STAR_CHECK = 'taskdesk:star-check';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Counts one sent message; true when the count is past the mark and the prompt was not closed on this device. */
export function countSend(store: Store): boolean {
  try {
    if (store.getItem(DISMISSED_KEY) === '1') return false;
    const sent = (Number(store.getItem(SENT_KEY)) || 0) + 1;
    store.setItem(SENT_KEY, String(sent));
    return sent > SENDS_BEFORE_ASKING;
  } catch {
    // Storage that cannot count never asks.
    return false;
  }
}

/** A message the person sent (new task or reply). */
export function noteSent() {
  if (countSend(localStorage)) window.dispatchEvent(new Event(STAR_CHECK));
}

export function markDismissed(store: Store) {
  try {
    store.setItem(DISMISSED_KEY, '1');
  } catch {
    // storage blocked: the server keeps it too
  }
}

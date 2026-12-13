// The setup wizard survives a restart of the app: macOS quits and reopens the Mac app after some permissions
// (Accessibility, Input Monitoring, Screen Recording), right in the middle of the "Allow two macOS permissions" screen.
// The wizard's place (web/setupflow.ts: the screen, the screens before it for Back, the answers) is kept in local
// storage, so the reopened app goes on there with Back working, instead of asking the name and the AI account again.
import { decode, encode, type Flow } from './setupflow.ts';

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

export const TOUR_SCREEN_KEY = 'tour:screen';

/** The kept flow, or null (none, unreadable, or a screen this wizard no longer has). An older app kept only the screen. */
export function savedFlow(store?: Store | null): Flow | null {
  try {
    return decode(store?.getItem(TOUR_SCREEN_KEY));
  } catch {
    return null;
  }
}

export function keepFlow(flow: Flow, store?: Store | null) {
  try {
    store?.setItem(TOUR_SCREEN_KEY, encode(flow));
  } catch {
    /* ignore */
  }
}

export function forgetFlow(store?: Store | null) {
  try {
    store?.removeItem(TOUR_SCREEN_KEY);
  } catch {
    /* ignore */
  }
}

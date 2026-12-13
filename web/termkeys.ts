// Paste keys of the embedded terminal (web/Terminal.tsx). xterm.js turns Ctrl+V into the control character ^V outside
// the Mac and cancels the key, so the browser never pastes; the terminal then takes ^V as "insert the next key
// literally" and a hidden prompt (`taskdesk secret set`) silently gets nothing (#1827). Outside the Mac, Ctrl+V,
// Ctrl+Shift+V and Shift+Insert are left to the browser, whose paste event xterm.js handles itself (bracketed paste
// included). On the Mac ⌘V already pastes and Ctrl+V stays ^V, as in Terminal.app. Tested in termkeys.test.ts.
import { isMacLike } from './keys.ts';

type Key = { type: string; key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean };

/** Whether this key event is a paste the browser should do (xterm.js must not turn it into a control character). */
export function isPasteKey(e: Key, mac = isMacLike()): boolean {
  if (mac || e.type !== 'keydown' || e.altKey || e.metaKey) return false;
  if (e.ctrlKey && e.key.toLowerCase() === 'v') return true;
  return e.shiftKey && !e.ctrlKey && e.key === 'Insert';
}

// The demo's ways in and out (web/demo.html): shared by the page, the welcome tour's first screen and the desktop app
// (electron/connect.cjs and main.cjs keep the same two addresses). Tested in demo.test.ts.

/** Where the desktop app's own pages navigate for "Try the demo"; main.cjs loads the demo page instead. */
export const DEMO_OPEN_URL = 'taskdesk-demo://open';
/** Where the demo page navigates for "Leave the demo" in the desktop app; main.cjs goes back to its start page. */
export const DEMO_LEAVE_URL = 'taskdesk-demo://leave';

type Key = { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean };

/** ⇧⌘L (⇧Ctrl+L on Windows and Linux): leave the demo. */
export const leaveKey = (e: Key) => !!e.shiftKey && !e.altKey && (!!e.metaKey || !!e.ctrlKey) && e.key.toLowerCase() === 'l';

/** D on the desktop app's start page and the welcome tour's first screen: try the demo. A plain D only, never while typing. */
export const tryKey = (e: Key) => !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd';

/** Whether a page at this protocol can open the demo: the desktop app's own pages (taskdesk-app:, electron/apppage.cjs). */
export const demoHere = (protocol: string) => protocol === 'taskdesk-app:';

/** Whether this page runs the demo (web/demo.tsx marks <html class="demo"> before the app starts). */
export const inDemo = () => typeof document !== 'undefined' && document.documentElement.classList.contains('demo');
/** The demo page asks to be left (⌘K "Leave the demo"); web/demo.tsx listens. */
export const LEAVE_DEMO_EVENT = 'taskdesk:leave-demo';

/** The app tells the page which task is open (detail: its id or null), for the welcome tour's coach in the demo. */
export const OPEN_TASK_EVENT = 'taskdesk:open-task';

/** The coach opens a sample chat or the to-do list in the real app. */
export const PRACTICE_NAV_EVENT = 'taskdesk:practice-nav';
export const PRACTICE_BOT_ID = 't6';
export type PracticeTarget = { page: 'chat'; id: string; bots?: boolean } | { page: 'todos' };
export const inPractice = () => typeof document !== 'undefined' && document.documentElement.classList.contains('practice');

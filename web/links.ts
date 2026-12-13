// Server mode: a link the person clicks for a task that runs on the server opens where they choose: the server
// browser (the live view: the server's sign-ins, the page the agent sees) or the browser on this device. Without a
// remembered choice (`linkChoice`, Settings › Behavior › Open links in) a click asks; ⌥-click always asks; ⌘, Ctrl,
// ⇧ or the middle button open it on this device. Tasks on the person's Mac keep opening links here.
import type { Task } from './api.ts';

/** A page of Taskdesk itself (`#/settings/voice`, `#/todos`, …): opens here in the app, never in a new window (where the
 *  desktop app hands it to the system browser on 127.0.0.1 and nothing opens). Link chips and Markdown links alike. */
export const appPage = (href: string | null | undefined): boolean => !!href && href.startsWith('#/');

/** The place id of the person's Mac in server mode (server/macplace.ts). */
const MAC_PLACE = 'my-mac';

/** Whether this task's links open in the server browser. */
export function linksInServerBrowser(server: boolean, task: Task | null | undefined, mine: boolean): boolean {
  return server && !!task && mine && task.place !== MAC_PLACE;
}

/** A web address that belongs in the server browser: http(s), not Taskdesk's own pages and files. */
export function serverBrowserUrl(href: string | null | undefined, origin: string): string | null {
  if (!href) return null;
  let u: URL;
  try {
    u = new URL(href, origin);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.origin === origin) return null;
  return u.href;
}

/** A plain left click: a modified one opens on this device as before. */
export const plainClick = (e: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * The pages the desktop app's preview next to the chat may load: claude.ai, pages on this computer (localhost,
 * 127.0.0.1), on the tailnet (*.ts.net) and the Taskdesk network's share links on the app's own proxy
 * (`http://<id>.share.localhost:<port>`, server/meshshare.ts). The same rule as WEBVIEW_OK in electron/main.cjs, which
 * blocks every other page.
 */
export const PREVIEW_OK =
  /^(https:\/\/((?:[\w-]+\.)*claude\.ai|(?:[\w-]+\.)*claude\.site|[\w-]+\.[\w-]+\.ts\.net)(:\d+)?|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|http:\/\/[a-f0-9]{12,32}\.share\.localhost(:\d+)?)(\/|$)/;
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;

/** Whether a task's localhost is the person's Mac: a task on the Mac (server mode: the place \`my-mac\`, Mac mode: this Mac). */
export function localhostIsMac(server: boolean, task: Pick<Task, 'place'> | null | undefined): boolean {
  if (!task) return false;
  return server ? task.place === MAC_PLACE : !task.place || task.place === 'mac';
}

/** A link a click opens in the preview next to the chat: a tailnet or claude.ai page, a share link of the Taskdesk
 *  network, or localhost when it is the computer's. */
export function previewable(url: string, macLocalhost: boolean): boolean {
  return PREVIEW_OK.test(url) && (macLocalhost || !LOCAL.test(url));
}

/** Asks App to open a link in the preview (Mac app, a previewable page); false when App did not take it. */
export const PREVIEW_LINK = 'taskdesk:preview-link';
export function previewLink(l: { label: string; url: string }): boolean {
  return !window.dispatchEvent(new CustomEvent(PREVIEW_LINK, { detail: l, cancelable: true }));
}

/** Opens a link the way a click would (the number keys, the link picker): App routes it. */
export const LINK_EVENT = 'taskdesk:link';
export function openLink(url: string) {
  window.dispatchEvent(new CustomEvent(LINK_EVENT, { detail: url }));
}

/** Server mode: where a link chip opens. The person picks it in a small popup, once, for the session or for good. */
export type LinkHow = 'server' | 'here';
export type LinkRemember = 'once' | 'session' | 'forever';
const CHOICE_KEY = 'taskdesk:link-choice';
const isHow = (v: string | null): v is LinkHow => v === 'server' || v === 'here';

/** The remembered choice: this session first, then the one kept for good. */
export function linkChoice(): LinkHow | null {
  try {
    const s = sessionStorage.getItem(CHOICE_KEY);
    if (isHow(s)) return s;
    const l = localStorage.getItem(CHOICE_KEY);
    return isHow(l) ? l : null;
  } catch {
    return null;
  }
}

export function rememberLinkChoice(how: LinkHow, remember: LinkRemember) {
  try {
    if (remember === 'session') sessionStorage.setItem(CHOICE_KEY, how);
    if (remember === 'forever') {
      localStorage.setItem(CHOICE_KEY, how);
      sessionStorage.removeItem(CHOICE_KEY);
    }
  } catch {
    // storage off: the popup simply asks again
  }
}

export function forgetLinkChoice() {
  try {
    sessionStorage.removeItem(CHOICE_KEY);
    localStorage.removeItem(CHOICE_KEY);
  } catch {
    // nothing kept
  }
}

/** Opens a link where the person chose: the server browser (live view) or a new tab on this device. */
export function openLinkAs(url: string, how: LinkHow) {
  if (how === 'server') window.dispatchEvent(new CustomEvent('taskdesk:browser', { detail: url }));
  else window.open(url, '_blank', 'noreferrer');
}

/** ⌘[ / ⌘← back, ⌘] / ⌘→ forward, ⌘↑ the page the agent opened (outside text fields; inside the page Electron's main sends ⌘[ / ⌘]). */
export function previewNavKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): 'back' | 'forward' | 'start' | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  if (e.key === '[' || e.key === 'ArrowLeft') return 'back';
  if (e.key === ']' || e.key === 'ArrowRight') return 'forward';
  if (e.key === 'ArrowUp') return 'start';
  return null;
}

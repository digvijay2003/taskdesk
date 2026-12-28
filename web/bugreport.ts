// Report a bug (docs/bug-reports.md): the pure parts of the web's report dialog (web/BugReport.tsx), tested in
// bugreport.test.ts. Which client this is, what the dialog sends, and the picture of the window.
import { t as tr } from './i18n.ts';

export type Parts = { system: boolean; errors: boolean; steps: boolean; screenshot: boolean };
export type ClientInfo = { platform: string; version?: string; device?: string; screen?: string; userAgent?: string };

/** The client's platform as the server names it: the desktop app by its OS, else the browser (`web`). */
export function platformOf(ua: string, desktop: boolean): string {
  if (!desktop) return 'web';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'mac';
  return 'linux';
}

export function clientInfo(w: { navigator: { userAgent: string }; innerWidth: number; innerHeight: number; devicePixelRatio: number }, desktop: boolean, build?: string): ClientInfo {
  return {
    platform: platformOf(w.navigator.userAgent, desktop),
    ...(build ? { version: build } : {}),
    screen: `${w.innerWidth}×${w.innerHeight} @${w.devicePixelRatio}x`,
    userAgent: w.navigator.userAgent.slice(0, 300),
  };
}

/** The body of preview and send. Steps only with a task; the picture only when ticked and taken. */
export function reportBody(o: { kind: 'bug' | 'idea'; text: string; contact: string; task: string | null; parts: Parts; client: ClientInfo; screenshot: string | null; offer?: string | null; source?: 'crash' }) {
  const include = { ...o.parts, steps: o.parts.steps && !!o.task, screenshot: o.parts.screenshot && !!o.screenshot };
  return {
    kind: o.kind,
    text: o.text.trim(),
    ...(o.contact.trim() ? { contact: o.contact.trim() } : {}),
    ...(o.task ? { task: o.task } : {}),
    include,
    client: o.client,
    ...(include.screenshot ? { screenshot: o.screenshot } : {}),
    ...(o.offer ? { offer: o.offer } : {}),
    ...(o.source ? { source: o.source } : {}),
  };
}

/** Can Send go: an idea or a manual bug needs words; a report about a task or an offered error may go without. */
export const canSend = (text: string, task: string | null, offer: string | null | undefined, crash = false) => !!text.trim() || !!task || !!offer || crash;

/** How many bytes a base64 data URL holds. */
export const dataUrlBytes = (url: string): number => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);
export const MAX_SHOT_BYTES = 1_400_000;

/** Left out of the picture: the report dialog itself, the palette, toasts and other floating layers. */
export function skipInShot(node: Node): boolean {
  if (typeof Element === 'undefined' || !(node instanceof Element)) return false;
  return !!node.closest('[data-no-shot]') || node.matches('.scrim, .toast, .palette');
}

/** A picture of the window: the desktop app's own (window:capture), else the page drawn by modern-screenshot. */
export async function takeScreenshot(): Promise<string | null> {
  const app = (window as Window & { dreamshiftApp?: { capture?: () => Promise<string | null> } }).dreamshiftApp;
  if (app?.capture) {
    try {
      const shot = await app.capture();
      if (shot) return shot;
    } catch {
      // fall back to drawing the page
    }
  }
  try {
    const { domToJpeg } = await import('modern-screenshot'); // only loaded when someone reports
    const root = document.getElementById('root') ?? document.body;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2, 2000 / Math.max(width, height));
    const options = { width, height, backgroundColor: getComputedStyle(document.body).backgroundColor || '#ffffff', filter: (n: Node) => !skipInShot(n), timeout: 8000, font: false as const };
    let url = await domToJpeg(root, { ...options, scale, quality: 0.8 });
    if (dataUrlBytes(url) > MAX_SHOT_BYTES) url = await domToJpeg(root, { ...options, scale: 1, quality: 0.6 });
    return dataUrlBytes(url) > MAX_SHOT_BYTES ? null : url;
  } catch {
    return null;
  }
}

/** The words of a sent report's state, for the toast and the list. */
export function statusText(status: string): string {
  if (status === 'sent') return tr('Sent to the Dreamshift team');
  if (status === 'kept') return tr('Kept: Dreamshift sends it when the team’s server answers');
  if (status === 'refused') return tr('Refused by the team’s server');
  if (status === 'github') return tr('Taken to GitHub');
  return tr('Sending');
}


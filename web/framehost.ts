// The preview of a task's files (/preview/…, server/preview.ts) is an <iframe> in every client: the desktop app and
// the browser. The page runs in a sandbox with an opaque origin, so this page cannot reach into it; it talks with the
// small script the server puts first into each page (`shimOf`): the page says its title and address, and runs the
// element picker (picker.ts) when asked. This file is this side of that talk.

import type { Picked } from './picker.ts';

/** A /preview/ address of this server (relative as the agent's tool keeps it, or already on this origin). */
export function isFilePreview(url: string): boolean {
  return url.startsWith('/preview/') || (typeof location !== 'undefined' && url.startsWith(`${location.origin}/preview/`));
}

/** Where the iframe loads it: a task's files always from this page's own origin (each client reaches the service at
 *  its own address); other pages (a tailnet page in a browser) as they are. */
export function frameSrc(url: string): string {
  return isFilePreview(url) && !url.startsWith('/') ? url.replace(/^https?:\/\/[^/]+/, '') : url;
}

/**
 * The page's own word for where it is, when it is a place of this preview: an http(s) address on this server under the
 * same /preview/<token>/. Anything else (another token, another site, javascript:) is null.
 */
export function framePlace(start: string, said: string, origin: string = location.origin): string | null {
  let u: URL;
  let s: URL;
  try {
    u = new URL(said);
    s = new URL(frameSrc(start), origin);
  } catch {
    return null;
  }
  const scope = /^\/preview\/[\w-]+\//.exec(s.pathname)?.[0];
  if (!scope || (u.protocol !== 'http:' && u.protocol !== 'https:') || u.origin !== s.origin || !u.pathname.startsWith(scope)) return null;
  return u.href;
}

type Msg = { taskdesk: 1; kind: string; id?: number; pick?: Picked | null; title?: string; url?: string };

export type FrameEvents = { onPage?: (title: string, url: string) => void };

/** One iframe's talk: requests carry an id, the answer with the same id resolves them. */
export class FrameHost {
  private seq = 0;
  private waiting = new Map<number, (p: Picked | null) => void>();
  private off: () => void;
  private frame: () => HTMLIFrameElement | null;
  constructor(frame: () => HTMLIFrameElement | null, events: FrameEvents = {}) {
    this.frame = frame;
    const on = (e: MessageEvent) => {
      const f = this.frame();
      if (!f || e.source !== f.contentWindow) return;
      const d = e.data as Msg;
      if (!d || d.taskdesk !== 1) return;
      if (d.kind === 'page') events.onPage?.(String(d.title ?? ''), String(d.url ?? ''));
      else if (d.kind === 'picked' && typeof d.id === 'number') {
        this.waiting.get(d.id)?.(d.pick ?? null);
        this.waiting.delete(d.id);
      }
    };
    window.addEventListener('message', on);
    this.off = () => window.removeEventListener('message', on);
  }
  private post(m: Record<string, unknown>) {
    this.frame()?.contentWindow?.postMessage({ taskdesk: 1, ...m }, '*');
  }
  /** Runs the picker in the page; null when nothing was picked (Esc, stopped, the page went away). */
  pick(opts: Record<string, unknown> = {}): Promise<Picked | null> {
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.post({ kind: 'pick', id, opts });
    });
  }
  stop() {
    this.post({ kind: 'stop' });
    // Whatever still waits gets its answer now: the page may never send one (it navigated away).
    for (const r of this.waiting.values()) r(null);
    this.waiting.clear();
  }
  focus() {
    this.frame()?.focus();
    this.post({ kind: 'focus' });
  }
  dispose() {
    this.stop();
    this.off();
  }
}

type App = { capture?: () => Promise<string | null> };

/**
 * The screenshot of a picked element in the iframe: the desktop app's picture of its window, cut to the element.
 * In a browser there is no such picture (null): the element goes into the reply without one.
 */
export async function frameShot(frame: HTMLIFrameElement, p: Picked, n: number): Promise<File | null> {
  const app = (window as Window & { taskdeskApp?: App }).taskdeskApp;
  const v = p.visible;
  if (!app?.capture || !v) return null;
  try {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const data = await app.capture();
    if (!data) return null;
    const img = new Image();
    img.src = data;
    await img.decode();
    const k = img.naturalWidth / window.innerWidth;
    const box = frame.getBoundingClientRect();
    const pad = 6;
    const x0 = Math.max(box.left, box.left + v.x - pad);
    const y0 = Math.max(box.top, box.top + v.y - pad);
    const x1 = Math.min(box.right, box.left + v.x + v.width + pad);
    const y1 = Math.min(box.bottom, box.top + v.y + v.height + pad);
    if (x1 - x0 < 1 || y1 - y0 < 1) return null;
    const c = document.createElement('canvas');
    c.width = Math.round((x1 - x0) * k);
    c.height = Math.round((y1 - y0) * k);
    c.getContext('2d')!.drawImage(img, x0 * k, y0 * k, c.width, c.height, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return blob ? new File([blob], `element-${n}.png`, { type: 'image/png' }) : null;
  } catch {
    return null;
  }
}

/** What the address bar shows: a task's file as its path in the preview's folder (the token is no help to read), a
 *  web page as its address. */
export function shownAddress(url: string, start: string): string {
  try {
    const u = new URL(url, typeof location !== "undefined" ? location.href : "http://localhost/");
    const scope = /^\/preview\/[\w-]+\//.exec(u.pathname)?.[0];
    if (scope && isFilePreview(start)) return `/${decodeURIComponent(u.pathname.slice(scope.length))}${u.search}${u.hash}`;
    return u.href;
  } catch {
    return url;
  }
}

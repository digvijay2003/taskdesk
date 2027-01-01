// The demo in the page (web/demo.html): the app's calls to the service and its live connection are answered by
// web/demo.ts instead of the network, so the real app runs with the sample tasks and nothing leaves the device.
// Installed before the app loads (web/demo.tsx).
import { finishWork, handle, localize, nextFinish, seed, seedPractice, type DemoData, type DemoState } from './demo.ts';
import { LANG_KEY } from './i18n.ts';

let state: DemoState | null = null;
/** web/demo.json in the person's language, made when the demo opens. */
let words: DemoData | undefined;
const sockets = new Set<DemoSocket>();
/** What each task and chat looked like when the sockets last heard of it: only what changed goes out. */
const sent = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
/** Who listens to the demo's changes (the welcome tour's coach, web/PracticeCoach.tsx). */
const listeners = new Set<() => void>();

/** The demo's tasks as they are now. */
export const demoTasks = () => state?.tasks ?? [];
/** Calls `fn` after every change of the demo; returns the way to stop. */
export function onDemoChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const changed = () => {
  for (const fn of listeners) fn();
};

function snapshot(s: DemoState, emit: boolean) {
  const msgs: unknown[] = [];
  const seen = new Set<string>();
  for (const t of s.tasks) {
    const key = `task:${t.id}`;
    const json = JSON.stringify(t);
    seen.add(key);
    if (sent.get(key) !== json) msgs.push({ type: 'task', task: t });
    sent.set(key, json);
    for (const e of s.events[t.id] ?? []) {
      const ek = `event:${t.id}:${e.id}`;
      const ej = JSON.stringify(e);
      if (sent.get(ek) !== ej) msgs.push({ type: 'event', taskId: t.id, event: e });
      sent.set(ek, ej);
    }
  }
  for (const key of [...sent.keys()]) {
    if (key.startsWith('task:') && !seen.has(key)) {
      sent.delete(key);
      msgs.push({ type: 'task-deleted', id: key.slice(5) });
    }
  }
  if (emit && msgs.length) for (const ws of sockets) ws.deliver(msgs);
}

/** A working task comes back by itself: wake up when the next one is due. */
function schedule() {
  if (!state) return;
  if (timer) clearTimeout(timer);
  const at = nextFinish(state);
  if (at === null) return;
  timer = setTimeout(() => {
    if (!state) return;
    finishWork(state, Date.now(), words);
    snapshot(state, true);
    changed();
    schedule();
  }, Math.max(50, at - Date.now()));
}

async function bodyOf(init?: RequestInit): Promise<unknown> {
  const b = init?.body;
  if (typeof b !== 'string') return null;
  try {
    return JSON.parse(b);
  } catch {
    return null;
  }
}

/** The live connection (/ws): open at once, and it hears every change the demo makes. */
class DemoSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  url: string;
  protocol = '';
  extensions = '';
  bufferedAmount = 0;
  binaryType: BinaryType = 'blob';
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  constructor(url: string | URL) {
    super();
    this.url = String(url);
    sockets.add(this);
    setTimeout(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      const e = new Event('open');
      this.onopen?.(e);
      this.dispatchEvent(e);
    }, 0);
  }
  deliver(msgs: unknown[]) {
    if (this.readyState !== 1) return;
    const e = new MessageEvent('message', { data: JSON.stringify(msgs) });
    this.onmessage?.(e);
    this.dispatchEvent(e);
  }
  send() {}
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    sockets.delete(this);
    const e = new CloseEvent('close', { code: 1000, wasClean: true });
    this.onclose?.(e);
    this.dispatchEvent(e);
  }
}

/** Puts the demo between the app and the network. Calls to anything but the service still go out (fonts, the app's
 *  own files); the service's calls (/api/…) and its live connection (/ws) never do. */
export function installDemo(now = Date.now(), opts: { still?: boolean } = {}) {
  words = localize();
  state = seed(now, words);
  if (opts.still) seedPractice(state, now);
  // The app's own memory (the open task, drafts, the tab) stays in the page too: the demo never touches what the
  // real app keeps on this device. Only the initial language and appearance come along.
  const real = window.localStorage;
  const mem = new Map<string, string>();
  const lang = real.getItem(LANG_KEY);
  if (lang) mem.set(LANG_KEY, lang);
  // Keep the key in sync with theme.ts, without loading its storage-reading side effects before the demo.
  const theme = real.getItem('taskdesk-theme');
  if (theme) mem.set('taskdesk-theme', theme);
  const storage: Storage = {
    get length() {
      return mem.size;
    },
    clear: () => mem.clear(),
    getItem: (k) => mem.get(k) ?? null,
    key: (i) => [...mem.keys()][i] ?? null,
    removeItem: (k) => void mem.delete(k),
    setItem: (k, v) => void mem.set(k, String(v)),
  };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  snapshot(state, false);
  schedule();
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = input instanceof Request ? input.url : String(input);
    const url = new URL(raw, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const body = await bodyOf(init);
    const answer = handle(state!, method, url.pathname + url.search, body, Date.now(), words);
    if (answer.status === 404) console.debug('[demo] not in the demo:', method, url.pathname);
    snapshot(state!, true);
    schedule();
    changed();
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };
  const RealSocket = window.WebSocket;
  const Socket = function (this: unknown, url: string | URL, protocols?: string | string[]) {
    const u = new URL(String(url), location.href);
    if (u.host === location.host && u.pathname === '/ws') return new DemoSocket(url);
    return new RealSocket(url, protocols);
  } as unknown as typeof WebSocket;
  Object.assign(Socket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.WebSocket = Socket;
}

// Web Push for the web UI in a browser (server/webpush.ts, web/public/sw.js): once the person allowed notifications,
// this browser subscribes, so a task that needs the person reaches them also with no Dreamshift tab open. The desktop
// app does not use it (it has its own window to bring forward).
import { api } from './api.ts';

const inElectron = typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron');

/** Web Push works here: a browser with service workers and the Push API, on HTTPS or localhost. */
export function webPushPossible(): boolean {
  return !inElectron && typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
}

/** A short name for the browser, for the server's list (never sent anywhere else). */
function browserName(): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return os ? `${app} on ${os}` : app;
}

const keyBytes = (b64url: string) => {
  const s = atob(b64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

/** The person turned Web Push off in this browser (Settings › Notifications): the app's start does not turn it on again. */
const OFF = 'taskdesk-webpush-off';
const turnedOff = () => {
  try {
    return localStorage.getItem(OFF) === '1';
  } catch {
    return false;
  }
};
const setOff = (off: boolean) => {
  try {
    if (off) localStorage.setItem(OFF, '1');
    else localStorage.removeItem(OFF);
  } catch {
    // private mode: only this session
  }
};

/**
 * Subscribe this browser (idempotent; on every start, since a subscription can change or expire). Only when the
 * person allowed notifications and did not turn Web Push off here (`force`: the person's own Turn on). Returns the
 * endpoint, or null when Web Push is not possible or off here.
 */
export async function ensureWebPush(force = false): Promise<string | null> {
  if (!webPushPossible() || Notification.permission !== 'granted') return null;
  if (force) setOff(false);
  else if (turnedOff()) return null;
  const { publicKey } = await api.webPush();
  if (!publicKey) return null;
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // The server has a new VAPID key: the old subscription cannot be used any more. Its kinds turned off (What reaches
  // this device) go along to the new one.
  let off: string[] | undefined;
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    off = (await api.webPush(sub.endpoint).catch(() => null))?.off;
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.webPushSubscribe(sub.toJSON(), browserName(), off);
  return sub.endpoint;
}

/** This browser's endpoint when subscribed. */
export async function webPushEndpoint(): Promise<string | null> {
  if (!webPushPossible()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription())?.endpoint ?? null;
}

/** Turn Web Push off for this browser (the in-tab notifications stay as the browser's permission says). */
export async function stopWebPush(): Promise<void> {
  setOff(true);
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api.webPushRemove(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

/** The task's notification is stale (it was opened here): take it from the system's list. */
export async function clearShown(taskId: string): Promise<void> {
  if (!webPushPossible()) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  for (const n of (await reg?.getNotifications({ tag: `taskdesk-${taskId}` })) ?? []) n.close();
}

/** A click on a notification while a tab is open: the service worker asks that tab to open the task or page. */
export function onWebPushOpen(open: (taskId: string | null, url: string | null, reply: boolean) => void): () => void {
  if (!webPushPossible()) return () => {};
  const on = (e: MessageEvent) => {
    const d = e.data as { type?: string; taskId?: string | null; url?: string | null; reply?: boolean } | null;
    if (d?.type === 'taskdesk-open') open(d.taskId ?? null, d.url ?? null, d.reply === true);
  };
  navigator.serviceWorker.addEventListener('message', on);
  return () => navigator.serviceWorker.removeEventListener('message', on);
}

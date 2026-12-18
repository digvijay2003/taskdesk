// Dreamshift's service worker: shows Web Push notifications (server/webpush.ts) while no Dreamshift tab is open, and opens
// the task on a click. Nothing is cached here: the app always loads fresh from the service.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let n = {};
  try {
    n = e.data ? e.data.json() : {};
  } catch {
    n = { title: 'Dreamshift', body: e.data ? e.data.text() : '' };
  }
  const tag = n.taskId ? `taskdesk-${n.taskId}` : n.tag ? `taskdesk-${n.tag}` : undefined;
  e.waitUntil(
    self.registration.showNotification(n.title || 'Dreamshift', {
      body: n.body || '',
      // The same tag as the open tab's own notification (web/notify.ts): one notification per task, the newest.
      tag,
      renotify: !!tag,
      icon: '/icon-512.png',
      requireInteraction: !!n.urgent,
      actions: n.actions?.slice(0, self.Notification?.maxActions ?? 3),
      data: { taskId: n.taskId || null, url: n.url || (n.taskId ? `/?task=${encodeURIComponent(n.taskId)}` : '/'),
        taskVersion: n.taskVersion, answer: n.answer, askId: n.askId },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { taskId, url, taskVersion, answer, askId } = e.notification.data || {};
  e.waitUntil(
    (async () => {
      const action = e.action;
      const body = action === 'answer' && answer && askId ? { text: answer, askId, mode: 'continue' }
        : action === 'remind' ? { until: Date.now() + 3600000, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }
        : action === 'archive' ? {} : null;
      if (body && taskVersion && taskId && /^[a-zA-Z0-9_-]+$/.test(taskId)) {
        const method = action === 'answer' ? 'reply' : action;
        try {
          const result = await fetch('/api/tasks/' + taskId + '/' + method, {
            method: 'POST', mode: 'same-origin', redirect: 'error',
            headers: { 'x-taskdesk': '1', 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, taskVersion }),
          });
          if (result.ok && (await result.json()).ok) return;
        } catch { /* Offline, signed out or stale: show the chat. Never retry a write blindly. */ }
      }
      const reply = action === 'reply';
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        tab.postMessage({ type: 'taskdesk-open', taskId, url, reply });
        return;
      }
      await self.clients.openWindow(reply && taskId ? '/?task=' + encodeURIComponent(taskId) + '&reply=1' : url || '/');
    })(),
  );
});

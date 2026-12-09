/* DBS Operations service worker: keeps deadline reminders working when the tab
   is in the background, and focuses the task list when one is tapped. */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/tasks';
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(target);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

/* Also accept reminders from the page, so the notification renders even when
   the browser forbids the Notification constructor (Android Chrome). */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type !== 'dbs:notify' || !data.title) return;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body || '',
      tag: data.tag || 'dbs-reminder',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: '/tasks' },
    }),
  );
});

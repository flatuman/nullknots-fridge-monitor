/* Service worker: Web Push and app launch. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'Fridge Monitor', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Fridge Monitor';
  const options = {
    body: data.body || '',
    tag: data.tag || 'fridge-monitor',
    renotify: data.renotify !== false,
    requireInteraction: !!data.requireInteraction,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    vibrate: data.kind === 'alert' ? [400, 150, 400, 150, 800] : [200],
    timestamp: data.ts || Date.now(),
    data: { url: data.url || '/', alert_id: data.alert_id || null, kind: data.kind || 'info' },
  };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // Tell open tabs to refresh their state.
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      wins.forEach((w) => w.postMessage({ type: 'push', data }));
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus();
          w.postMessage({ type: 'navigate', url: target.hash || '#/alerts' });
          return;
        }
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});

// Service Worker: zeigt Push-Nachrichten an und öffnet beim Antippen den Artikel.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'campus a college', body: event.data && event.data.text() }; }
  event.waitUntil(
    self.registration.showNotification(d.title || 'Neuer Artikel', {
      body: d.body || '',
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      image: d.image,
      tag: d.tag,
      data: { url: d.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(self.clients.openWindow(url));
});

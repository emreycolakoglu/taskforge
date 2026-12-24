/**
 * TaskForge service worker — installability shim, plus Web Push.
 *
 * It exists first for one reason: keeping a service worker registered under the '/' scope so
 * browsers treat TaskForge as an installable PWA ("Add to Home Screen", desktop install).
 *
 * Web Push is the second job: the `push` and `notificationclick` handlers below are the ONLY
 * extensions. The worker still deliberately does NOT touch the network in any way:
 *  - no `fetch` handler, so every request goes straight to the browser's default network
 *    behavior — identical to there being no service worker at all;
 *  - no precache of the app shell or any asset (see `globPatterns: []` in vite.config.ts,
 *    which injects an empty list at the `self.__WB_MANIFEST` marker);
 *  - no offline fallback, no runtime caching.
 *
 * Why: the old generateSW worker precached the entire app shell. After a redeploy the
 * hashed chunks an already-open tab was running got cleaned out of the precache, and the
 * server's SPA fallback answered the resulting 404s with index.html (text/html), which the
 * module loader rejected — surfacing as a white, unstyled UI. An inert worker cannot do
 * this, because it never reads from or writes to Cache Storage.
 */
// workbox's injectManifest build (see vite.config.ts) replaces this exact marker with the
// precache manifest. With `globPatterns: []` it becomes `[]` — truthy, so `skipWaiting` is
// still called. The marker must be written this way: a bare `self.__WB_MANIFEST;` statement
// is tree-shaken out of the built worker, and workbox refuses to inject without it.
self.__WB_MANIFEST && self.skipWaiting();

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Push payloads come from the API's PushService: { title, body, url, tag }. The tag groups
// duplicate notifications in the OS UI; url is app-relative and resolved on click.
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const options = {
    body: payload.body || '',
    icon: '/icons/pwa-192.png',
    tag: payload.tag,
    data: { url: payload.url || '/inbox' },
  };
  event.waitUntil(self.registration.showNotification(payload.title || 'TaskForge', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/inbox', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const sameOrigin = windowClients.filter(
        (c) => new URL(c.url).origin === self.location.origin,
      );
      const existing = sameOrigin.find((c) => c.url === target) ?? sameOrigin[0];
      if (existing) {
        await existing.focus();
        if (existing.url !== target && 'navigate' in existing) {
          try {
            await existing.navigate(target);
          } catch {
            // Navigation not allowed for this window; leave it focused.
          }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

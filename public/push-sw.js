/*
 * Rappel de validation (SPEC-v1.11.md §5.2), importé par le service worker généré (workbox.importScripts) :
 * affiche la notification reçue, ouvre ou ramène l'app à l'appui. Jamais de donnée de santé dans le message.
 */
const DEFAULT_TITLE = 'RepEAT';
const DEFAULT_BODY = 'Pense à valider ta journée.';

/** URL de l'app (même origine, dans la portée du service worker) ; toute autre cible est ignorée. */
function appUrl(path) {
  const scope = self.registration.scope;
  try {
    const url = new URL(typeof path === 'string' ? path : '', scope);
    if (url.origin === self.location.origin && url.href.startsWith(scope)) return url.href;
  } catch {
    // URL invalide : page d'accueil.
  }
  return scope;
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 80) : DEFAULT_TITLE;
  const body = typeof data.body === 'string' && data.body ? data.body.slice(0, 200) : DEFAULT_BODY;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      tag: 'repeat-reminder',
      data: { url: appUrl(data.url ?? '#/jour') },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = appUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) {
        if (w.url.startsWith(self.registration.scope) && 'focus' in w) {
          await w.focus();
          if ('navigate' in w) await w.navigate(target).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

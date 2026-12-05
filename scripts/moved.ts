/**
 * Page « RepEAT a déménagé » servie par GitHub Pages quand l'app est hébergée ailleurs (APP_URL).
 * Pur (testé) : build-moved.ts écrit les fichiers.
 */

/** URL de l'app : https seulement, sans identifiants, sans paramètres ni fragment ; se termine par « / ». */
export function parseAppUrl(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`APP_URL invalide : ${JSON.stringify(value)}`);
  }
  if (u.protocol !== 'https:') throw new Error(`APP_URL doit être en https : ${value}`);
  if (u.username || u.password) throw new Error("APP_URL ne doit pas contenir d'identifiants");
  if (u.search || u.hash) throw new Error('APP_URL ne doit pas contenir de paramètres ni de fragment');
  return u.origin + (u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`);
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function movedFiles(appUrl: string): Record<string, string> {
  const url = parseAppUrl(appUrl);
  const href = escapeHtml(url);
  // JSON.stringify + échappement de « < » : sûr dans un fichier .js séparé comme dans une chaîne.
  const jsUrl = JSON.stringify(url).replace(/</g, '\\u003c');

  const index = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#6b3a1f">
<title>RepEAT a déménagé</title>
<style>
body{font:1.05rem/1.5 system-ui,sans-serif;background:#f8f1e8;color:#3a2412;margin:0;padding:2rem 1.25rem}
main{max-width:34rem;margin:0 auto}
h1{font-size:1.6rem}
a.bouton{display:inline-block;background:#6b3a1f;color:#fff;padding:.75rem 1.25rem;border-radius:.5rem;text-decoration:none;font-weight:600}
</style>
</head>
<body>
<main>
<h1>RepEAT a déménagé</h1>
<p>L'app est maintenant à une nouvelle adresse. Tu vas être redirigé automatiquement.</p>
<p><a class="bouton" href="${href}">Ouvrir RepEAT</a></p>
<h2>App installée sur l'écran d'accueil</h2>
<p>Sur iPhone et iPad, l'ancienne icône ne suit pas le déménagement : supprime-la, ouvre la nouvelle adresse dans Safari, puis
<strong>Partager &gt; Sur l'écran d'accueil</strong>. Sur Android, installe l'app de nouveau depuis le menu du navigateur.</p>
<h2>Tes données</h2>
<p>Elles sont sur ton compte, pas dans l'ancienne app : connecte-toi de nouveau avec ton adresse e-mail et tout est retrouvé.</p>
</main>
<script src="moved.js"></script>
</body>
</html>
`;

  const movedJs = `// Redirige vers la nouvelle adresse en gardant le fragment (#/...).
location.replace(${jsUrl} + location.hash);
`;

  // Remplace le service worker de l'ancienne app (même nom, même portée) : il se retire et recharge les fenêtres ouvertes.
  const sw = `// Service worker de fin de vie : vide les caches, recharge les fenêtres (elles affichent alors index.html), se désinscrit.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.clients.claim();
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const reloads = windows.map((client) => {
      // Adresse différente (paramètre) : sinon un simple fragment ne rechargerait pas la page.
      const url = new URL(client.url);
      url.search = '?moved';
      url.hash = '';
      return client.navigate(url.href).catch(() => {});
    });
    // Plafond : une fenêtre qui ne répond pas ne doit pas empêcher la désinscription.
    await Promise.race([Promise.all(reloads), new Promise((done) => setTimeout(done, 3000))]);
    await self.registration.unregister();
  })());
});
`;

  return { 'index.html': index, 'moved.js': movedJs, 'sw.js': sw, '404.html': index };
}

/**
 * En-têtes HTTP de sécurité (Cloudflare Pages, fichier `_headers`), sans dépendance à Vite :
 * la CSP vient de configParse.ts (source unique), le reste est listé ici.
 */
import { contentSecurityPolicy, type CloudConfig } from './configParse';

export type HeaderRule = { path: string; headers: [string, string][] };

/** Règles par chemin ; `base` commence et se termine par « / » (ex. `/` ou `/RepEAT/`). */
export function securityHeaders(config: CloudConfig | null, base: string): HeaderRule[] {
  if (!base.startsWith('/') || !base.endsWith('/')) throw new Error(`base invalide : ${base}`);
  const noCache: [string, string][] = [['Cache-Control', 'no-cache']];
  return [
    {
      path: '/*',
      headers: [
        ['Content-Security-Policy', contentSecurityPolicy(config, { header: true })],
        ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
        ['X-Content-Type-Options', 'nosniff'],
        ['X-Frame-Options', 'DENY'],
        ['Referrer-Policy', 'no-referrer'],
        // camera=(self) : scanner de codes-barres (getUserMedia) ; le reste est coupé.
        [
          'Permissions-Policy',
          'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), accelerometer=(), gyroscope=(), magnetometer=()',
        ],
        ['Cross-Origin-Opener-Policy', 'same-origin'],
        ['Cross-Origin-Resource-Policy', 'same-origin'],
      ],
    },
    // Le service worker et la page d'entrée doivent toujours être revalidés (mise à jour de l'app).
    { path: `${base}sw.js`, headers: noCache },
    // Importé par sw.js (rappel de validation, v1.11) : revalidé avec lui.
    { path: `${base}push-sw.js`, headers: noCache },
    { path: `${base}index.html`, headers: noCache },
    { path: base, headers: noCache },
    // Tutoriels vidéo (v1.23) : chemin versionné par le tag de leur release, donc immuable.
    { path: `${base}tutos/*`, headers: [['Cache-Control', 'public, max-age=31536000, immutable']] },
  ];
}

/** Format `_headers` de Cloudflare Pages : chemin, puis en-têtes indentés. */
export function formatHeadersFile(rules: HeaderRule[]): string {
  return (
    rules.map((r) => [r.path, ...r.headers.map(([k, v]) => `  ${k}: ${v}`)].join('\n')).join('\n\n') + '\n'
  );
}

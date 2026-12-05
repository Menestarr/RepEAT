/**
 * Lecture de la configuration du compte en ligne, sans dépendance à Vite :
 * partagée par l'app (config.ts) et la construction (CSP, vite.config.ts).
 */
export type CloudConfig = { url: string; publishableKey: string };

export function readCloudConfig(env: Record<string, string | undefined>): CloudConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url.replace(/\/$/, ''))) {
    throw new Error(`VITE_SUPABASE_URL invalide : ${url}`);
  }
  return { url: url.replace(/\/$/, ''), publishableKey };
}

/**
 * Content Security Policy de l'app (SPEC v1.5 §3.9), en balise <meta> (GitHub Pages n'envoie pas d'en-têtes)
 * ou en en-tête HTTP (`header: true`, Cloudflare Pages) : frame-ancestors n'est honoré que dans l'en-tête.
 * - wasm-unsafe-eval : décodeur de codes-barres (zxing-wasm), auto-hébergé ;
 * - worker-src blob: : workers créés à partir de blobs par certaines bibliothèques ;
 * - connect-src : l'origine Supabase seulement si elle est configurée.
 */
export function contentSecurityPolicy(config: CloudConfig | null, opts: { header?: boolean } = {}): string {
  const connect = ["'self'", ...(config ? [config.url] : [])];
  return [
    "default-src 'self'",
    `connect-src ${connect.join(' ')}`,
    "img-src 'self' data: blob:",
    'media-src blob:',
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    ...(opts.header ? ["frame-ancestors 'none'"] : []),
  ].join('; ');
}

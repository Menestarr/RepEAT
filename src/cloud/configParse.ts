/**
 * Lecture de la configuration du compte en ligne, sans dépendance à Vite :
 * partagée par l'app (config.ts) et la construction (CSP, en-têtes, vite.config.ts).
 */
export type CloudConfig = {
  url: string;
  publishableKey: string;
  /** Clé de site Cloudflare Turnstile (CAPTCHA de l'envoi du code), ou null si la protection n'est pas activée. */
  turnstileSiteKey: string | null;
};

/** Origine du script et de l'iframe Turnstile (documentation Cloudflare). */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

export function readCloudConfig(env: Record<string, string | undefined>): CloudConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url.replace(/\/$/, ''))) {
    throw new Error(`VITE_SUPABASE_URL invalide : ${url}`);
  }
  const turnstileSiteKey = env.VITE_TURNSTILE_SITE_KEY?.trim() || null;
  if (turnstileSiteKey !== null && !/^[0-9A-Za-z_-]{8,100}$/.test(turnstileSiteKey)) {
    throw new Error(`VITE_TURNSTILE_SITE_KEY invalide : ${turnstileSiteKey}`);
  }
  return { url: url.replace(/\/$/, ''), publishableKey, turnstileSiteKey };
}

/**
 * Content Security Policy de l'app (SPEC v1.5 §3.9), en balise <meta> et en en-tête HTTP (`_headers`, Cloudflare Pages).
 * - wasm-unsafe-eval : décodeur de codes-barres (zxing-wasm), auto-hébergé ;
 * - worker-src blob: : workers créés à partir de blobs par certaines bibliothèques ;
 * - connect-src : l'origine Supabase seulement si elle est configurée ;
 * - Turnstile (si configuré) : script et iframe de challenges.cloudflare.com.
 * frame-ancestors n'est valable qu'en en-tête HTTP : `header` l'ajoute (ignoré, et signalé, dans une balise <meta>).
 */
export function contentSecurityPolicy(config: CloudConfig | null, options: { header?: boolean } = {}): string {
  const connect = ["'self'", ...(config ? [config.url] : [])];
  const turnstile = config?.turnstileSiteKey ? [TURNSTILE_ORIGIN] : [];
  return [
    "default-src 'self'",
    `connect-src ${connect.join(' ')}`,
    "img-src 'self' data: blob:",
    // 'self' : tutoriels vidéo de l'écran Aide (v1.23), servis avec l'app.
    "media-src 'self' blob:",
    ['script-src', "'self'", "'wasm-unsafe-eval'", ...turnstile].join(' '),
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    `frame-src ${turnstile.length ? turnstile.join(' ') : "'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "manifest-src 'self'",
    ...(options.header ? ["frame-ancestors 'none'"] : []),
    'upgrade-insecure-requests',
  ].join('; ');
}

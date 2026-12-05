/**
 * Cloudflare Turnstile (v1.8) : anti-robots sur l'envoi du code. Script chargé à la demande, sans dépendance.
 * Clé absente : aucune protection, comportement inchangé.
 */
import { cloudEnabled } from './config';

export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export type TurnstileOptions = {
  sitekey: string;
  callback: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: (errorCode?: string) => void;
  language?: string;
  theme?: 'auto' | 'light' | 'dark';
  appearance?: 'always' | 'execute' | 'interaction-only';
};

export type TurnstileApi = {
  render(container: HTMLElement, options: TurnstileOptions): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_LOAD_ERROR =
  'Protection anti-robots indisponible (hors ligne ou bloquée par le navigateur). Vérifiez la connexion et réessayez.';

/** Clé de site (publique) ; null sans clé. */
export function readTurnstileSiteKey(env: Record<string, string | undefined>): string | null {
  return env.VITE_TURNSTILE_SITE_KEY?.trim() || null;
}

/** Lue ici plutôt que dans cloudConfig : même variable VITE_TURNSTILE_SITE_KEY, sans dépendre de configParse. */
export const turnstileSiteKey: string | null = cloudEnabled
  ? readTurnstileSiteKey(import.meta.env as Record<string, string | undefined>)
  : null;

type LoaderEnv = {
  doc: { createElement(tag: 'script'): HTMLScriptElement; head: { appendChild(n: Node): unknown } };
  win: { turnstile?: TurnstileApi };
};

let loading: Promise<TurnstileApi> | null = null;

/** Charge le script une seule fois ; un échec n'est pas mémorisé (nouvel essai possible). */
export function loadTurnstile(env: LoaderEnv = { doc: document, win: window }): Promise<TurnstileApi> {
  if (env.win.turnstile) return Promise.resolve(env.win.turnstile);
  if (loading) return loading;
  const p = new Promise<TurnstileApi>((resolve, reject) => {
    const s = env.doc.createElement('script');
    s.src = TURNSTILE_SCRIPT_URL;
    s.async = true;
    s.onload = () => (env.win.turnstile ? resolve(env.win.turnstile) : reject(new Error(TURNSTILE_LOAD_ERROR)));
    s.onerror = () => reject(new Error(TURNSTILE_LOAD_ERROR));
    env.doc.head.appendChild(s);
  });
  loading = p;
  p.catch(() => {
    if (loading === p) loading = null;
  });
  return p;
}

/** Réservé aux tests. */
export function resetTurnstileLoader(): void {
  loading = null;
}

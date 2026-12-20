/**
 * Appels à l'Edge Function `reel-recipe` (SPEC v1.17 §4, v1.18, v1.20) : récupération de la publication ou de la page web,
 * vidéo relayée, analyse.
 * Les erreurs sont traduites en messages lisibles ; la réponse de l'analyse est validée à nouveau ici.
 */
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import {
  isCover,
  isCode,
  isPlatform,
  validateRecipe,
  type ReelCover,
  type ReelErrorBody,
  type ReelRecipe,
  type ReelRef,
  type ReelSourceInfo,
} from '../../supabase/functions/reel-recipe/reel';
import { parseImportLink } from '../../supabase/functions/reel-recipe/web';
import { isSourceUrl } from '../domain/sourceUrl';

/** Délais côté client, au-delà de ceux de la fonction (75 s vers le service, 110 s vers le modèle). */
const TIMEOUT_MS = { source: 90_000, video: 60_000, analyze: 140_000 } as const;

export class ReelImportError extends Error {
  constructor(
    message: string,
    /** Code stable de la fonction (`expired`, `rate_limited`…), ou d'une erreur locale. */
    readonly code: string,
  ) {
    super(message);
  }
}

const MESSAGES = {
  offline: 'Hors ligne : l’import d’une recette demande une connexion.',
  auth: 'Session expirée, reconnectez-vous dans Réglages.',
  timeout: 'Le service ne répond pas, réessayez plus tard.',
  network: 'Serveur injoignable, vérifiez la connexion.',
  server: 'Import impossible pour le moment, réessayez plus tard.',
} as const;

async function httpError(res: Response): Promise<ReelImportError> {
  if (res.status === 401) return new ReelImportError(MESSAGES.auth, 'auth');
  try {
    const body = (await res.json()) as Partial<ReelErrorBody>;
    if (typeof body.message === 'string' && body.message)
      return new ReelImportError(body.message, typeof body.error === 'string' ? body.error : 'server');
  } catch {
    // corps absent ou non JSON : message générique
  }
  if (res.status === 504) return new ReelImportError(MESSAGES.timeout, 'timeout');
  return new ReelImportError(MESSAGES.server, 'server');
}

async function invoke(
  client: SupabaseClient | null,
  action: keyof typeof TIMEOUT_MS,
  body: Record<string, unknown>,
  online: boolean,
): Promise<unknown> {
  if (!online) throw new ReelImportError(MESSAGES.offline, 'offline');
  if (!client) throw new ReelImportError(MESSAGES.auth, 'auth');
  const { data, error } = await client.functions.invoke<unknown>('reel-recipe', { body: { action, ...body }, timeout: TIMEOUT_MS[action] });
  if (error instanceof FunctionsHttpError) throw await httpError(error.context as Response);
  if (error instanceof FunctionsFetchError) {
    const cause = error.context as { name?: string } | undefined;
    const timeout = cause?.name === 'AbortError' || cause?.name === 'TimeoutError';
    throw new ReelImportError(timeout ? MESSAGES.timeout : MESSAGES.network, timeout ? 'timeout' : 'network');
  }
  if (error) throw new ReelImportError(MESSAGES.server, 'server');
  return data;
}

function isSourceInfo(v: unknown): v is ReelSourceInfo {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    isPlatform(o.platform) &&
    isCode(o.platform, o.code) &&
    // Lien affiché et gardé dans la recette : canonique, de la même plateforme (page web : lien de page, pas de vidéo).
    (o.url === null || (isSourceUrl(o.url) && parseImportLink(o.url)?.platform === o.platform)) &&
    (o.caption === null || typeof o.caption === 'string') &&
    (o.owner === null || typeof o.owner === 'string') &&
    typeof o.has_video === 'boolean' &&
    typeof o.has_image === 'boolean'
  );
}

/** Légende et médias disponibles d'une publication (`url` : lien Instagram, TikTok ou d'une page web, tel que collé). */
export async function fetchReelSource(url: string, client: SupabaseClient | null, online = navigator.onLine): Promise<ReelSourceInfo> {
  const data = await invoke(client, 'source', { url }, online);
  if (!isSourceInfo(data)) throw new ReelImportError(MESSAGES.server, 'server');
  return data;
}

/** Vidéo de la publication, relayée par le serveur. */
export async function fetchReelVideo(ref: ReelRef, client: SupabaseClient | null, online = navigator.onLine): Promise<Blob> {
  const data = await invoke(client, 'video', { platform: ref.platform, code: ref.code }, online);
  if (!(data instanceof Blob) || data.size === 0) throw new ReelImportError(MESSAGES.server, 'server');
  return data;
}

/**
 * Recette extraite de la légende et des images (`frames` : JPEG en base64), et image du plat proposée (v1.24 :
 * couverture ou image de la page ; null si absente ou invalide, ou serveur antérieur).
 */
export async function analyzeReel(
  ref: ReelRef,
  frames: string[],
  client: SupabaseClient | null,
  online = navigator.onLine,
): Promise<{ recipe: ReelRecipe; cover: ReelCover | null }> {
  const data = await invoke(client, 'analyze', { platform: ref.platform, code: ref.code, frames }, online);
  const o = typeof data === 'object' && data !== null ? (data as { recipe?: unknown; cover?: unknown }) : null;
  const recipe = o ? validateRecipe(o.recipe) : null;
  if (!recipe) throw new ReelImportError(MESSAGES.server, 'server');
  return { recipe, cover: isCover(o?.cover) ? o.cover : null };
}

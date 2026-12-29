/**
 * Edge Function `reel-recipe` (SPEC v1.17 §4, v1.18, v1.20) : recette extraite d'un reel Instagram, d'une vidéo TikTok ou
 * d'une page web. Runtime Deno (Supabase Edge Runtime).
 *
 * Trois actions (POST JSON, utilisateur connecté) :
 * - `source` { url } : légende et médias de la publication, via le service de récupération (Apify), cache partagé ;
 *   lien court TikTok : correspondance gardée avec l'identifiant de la vidéo ; page web : recette structurée ou texte
 *   de la page, lus par l'acteur Apify (aucune requête du serveur vers le site) ;
 * - `video` { platform, code } : la vidéo, relayée octet par octet (les CDN n'autorisent pas la lecture depuis l'app ;
 *   TikTok : fichier du stockage Apify) ; le client en extrait des images ;
 * - `analyze` { platform, code, frames } : légende (lue en cache, jamais fournie par le client), images de la vidéo et
 *   couverture envoyées au modèle, réponse structurée validée.
 * `{ shortcode }` sans plateforme (clients v1.17) : publication Instagram.
 *
 * Variables : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (fournies par Supabase), ALLOWED_ORIGINS, APIFY_TOKEN,
 * ANTHROPIC_API_KEY ; facultatives : APIFY_ACTOR (défaut apify~instagram-scraper), APIFY_TIKTOK_ACTOR (défaut
 * clockworks~tiktok-scraper), APIFY_WEB_ACTOR (défaut apify~cheerio-scraper), REEL_MODEL (défaut claude-opus-5-5).
 * Journaux : plateforme et identifiant de la publication, action et statut, plus le motif d'une erreur de l'API du
 * modèle ; jamais d'identifiant d'utilisateur ni de jeton.
 */
import Anthropic from 'npm:@anthropic-ai/sdk@1.20.0';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import {
  captionMessage,
  imageTypeOf,
  isAlias,
  isAllowedMediaUrl,
  isApifyRedirectTarget,
  isApifyStorageUrl,
  isCode,
  isFrame,
  MAX_FRAMES,
  normalizeInstagramItems,
  normalizeTiktokItems,
  PLATFORM_LABEL,
  RECIPE_JSON_SCHEMA,
  refOf,
  SYSTEM_PROMPT,
  validateRecipe,
  WEB_SYSTEM_PROMPT,
  type ReelAnalysis,
  type ReelCover,
  type ReelErrorBody,
  type ReelPlatform,
  type ReelRef,
  type ReelSource,
  type ReelSourceInfo,
} from './reel.ts';
import { normalizeWebItems, pageMessage, parseImportLink, webActorInput, webCode, type ImportLink, type WebFailure } from './web.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Les adresses des médias renvoyées par Instagram sont signées et expirent : au-delà, nouvelle récupération. */
const MEDIA_TTL_MS = 6 * HOUR_MS;
/**
 * Cache frais : vidéos, durée de validité des médias ; page web (sans média), 24 h (une page corrigée par son site, ou
 * une page d'attente mise en cache, est relue le lendemain).
 */
const FRESH_MS: Record<ReelPlatform, number> = { instagram: MEDIA_TTL_MS, tiktok: MEDIA_TTL_MS, web: DAY_MS };
/** Légendes gardées 30 jours au plus (purge à chaque écriture). */
const CACHE_MAX_AGE_MS = 30 * DAY_MS;
const DAILY_LIMIT = { source: 20, video: 20, analyze: 20 } as const;
/** Exécution synchrone de l'acteur : le service coupe à `timeout` secondes ; le fetch attend un peu plus. */
const APIFY_RUN_TIMEOUT_S = 60;
const APIFY_FETCH_TIMEOUT_MS = 75_000;
const MEDIA_TIMEOUT_MS = 30_000;
const VIDEO_MAX_BYTES = 80 * 1024 * 1024;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Sous la limite de durée d'une fonction (150 s sur l'offre gratuite). */
const MODEL_TIMEOUT_MS = 110_000;

const env = (k: string) => Deno.env.get(k)?.trim() ?? '';
const allowedOrigins = new Set(
  env('ALLOWED_ORIGINS')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
);
const apifyToken = env('APIFY_TOKEN');
const apifyActors: Record<ReelPlatform, string> = {
  instagram: env('APIFY_ACTOR') || 'apify~instagram-scraper',
  tiktok: env('APIFY_TIKTOK_ACTOR') || 'clockworks~tiktok-scraper',
  web: env('APIFY_WEB_ACTOR') || 'apify~cheerio-scraper',
};
const anthropicKey = env('ANTHROPIC_API_KEY');
const model = env('REEL_MODEL') || 'claude-opus-5-5';
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});
// Une seule tentative : une seconde dépasserait la durée maximale de la fonction ; le client propose de réessayer.
const anthropic = anthropicKey
  ? new Anthropic({
      apiKey: anthropicKey,
      maxRetries: 0,
      timeout: MODEL_TIMEOUT_MS,
    })
  : null;

type Action = 'source' | 'video' | 'analyze';

function log(ref: ReelRef | null, action: Action | null, outcome: string, status: number): void {
  console.log(JSON.stringify({ platform: ref?.platform ?? null, code: ref?.code ?? null, action, outcome, status }));
}

function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !allowedOrigins.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const NO_STORE = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function json(
  body: ReelSourceInfo | ReelAnalysis | ReelErrorBody,
  status: number,
  cors: Record<string, string>,
  extra: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      ...extra,
      ...NO_STORE,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

class Failure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

// ---------- Limite par utilisateur ----------

/** Liste des comptes autorisés (migration 13, SPEC v1.17 §11) : les appels payants sont réservés à ces comptes. */
async function assertAllowed(userId: string): Promise<void> {
  const { data, error } = await admin.from('reel_allowlist').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Failure(403, 'not_allowed', 'L’import depuis un lien est réservé à certains comptes : ce compte n’y a pas accès.');
}

/**
 * Note l'appel payant puis compte ceux des 24 dernières heures (insertion d'abord : deux appels simultanés ne peuvent pas
 * dépasser la limite). Au-delà, l'appel est retiré et refusé.
 */
async function spend(userId: string, kind: keyof typeof DAILY_LIMIT): Promise<void> {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  // Compteurs de plus de 24 h, tous comptes confondus : rien n'est gardé au-delà (politique de confidentialité).
  await admin.from('reel_usage').delete().lt('at', since);
  const ins = await admin.from('reel_usage').insert({ user_id: userId, kind, at: new Date().toISOString() }).select('id').single();
  if (ins.error) throw ins.error;
  const { count, error } = await admin
    .from('reel_usage')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('kind', kind)
    .gte('at', since);
  if (error) throw error;
  if ((count ?? 0) > DAILY_LIMIT[kind]) {
    // Appel refusé : il ne compte pas, sinon chaque nouvel essai prolongerait le blocage.
    await admin.from('reel_usage').delete().eq('id', ins.data.id);
    const what = {
      source: 'récupérations de publication',
      video: 'téléchargements de vidéo',
      analyze: 'analyses de recette',
    }[kind];
    throw new Failure(429, 'rate_limited', `Limite atteinte : ${DAILY_LIMIT[kind]} ${what} par 24 heures. Réessayez plus tard.`, {
      'Retry-After': String(HOUR_MS / 1000),
    });
  }
}

// ---------- Cache des publications ----------

type CacheRow = { source: ReelSource; fetched_at: string };

async function readCache(ref: ReelRef): Promise<CacheRow | null> {
  const { data, error } = await admin
    .from('reel_sources')
    .select('source, fetched_at')
    .eq('platform', ref.platform)
    .eq('code', ref.code)
    .maybeSingle();
  if (error) throw error;
  return (data as CacheRow | null) ?? null;
}

const age = (row: CacheRow) => Date.now() - new Date(row.fetched_at).getTime();
const fresh = (ref: ReelRef, row: CacheRow) => age(row) < FRESH_MS[ref.platform];

async function writeCache(ref: ReelRef, source: ReelSource): Promise<void> {
  const now = new Date();
  const { error } = await admin
    .from('reel_sources')
    .upsert({ platform: ref.platform, code: ref.code, source, fetched_at: now.toISOString() }, { onConflict: 'platform,code' });
  if (error) console.error(JSON.stringify({ ...ref, outcome: 'cache_write_failed' }));
  // Correspondances des liens courts supprimées en cascade.
  await admin
    .from('reel_sources')
    .delete()
    .lt('fetched_at', new Date(now.getTime() - CACHE_MAX_AGE_MS).toISOString());
}

/** Vidéo désignée par un lien court déjà résolu ; null si inconnu. */
async function readAlias(alias: string): Promise<ReelRef | null> {
  const { data, error } = await admin.from('reel_aliases').select('platform, code').eq('alias', alias).maybeSingle();
  if (error) throw error;
  const row = data as { platform: unknown; code: unknown } | null;
  return row && row.platform === 'tiktok' && isCode('tiktok', row.code) ? { platform: 'tiktok', code: row.code } : null;
}

/** Après l'écriture du cache (clé étrangère) ; un échec fait seulement perdre le raccourci. */
async function writeAlias(alias: string, ref: ReelRef): Promise<void> {
  if (!isAlias(alias)) return;
  const { error } = await admin
    .from('reel_aliases')
    .upsert({ alias, platform: ref.platform, code: ref.code, resolved_at: new Date().toISOString() }, { onConflict: 'alias' });
  if (error) console.error(JSON.stringify({ ...ref, outcome: 'alias_write_failed' }));
}

function info(ref: ReelRef, link: ImportLink, source: ReelSource, mediaValid: boolean): ReelSourceInfo {
  return {
    platform: ref.platform,
    code: ref.code,
    // Lignes v1.17 sans lien : celui du lien collé (publication Instagram identifiée).
    url: source.url ?? (link.kind === 'short' ? null : link.url),
    caption: source.caption,
    owner: source.owner,
    has_video: mediaValid && source.video_url !== null,
    has_image: mediaValid && source.image_url !== null,
    ...(ref.platform === 'instagram' ? { shortcode: ref.code } : {}),
  };
}

/**
 * Entrée de l'acteur. Paramètres **à vérifier** sur la documentation de chaque acteur (SPEC v1.17 §4.2, v1.18 §3.2) ;
 * page web : schéma d'entrée de cheerio-scraper (SPEC v1.20 §3.2).
 */
function apifyInput(link: ImportLink): Record<string, unknown> {
  if (link.platform === 'web') return webActorInput(link.url);
  if (link.platform === 'instagram') {
    return { directUrls: [link.url], resultsType: 'posts', resultsLimit: 1, addParentData: false };
  }
  // Vidéo et couverture copiées dans le stockage Apify : les liens du CDN de TikTok ne se lisent pas hors session.
  return {
    postURLs: [link.url],
    resultsPerPage: 1,
    shouldDownloadVideos: true,
    shouldDownloadCovers: true,
    shouldDownloadSubtitles: false,
    shouldDownloadSlideshowImages: false,
  };
}

/** Exécution synchrone de l'acteur de la plateforme ; données brutes, lues de façon défensive par `normalize*`. */
async function runApify(link: ImportLink, ref: ReelRef | null): Promise<unknown> {
  const actor = apifyActors[link.platform];
  const label = link.platform === 'web' ? 'Le site' : PLATFORM_LABEL[link.platform];
  const endpoint = `https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/run-sync-get-dataset-items?timeout=${APIFY_RUN_TIMEOUT_S}`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apifyToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(apifyInput(link)),
      signal: AbortSignal.timeout(APIFY_FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') throw new Failure(504, 'timeout', `${label} ne répond pas, réessayez plus tard.`);
    throw new Failure(502, 'upstream', 'Récupération de la publication impossible, réessayez plus tard.');
  }
  if (res.status === 408) throw new Failure(504, 'timeout', `${label} ne répond pas, réessayez plus tard.`);
  if (res.status === 401 || res.status === 403) {
    console.error(JSON.stringify({ platform: link.platform, code: ref?.code ?? null, outcome: 'apify_auth', status: res.status }));
    throw new Failure(500, 'config', 'Service mal configuré.');
  }
  if (res.status === 402 || res.status === 429) throw new Failure(503, 'busy', 'Service de récupération saturé, réessayez plus tard.');
  if (!res.ok) throw new Failure(502, 'upstream', 'Récupération de la publication impossible, réessayez plus tard.');
  return await res.json();
}

/** Page web illisible : message selon la cause (SPEC v1.20 §3.1). */
const WEB_FAILURES: Record<WebFailure, [number, string, string]> = {
  blocked: [502, 'blocked', 'Ce site refuse la lecture automatique de ses pages : saisissez la recette à la main.'],
  not_found: [404, 'not_found', 'Page introuvable : vérifiez le lien.'],
  not_html: [422, 'not_html', 'Ce lien ne mène pas à une page web.'],
  empty: [422, 'empty', 'Page sans texte lisible (contenu affiché par JavaScript ou réservé aux abonnés) : saisissez la recette à la main.'],
  unreachable: [502, 'upstream', 'Page inaccessible, réessayez plus tard.'],
};

/** Publication récupérée : identifiant (lu dans la réponse pour un lien court) et contenu ; null si introuvable. */
async function fetchSource(link: ImportLink, ref: ReelRef | null): Promise<{ code: string; source: ReelSource } | null> {
  const data = await runApify(link, ref);
  if (link.platform === 'web') {
    const page = normalizeWebItems(data, link.url);
    if (!page.ok) throw new Failure(...WEB_FAILURES[page.reason]);
    return { code: await webCode(link.url), source: page.source };
  }
  if (link.platform === 'instagram') {
    const source = normalizeInstagramItems(data, link.code);
    return source ? { code: link.code, source: { ...source, url: link.url } } : null;
  }
  // Lien court : l'identifiant renvoyé fait foi, même s'il diffère d'une correspondance ancienne.
  const found = normalizeTiktokItems(data, link.kind === 'post' ? link.code : null);
  if (!found) return null;
  return link.kind === 'post' && !found.source.url ? { ...found, source: { ...found.source, url: link.url } } : found;
}

async function actionSource(body: Record<string, unknown>, userId: string, cors: Record<string, string>): Promise<Response> {
  const link = typeof body.url === 'string' ? parseImportLink(body.url) : null;
  if (!link) throw new Failure(400, 'url', 'Lien non reconnu : collez le lien d’une page de recette, d’un reel Instagram ou d’une vidéo TikTok.');
  let ref: ReelRef | null =
    link.kind === 'post'
      ? { platform: link.platform, code: link.code }
      : link.kind === 'page'
        ? { platform: 'web', code: await webCode(link.url) }
        : await readAlias(link.alias);
  const cached = ref ? await readCache(ref) : null;
  if (ref && cached && fresh(ref, cached)) {
    log(ref, 'source', link.kind === 'short' ? 'alias_cache' : 'cache', 200);
    return json(info(ref, link, cached.source, true), 200, cors);
  }
  await spend(userId, 'source');
  let found: { code: string; source: ReelSource } | null;
  try {
    found = await fetchSource(link, ref);
  } catch (e) {
    // Service ou site indisponible : la légende (page web : le contenu) en cache vaut mieux qu'une erreur (médias
    // expirés, non proposés).
    if (ref && cached && e instanceof Failure && e.status !== 500) {
      log(ref, 'source', 'stale', 200);
      return json(info(ref, link, cached.source, false), 200, cors);
    }
    throw e;
  }
  if (!found) throw new Failure(404, 'not_found', 'Publication introuvable : elle est peut-être privée ou supprimée.');
  ref = { platform: link.platform, code: found.code };
  await writeCache(ref, found.source);
  if (link.kind === 'short') await writeAlias(link.alias, ref);
  log(ref, 'source', 'apify', 200);
  return json(info(ref, link, found.source, true), 200, cors);
}

// ---------- Médias ----------

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  try {
    // Pas de redirection suivie automatiquement : une redirection pourrait sortir des hôtes autorisés.
    return await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS) });
  } catch {
    throw new Failure(502, 'upstream', 'Média de la publication indisponible.');
  }
}

async function fetchMedia(url: string, platform: ReelPlatform): Promise<Response> {
  if (!isAllowedMediaUrl(url, platform)) throw new Failure(502, 'upstream', 'Média de la publication indisponible.');
  const apify = isApifyStorageUrl(url);
  // Stockage Apify : jeton joint (accès éventuellement restreint au compte), hôte exact api.apify.com.
  let res = await get(url, apify ? { Authorization: `Bearer ${apifyToken}` } : {});
  if (apify && res.status >= 300 && res.status < 400) {
    // Fichier servi par une adresse signée (à vérifier) : une redirection suivie, vers le stockage d'Apify, sans jeton.
    const location = res.headers.get('Location');
    await res.body?.cancel();
    const target = location ? new URL(location, url).href : null;
    if (!target || !isApifyRedirectTarget(target)) throw new Failure(502, 'upstream', 'Média de la publication indisponible.');
    res = await get(target);
  }
  if (res.status === 403 || res.status === 404 || res.status === 410) {
    throw new Failure(410, 'expired', 'Lien du média expiré : relancez l’import.');
  }
  if (!res.ok || !res.body) throw new Failure(502, 'upstream', 'Média de la publication indisponible.');
  return res;
}

/** Corps borné à `max` octets : erreur dès que la taille est dépassée (en-tête absent ou faux). */
function capped(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > max) controller.error(new Error('media too large'));
        else controller.enqueue(chunk);
      },
    }),
  );
}

function tooLarge(res: Response, max: number): boolean {
  const len = Number(res.headers.get('Content-Length'));
  return Number.isFinite(len) && len > max;
}

async function actionVideo(body: Record<string, unknown>, userId: string, cors: Record<string, string>): Promise<Response> {
  const ref = refOf(body);
  if (!ref) throw new Failure(400, 'code', 'Publication inconnue.');
  const cached = await readCache(ref);
  if (!cached || age(cached) >= MEDIA_TTL_MS) throw new Failure(410, 'expired', 'Lien du média expiré : relancez l’import.');
  if (!cached.source.video_url) throw new Failure(404, 'no_video', 'Cette publication n’a pas de vidéo.');
  await spend(userId, 'video');
  const res = await fetchMedia(cached.source.video_url, ref.platform);
  if (tooLarge(res, VIDEO_MAX_BYTES)) {
    await res.body?.cancel();
    throw new Failure(413, 'too_large', 'Vidéo trop lourde pour être analysée.');
  }
  log(ref, 'video', 'relay', 200);
  // application/octet-stream : supabase-js renvoie alors un Blob au client.
  return new Response(capped(res.body!, VIDEO_MAX_BYTES), {
    status: 200,
    headers: {
      ...cors,
      ...NO_STORE,
      'Content-Type': 'application/octet-stream',
    },
  });
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Couverture de la publication, facultative : toute erreur la fait simplement ignorer. */
async function cover(platform: ReelPlatform, source: ReelSource, mediaValid: boolean): Promise<ReelCover | null> {
  if (!mediaValid || !source.image_url) return null;
  try {
    const res = await fetchMedia(source.image_url, platform);
    if (tooLarge(res, IMAGE_MAX_BYTES)) {
      await res.body?.cancel();
      return null;
    }
    const bytes = new Uint8Array(await new Response(capped(res.body!, IMAGE_MAX_BYTES)).arrayBuffer());
    const type = imageTypeOf(bytes);
    return type ? { type, data: base64(bytes) } : null;
  } catch {
    return null;
  }
}

// ---------- Analyse ----------

async function actionAnalyze(body: Record<string, unknown>, userId: string, cors: Record<string, string>): Promise<Response> {
  const ref = refOf(body);
  if (!ref) throw new Failure(400, 'code', 'Publication inconnue.');
  const frames = Array.isArray(body.frames) ? body.frames : [];
  // Page web : aucune vidéo, rien d'autre que le contenu lu par le serveur.
  const maxFrames = ref.platform === 'web' ? 0 : MAX_FRAMES;
  if (frames.length > maxFrames || !frames.every(isFrame)) throw new Failure(400, 'frames', 'Images de la vidéo invalides.');
  const cached = await readCache(ref);
  if (!cached) throw new Failure(410, 'expired', 'Publication à récupérer de nouveau : relancez l’import.');
  const image = await cover(ref.platform, cached.source, age(cached) < MEDIA_TTL_MS);
  if (!cached.source.caption && frames.length === 0 && !image) {
    throw new Failure(422, 'empty', 'Ni légende ni image à analyser dans cette publication.');
  }
  await spend(userId, 'analyze');

  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    {
      type: 'text',
      text:
        ref.platform === 'web'
          ? pageMessage(cached.source.owner, cached.source.caption)
          : captionMessage(ref.platform, cached.source.caption, cached.source.owner),
    },
  ];
  if (frames.length > 0) {
    content.push({
      type: 'text',
      text: `Images de la vidéo, dans l'ordre (${frames.length}) :`,
    });
    for (const data of frames as string[])
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data },
      });
  }
  if (image) {
    content.push({ type: 'text', text: 'Image de couverture :' });
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: image.type, data: image.data },
    });
  }
  content.push({ type: 'text', text: 'Extrais la recette selon les règles.' });

  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await anthropic!.beta.messages.create({
      model,
      max_tokens: 16_000,
      // Refus du modèle : la même requête repart sur un modèle de repli choisi par le service (SPEC v1.17 §4.4).
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: 'medium',
        format: {
          type: 'json_schema',
          schema: RECIPE_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      },
      system: ref.platform === 'web' ? WEB_SYSTEM_PROMPT : SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    // Motif donné par l'API (type, code, message, identifiant de requête) : sans lui, un 400 est indiagnosticable.
    const api = e instanceof Anthropic.APIError ? e : null;
    console.error(
      JSON.stringify({
        ...ref,
        outcome: 'model_error',
        status: api?.status ?? null,
        type: api?.type ?? null,
        error_code: api?.errorCode ?? null,
        request_id: api?.requestID ?? null,
        name: e instanceof Error ? e.name : null,
        message: (api?.apiMessage ?? (e instanceof Error ? e.message : '')).slice(0, 300),
      }),
    );
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw new Failure(504, 'timeout', 'L’analyse a pris trop de temps, réessayez.');
    // Crédit épuisé ou plafond mensuel : réessayer dans quelques minutes ne sert à rien.
    if (api?.status === 402 || api?.type === 'billing_error' || api?.errorCode === 'enforced_spend_limit_reached') {
      throw new Failure(503, 'billing', 'Crédit du service d’analyse épuisé : prévenez l’administrateur.');
    }
    if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError) {
      throw new Failure(503, 'busy', 'Service d’analyse saturé, réessayez dans quelques minutes.');
    }
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      throw new Failure(500, 'config', 'Service mal configuré.');
    }
    throw new Failure(502, 'model', 'Analyse impossible pour le moment, réessayez plus tard.');
  }
  if (message.stop_reason === 'refusal') throw new Failure(422, 'refused', 'Cette publication ne peut pas être analysée.');
  const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  let parsed: unknown;
  try {
    parsed = message.stop_reason === 'end_turn' ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const recipe = validateRecipe(parsed);
  if (!recipe) {
    console.error(
      JSON.stringify({
        ...ref,
        outcome: 'model_output',
        stop_reason: message.stop_reason,
      }),
    );
    throw new Failure(502, 'model', 'Réponse d’analyse illisible, réessayez.');
  }
  log(ref, 'analyze', recipe.is_recipe ? 'recipe' : 'no_recipe', 200);
  // Image du plat proposée au client (v1.25) : couverture de la publication, ou image de la page (jamais envoyée au
  // modèle : elle n'apporte rien à l'extraction et coûterait des jetons).
  const proposed = ref.platform === 'web' ? (cached.source.image ?? null) : image;
  return json({ ...ref, recipe, cover: recipe.is_recipe ? proposed : null }, 200, cors);
}

// ---------- Point d'entrée ----------

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const cors = corsHeaders(origin);
  // Navigateur d'une origine non autorisée : refus, même pour le prévol.
  if (origin && !cors['Access-Control-Allow-Origin']) return new Response(null, { status: 403 });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const fail = (f: Failure) => json({ error: f.code, message: f.message }, f.status, cors, f.headers);
  if (req.method !== 'POST')
    return fail(
      new Failure(405, 'method', 'Méthode non autorisée.', {
        Allow: 'POST, OPTIONS',
      }),
    );
  const missing = [!apifyToken && 'APIFY_TOKEN', !anthropic && 'ANTHROPIC_API_KEY'].filter(Boolean);
  if (missing.length > 0) {
    console.error(JSON.stringify({ outcome: 'config', missing }));
    return fail(new Failure(500, 'config', 'Service mal configuré.'));
  }

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const { data: auth, error: authError } = token ? await admin.auth.getUser(token) : { data: null, error: true };
  const userId = auth?.user?.id;
  if (authError || !userId) return fail(new Failure(401, 'auth', 'Session expirée, reconnectez-vous.'));

  let body: Record<string, unknown> = {};
  try {
    const b: unknown = await req.json();
    if (typeof b === 'object' && b !== null && !Array.isArray(b)) body = b as Record<string, unknown>;
  } catch {
    // corps absent ou non JSON : action inconnue
  }
  const action = (['source', 'video', 'analyze'] as const).find((a) => a === body.action) ?? null;
  const ref = refOf(body);
  try {
    await assertAllowed(userId);
    if (action === 'source') return await actionSource(body, userId, cors);
    if (action === 'video') return await actionVideo(body, userId, cors);
    if (action === 'analyze') return await actionAnalyze(body, userId, cors);
    throw new Failure(400, 'action', 'Action inconnue.');
  } catch (e) {
    if (e instanceof Failure) {
      log(ref, action, e.code, e.status);
      return fail(e);
    }
    log(ref, action, 'server', 500);
    return fail(new Failure(500, 'server', 'Erreur du service, réessayez plus tard.'));
  }
});

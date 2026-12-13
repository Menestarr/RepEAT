/**
 * Edge Function `reel-recipe` (SPEC v1.17 §4) : recette extraite d'un reel Instagram. Runtime Deno (Supabase Edge Runtime).
 *
 * Trois actions (POST JSON, utilisateur connecté) :
 * - `source` { url } : légende et médias de la publication, via le service de récupération (Apify), cache partagé ;
 * - `video` { shortcode } : la vidéo, relayée octet par octet (le CDN d'Instagram n'autorise pas la lecture depuis
 *   l'app) ; le client en extrait des images ;
 * - `analyze` { shortcode, frames } : légende (lue en cache, jamais fournie par le client), images de la vidéo et
 *   couverture envoyées au modèle, réponse structurée validée.
 *
 * Variables : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (fournies par Supabase), ALLOWED_ORIGINS, APIFY_TOKEN,
 * ANTHROPIC_API_KEY ; facultatives : APIFY_ACTOR (défaut apify~instagram-scraper), REEL_MODEL (défaut claude-opus-5-5).
 * Journaux : identifiant de la publication, action et statut seulement, jamais d'identifiant d'utilisateur ni de jeton.
 */
import Anthropic from 'npm:@anthropic-ai/sdk@1.20.0';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import {
  captionMessage,
  isAllowedMediaUrl,
  isFrame,
  isShortcode,
  MAX_FRAMES,
  normalizeApifyItems,
  parseReelLink,
  RECIPE_JSON_SCHEMA,
  SYSTEM_PROMPT,
  validateRecipe,
  type ReelAnalysis,
  type ReelErrorBody,
  type ReelSource,
  type ReelSourceInfo,
} from './reel.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Les adresses des médias renvoyées par Instagram sont signées et expirent : au-delà, nouvelle récupération. */
const MEDIA_TTL_MS = 6 * HOUR_MS;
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
const apifyActor = env('APIFY_ACTOR') || 'apify~instagram-scraper';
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

function log(shortcode: string | null, action: Action | null, outcome: string, status: number): void {
  console.log(JSON.stringify({ shortcode, action, outcome, status }));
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

/** Liste des comptes autorisés (migration 11, SPEC v1.17 §11) : les appels payants sont réservés à ces comptes. */
async function assertAllowed(userId: string): Promise<void> {
  const { data, error } = await admin.from('reel_allowlist').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Failure(403, 'not_allowed', 'L’import d’un reel est réservé à certains comptes : ce compte n’y a pas accès.');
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
      source: 'récupérations de reel',
      video: 'téléchargements de vidéo',
      analyze: 'analyses de reel',
    }[kind];
    throw new Failure(429, 'rate_limited', `Limite atteinte : ${DAILY_LIMIT[kind]} ${what} par 24 heures. Réessayez plus tard.`, {
      'Retry-After': String(HOUR_MS / 1000),
    });
  }
}

// ---------- Cache des publications ----------

type CacheRow = { source: ReelSource; fetched_at: string };

async function readCache(shortcode: string): Promise<CacheRow | null> {
  const { data, error } = await admin.from('reel_sources').select('source, fetched_at').eq('shortcode', shortcode).maybeSingle();
  if (error) throw error;
  return (data as CacheRow | null) ?? null;
}

const age = (row: CacheRow) => Date.now() - new Date(row.fetched_at).getTime();

async function writeCache(shortcode: string, source: ReelSource): Promise<void> {
  const now = new Date();
  const { error } = await admin.from('reel_sources').upsert({ shortcode, source, fetched_at: now.toISOString() });
  if (error) console.error(JSON.stringify({ shortcode, outcome: 'cache_write_failed' }));
  await admin
    .from('reel_sources')
    .delete()
    .lt('fetched_at', new Date(now.getTime() - CACHE_MAX_AGE_MS).toISOString());
}

function info(shortcode: string, source: ReelSource, mediaValid: boolean): ReelSourceInfo {
  return {
    shortcode,
    caption: source.caption,
    owner: source.owner,
    has_video: mediaValid && source.video_url !== null,
    has_image: mediaValid && source.image_url !== null,
  };
}

/**
 * Exécution synchrone de l'acteur Apify sur une publication. Point d'accès, paramètres d'entrée et champs de sortie
 * **à vérifier** sur la documentation de l'acteur (SPEC v1.17 §4.2) : `normalizeApifyItems` lit la sortie de façon
 * défensive.
 */
async function fetchApify(url: string, shortcode: string): Promise<ReelSource | null> {
  const endpoint = `https://api.apify.com/v2/acts/${encodeURIComponent(apifyActor)}/run-sync-get-dataset-items?timeout=${APIFY_RUN_TIMEOUT_S}`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apifyToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        directUrls: [url],
        resultsType: 'posts',
        resultsLimit: 1,
        addParentData: false,
      }),
      signal: AbortSignal.timeout(APIFY_FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError')
      throw new Failure(504, 'timeout', 'Instagram ne répond pas, réessayez plus tard.');
    throw new Failure(502, 'upstream', 'Récupération du reel impossible, réessayez plus tard.');
  }
  if (res.status === 408) throw new Failure(504, 'timeout', 'Instagram ne répond pas, réessayez plus tard.');
  if (res.status === 401 || res.status === 403) {
    console.error(JSON.stringify({ shortcode, outcome: 'apify_auth', status: res.status }));
    throw new Failure(500, 'config', 'Service mal configuré.');
  }
  if (res.status === 402 || res.status === 429) throw new Failure(503, 'busy', 'Service de récupération saturé, réessayez plus tard.');
  if (!res.ok) throw new Failure(502, 'upstream', 'Récupération du reel impossible, réessayez plus tard.');
  return normalizeApifyItems(await res.json(), shortcode);
}

async function actionSource(body: Record<string, unknown>, userId: string, cors: Record<string, string>): Promise<Response> {
  const link = typeof body.url === 'string' ? parseReelLink(body.url) : null;
  if (!link) throw new Failure(400, 'url', 'Lien Instagram non reconnu : collez le lien d’un reel ou d’une publication.');
  const { shortcode, url } = link;
  const cached = await readCache(shortcode);
  if (cached && age(cached) < MEDIA_TTL_MS) {
    log(shortcode, 'source', 'cache', 200);
    return json(info(shortcode, cached.source, true), 200, cors);
  }
  await spend(userId, 'source');
  let source: ReelSource | null;
  try {
    source = await fetchApify(url, shortcode);
  } catch (e) {
    // Service indisponible : la légende en cache vaut mieux qu'une erreur (médias expirés, non proposés).
    if (cached && e instanceof Failure && e.status !== 500) {
      log(shortcode, 'source', 'stale', 200);
      return json(info(shortcode, cached.source, false), 200, cors);
    }
    throw e;
  }
  if (!source) throw new Failure(404, 'not_found', 'Publication introuvable : elle est peut-être privée ou supprimée.');
  await writeCache(shortcode, source);
  log(shortcode, 'source', 'apify', 200);
  return json(info(shortcode, source, true), 200, cors);
}

// ---------- Médias ----------

async function fetchMedia(url: string): Promise<Response> {
  if (!isAllowedMediaUrl(url)) throw new Failure(502, 'upstream', 'Média du reel indisponible.');
  let res: Response;
  try {
    // Pas de redirection suivie : une redirection pourrait sortir des CDN autorisés.
    res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
    });
  } catch {
    throw new Failure(502, 'upstream', 'Média du reel indisponible.');
  }
  if (res.status === 403 || res.status === 404 || res.status === 410) {
    throw new Failure(410, 'expired', 'Lien du média expiré : relancez l’import.');
  }
  if (!res.ok || !res.body) throw new Failure(502, 'upstream', 'Média du reel indisponible.');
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
  const shortcode = body.shortcode;
  if (!isShortcode(shortcode)) throw new Failure(400, 'shortcode', 'Publication inconnue.');
  const cached = await readCache(shortcode);
  if (!cached || age(cached) >= MEDIA_TTL_MS) throw new Failure(410, 'expired', 'Lien du média expiré : relancez l’import.');
  if (!cached.source.video_url) throw new Failure(404, 'no_video', 'Cette publication n’a pas de vidéo.');
  await spend(userId, 'video');
  const res = await fetchMedia(cached.source.video_url);
  if (tooLarge(res, VIDEO_MAX_BYTES)) throw new Failure(413, 'too_large', 'Vidéo trop lourde pour être analysée.');
  log(shortcode, 'video', 'relay', 200);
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

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Couverture de la publication, facultative : toute erreur la fait simplement ignorer. */
async function cover(source: ReelSource, fresh: boolean): Promise<{ type: ImageType; data: string } | null> {
  if (!fresh || !source.image_url) return null;
  try {
    const res = await fetchMedia(source.image_url);
    const type = res.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() as ImageType | undefined;
    if (!type || !IMAGE_TYPES.includes(type) || tooLarge(res, IMAGE_MAX_BYTES)) {
      await res.body?.cancel();
      return null;
    }
    const bytes = new Uint8Array(await new Response(capped(res.body!, IMAGE_MAX_BYTES)).arrayBuffer());
    return { type, data: base64(bytes) };
  } catch {
    return null;
  }
}

// ---------- Analyse ----------

async function actionAnalyze(body: Record<string, unknown>, userId: string, cors: Record<string, string>): Promise<Response> {
  const shortcode = body.shortcode;
  if (!isShortcode(shortcode)) throw new Failure(400, 'shortcode', 'Publication inconnue.');
  const frames = Array.isArray(body.frames) ? body.frames : [];
  if (frames.length > MAX_FRAMES || !frames.every(isFrame)) throw new Failure(400, 'frames', 'Images de la vidéo invalides.');
  const cached = await readCache(shortcode);
  if (!cached) throw new Failure(410, 'expired', 'Publication à récupérer de nouveau : relancez l’import.');
  const image = await cover(cached.source, age(cached) < MEDIA_TTL_MS);
  if (!cached.source.caption && frames.length === 0 && !image) {
    throw new Failure(422, 'empty', 'Ni légende ni image à analyser dans cette publication.');
  }
  await spend(userId, 'analyze');

  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    {
      type: 'text',
      text: captionMessage(cached.source.caption, cached.source.owner),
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
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw new Failure(504, 'timeout', 'L’analyse a pris trop de temps, réessayez.');
    if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError) {
      throw new Failure(503, 'busy', 'Service d’analyse saturé, réessayez dans quelques minutes.');
    }
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error(JSON.stringify({ shortcode, outcome: 'model_auth' }));
      throw new Failure(500, 'config', 'Service mal configuré.');
    }
    console.error(
      JSON.stringify({
        shortcode,
        outcome: 'model_error',
        status: e instanceof Anthropic.APIError ? e.status : null,
      }),
    );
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
        shortcode,
        outcome: 'model_output',
        stop_reason: message.stop_reason,
      }),
    );
    throw new Failure(502, 'model', 'Réponse d’analyse illisible, réessayez.');
  }
  log(shortcode, 'analyze', recipe.is_recipe ? 'recipe' : 'no_recipe', 200);
  return json({ shortcode, recipe }, 200, cors);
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
  const shortcode = isShortcode(body.shortcode) ? body.shortcode : null;
  try {
    await assertAllowed(userId);
    if (action === 'source') return await actionSource(body, userId, cors);
    if (action === 'video') return await actionVideo(body, userId, cors);
    if (action === 'analyze') return await actionAnalyze(body, userId, cors);
    throw new Failure(400, 'action', 'Action inconnue.');
  } catch (e) {
    if (e instanceof Failure) {
      log(shortcode, action, e.code, e.status);
      return fail(e);
    }
    log(shortcode, action, 'server', 500);
    return fail(new Failure(500, 'server', 'Erreur du service, réessayez plus tard.'));
  }
});

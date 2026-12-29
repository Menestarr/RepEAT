/**
 * Edge Function `off-product` (SPEC v1.5 §4.1) : proxy authentifié vers Open Food Facts,
 * avec limite par utilisateur et cache partagé. Runtime Deno (Supabase Edge Runtime).
 * v1.7 §3, v1.26 : valeurs d'OFF enregistrées dans la base commune (scan noté) ; la réponse est le produit de la base
 * commune, corrections des utilisateurs comprises.
 *
 * Variables : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (fournies par Supabase),
 * OFF_CONTACT (contact du User-Agent exigé par OFF), ALLOWED_ORIGINS (origines du front,
 * séparées par des virgules).
 * Journaux : code-barres et statut seulement, jamais d'identifiant ni de jeton.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { isBarcodeParam, normalizeOff, OFF_FIELDS, offModified, productFromRow, type OffErrorBody, type OffLookup } from './normalize.ts';

const APP_VERSION = '1.26.0';
const OFF_TIMEOUT_MS = 8_000;
const HOURLY_LIMIT = 30;
const HOUR_MS = 3_600_000;
const FOUND_TTL_MS = 30 * 24 * HOUR_MS;
const NOT_FOUND_TTL_MS = 24 * HOUR_MS;

const env = (k: string) => Deno.env.get(k)?.trim() ?? '';
const allowedOrigins = new Set(
  env('ALLOWED_ORIGINS')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
);
const offContact = env('OFF_CONTACT');
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Outcome = 'cache' | 'off' | 'stale' | 'not_found' | 'community' | 'error';

function log(barcode: string, outcome: Outcome, status: number): void {
  console.log(JSON.stringify({ barcode, outcome, status }));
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

function json(body: OffLookup | OffErrorBody, status: number, cors: Record<string, string>, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, ...extra, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

function fail(status: number, error: string, message: string, cors: Record<string, string>, extra?: Record<string, string>) {
  return json({ error, message }, status, cors, extra);
}

/** Note la recherche puis compte celles de l'heure écoulée (insertion d'abord : pas de course entre deux appels). */
async function overLimit(userId: string): Promise<boolean> {
  const since = new Date(Date.now() - HOUR_MS).toISOString();
  await admin.from('api_usage').delete().eq('user_id', userId).lt('at', since);
  const ins = await admin.from('api_usage').insert({ user_id: userId, at: new Date().toISOString() });
  if (ins.error) throw ins.error;
  const { count, error } = await admin
    .from('api_usage')
    .select('user_id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('at', since);
  if (error) throw error;
  return (count ?? 0) > HOURLY_LIMIT;
}

type CacheRow = { payload: unknown; fetched_at: string };

async function readCache(barcode: string): Promise<CacheRow | null> {
  const { data, error } = await admin.from('off_products').select('payload, fetched_at').eq('barcode', barcode).maybeSingle();
  if (error) throw error;
  return (data as CacheRow | null) ?? null;
}

function isFresh(barcode: string, row: CacheRow): boolean {
  const ttl = normalizeOff(barcode, row.payload).found ? FOUND_TTL_MS : NOT_FOUND_TTL_MS;
  return Date.now() - new Date(row.fetched_at).getTime() < ttl;
}

/** Réponse OFF filtrée par `fields`, telle qu'enregistrée en cache ; `{ status: 0 }` si introuvable. */
async function fetchOff(barcode: string): Promise<unknown> {
  const url = `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=${OFF_FIELDS.join(',')}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': `RepEAT/${APP_VERSION} (${offContact})`, Accept: 'application/json' },
    signal: AbortSignal.timeout(OFF_TIMEOUT_MS),
  });
  if (res.status === 404) return { status: 0 };
  if (!res.ok) throw new Error(`OFF ${res.status}`);
  return await res.json();
}

/** Produit de la base commune, ou null (absent, ou base indisponible : signalé au journal). */
async function readProduct(barcode: string): Promise<Extract<OffLookup, { found: true }> | null> {
  const { data, error } = await admin
    .from('products')
    .select('barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity, source, status, scan_count, disputed')
    .eq('barcode', barcode)
    .maybeSingle();
  if (error) {
    console.error(JSON.stringify({ barcode, outcome: 'products_read_failed' }));
    return null;
  }
  const row = data ? productFromRow(data as Record<string, unknown>) : null;
  return row && { found: true, ...row };
}

/**
 * Résultat final d'une recherche : valeurs d'OFF enregistrées avec le scan de l'utilisateur, puis produit de la base
 * commune, qui tient compte des corrections des utilisateurs (SPEC v1.26). Un échec de la base commune n'empêche pas
 * la réponse : celle d'OFF, telle quelle.
 */
async function withCommunity(result: OffLookup, userId: string, modified = 0): Promise<OffLookup> {
  const barcode = result.found ? result.product.barcode : result.barcode;
  if (result.found) {
    const { error } = await admin.rpc('save_off_product', { p: { ...result.product, modified }, uid: userId });
    if (error) {
      console.error(JSON.stringify({ barcode, outcome: 'products_write_failed' }));
      return result;
    }
  }
  const known = await readProduct(barcode);
  if (!known) return result;
  if (known.community) log(barcode, 'community', 200);
  return known;
}

async function lookup(barcode: string, userId: string, cors: Record<string, string>): Promise<Response> {
  const cached = await readCache(barcode);
  if (cached && isFresh(barcode, cached)) {
    log(barcode, 'cache', 200);
    return json(await withCommunity(normalizeOff(barcode, cached.payload), userId, offModified(cached.payload)), 200, cors);
  }
  let payload: unknown;
  try {
    payload = await fetchOff(barcode);
  } catch (e) {
    const timeout = e instanceof DOMException && e.name === 'TimeoutError';
    // OFF indisponible : un cache expiré vaut mieux qu'une erreur.
    if (cached) {
      log(barcode, 'stale', 200);
      return json(await withCommunity(normalizeOff(barcode, cached.payload), userId, offModified(cached.payload)), 200, cors);
    }
    // Jamais demandé à OFF, mais connu de la base commune (import, autres utilisateurs).
    const known = await readProduct(barcode);
    if (known) {
      log(barcode, 'community', 200);
      return json(known, 200, cors);
    }
    log(barcode, 'error', timeout ? 504 : 502);
    return timeout
      ? fail(504, 'timeout', 'Open Food Facts ne répond pas, réessayez plus tard.', cors)
      : fail(502, 'upstream', 'Open Food Facts est indisponible, réessayez plus tard.', cors);
  }
  const result = normalizeOff(barcode, payload);
  const { error } = await admin
    .from('off_products')
    .upsert({ barcode, payload: result.found ? payload : { status: 0 }, fetched_at: new Date().toISOString() });
  if (error) console.error(JSON.stringify({ barcode, outcome: 'cache_write_failed' }));
  log(barcode, result.found ? 'off' : 'not_found', 200);
  return json(await withCommunity(result, userId, offModified(payload)), 200, cors);
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const cors = corsHeaders(origin);
  // Navigateur d'une origine non autorisée : refus, même pour le prévol.
  if (origin && !cors['Access-Control-Allow-Origin']) return new Response(null, { status: 403 });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return fail(405, 'method', 'Méthode non autorisée.', cors, { Allow: 'POST, OPTIONS' });
  if (!offContact) {
    console.error(JSON.stringify({ outcome: 'config', missing: 'OFF_CONTACT' }));
    return fail(500, 'config', 'Service mal configuré.', cors);
  }

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const { data: auth, error: authError } = token ? await admin.auth.getUser(token) : { data: null, error: true };
  const userId = auth?.user?.id;
  if (authError || !userId) return fail(401, 'auth', 'Session expirée, reconnectez-vous.', cors);

  let barcode: unknown;
  try {
    barcode = ((await req.json()) as { barcode?: unknown } | null)?.barcode;
  } catch {
    barcode = undefined;
  }
  if (!isBarcodeParam(barcode)) return fail(400, 'barcode', 'Le code-barres doit contenir 8 à 14 chiffres.', cors);

  try {
    if (await overLimit(userId)) {
      log(barcode, 'error', 429);
      return fail(429, 'rate_limited', `Limite atteinte : ${HOURLY_LIMIT} recherches par heure. Réessayez plus tard.`, cors, {
        'Retry-After': String(HOUR_MS / 1000),
      });
    }
    return await lookup(barcode, userId, cors);
  } catch {
    log(barcode, 'error', 500);
    return fail(500, 'server', 'Erreur du service, réessayez plus tard.', cors);
  }
});

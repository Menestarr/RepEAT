/**
 * Edge Function `reel-admin` : liste des comptes autorisés à importer depuis un lien (SPEC v1.21), produits de la base
 * commune à trancher (SPEC v1.26 §6). Nom gardé de la v1.21 : les apps installées l'appellent.
 * Runtime Deno (Supabase Edge Runtime).
 *
 * Actions (POST JSON, utilisateur connecté) :
 * - `status` : le compte connecté est-il administrateur (adresse confirmée dans le secret ADMIN_EMAILS) ;
 * - `list`, `grant` { email, note? }, `revoke` { email } : administrateurs seulement (403 sinon) ;
 * - `products` { barcode? }, `product_decide` { barcode, name, brand, kcal, prot, carb, fat, per },
 *   `product_unlock` { barcode } : administrateurs seulement.
 *
 * Variables : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (fournies par Supabase), ALLOWED_ORIGINS, ADMIN_EMAILS (vide ou
 * absente : personne n'est administrateur).
 * Journaux : action, résultat et statut seulement, jamais d'adresse ni d'identifiant.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { ADMIN_ACTIONS, cleanNote, isBarcode, isGrantOutcome, normalizeEmail, parseAdminEmails, parseDecision, type AdminAction } from './admin.ts';

const env = (k: string) => Deno.env.get(k)?.trim() ?? '';
const allowedOrigins = new Set(
  env('ALLOWED_ORIGINS')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
);
const admins = parseAdminEmails(env('ADMIN_EMAILS'));
const service = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

class Failure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function log(action: AdminAction | null, outcome: string, status: number): void {
  console.log(JSON.stringify({ action, outcome, status }));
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

function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

const badBarcode = () => new Failure(400, 'barcode', 'Le code-barres doit contenir 8 à 14 chiffres.');
const notAdmin = () => new Failure(403, 'not_admin', 'Réservé aux administrateurs.');

async function run(action: AdminAction, body: Record<string, unknown>, isAdmin: boolean): Promise<unknown> {
  if (action === 'status') return { admin: isAdmin };
  if (!isAdmin) throw notAdmin();
  if (action === 'list') {
    const { data, error } = await service.rpc('reel_admin_list');
    if (error) throw error;
    return { entries: data ?? [] };
  }
  if (action === 'products') {
    if (body.barcode !== undefined && !isBarcode(body.barcode)) throw badBarcode();
    const { data, error } = await service.rpc('product_admin_list', { p_barcode: body.barcode ?? null });
    if (error) throw error;
    return { products: data ?? [] };
  }
  if (action === 'product_decide') {
    const d = parseDecision(body);
    if (!d) throw new Failure(400, 'values', 'Valeurs invalides : nom, kcal, protéines, glucides et lipides sont obligatoires.');
    const { data, error } = await service.rpc('product_admin_decide', {
      p_barcode: d.barcode, p_name: d.name, p_brand: d.brand, p_kcal: d.kcal, p_prot: d.prot, p_carb: d.carb, p_fat: d.fat, p_per: d.per,
    });
    if (error) throw error;
    if (data !== true) throw new Failure(404, 'unknown', 'Produit absent de la base commune.');
    return { ok: true };
  }
  if (action === 'product_unlock') {
    if (!isBarcode(body.barcode)) throw badBarcode();
    const { data, error } = await service.rpc('product_admin_unlock', { p_barcode: body.barcode });
    if (error) throw error;
    return { ok: data === true };
  }
  const email = normalizeEmail(body.email);
  if (!email) throw new Failure(400, 'email', 'Adresse e-mail invalide.');
  if (action === 'grant') {
    const note = cleanNote(body.note);
    if (note === null) throw new Failure(400, 'note', 'Note trop longue (200 caractères au plus).');
    const { data, error } = await service.rpc('reel_admin_grant', { p_email: email, p_note: note });
    if (error) throw error;
    if (!isGrantOutcome(data)) throw new Error('unexpected grant outcome');
    if (data === 'unknown') {
      throw new Failure(404, 'unknown', 'Aucun compte avec cette adresse : la personne doit d’abord se connecter une fois à l’app.');
    }
    return { outcome: data };
  }
  const { data, error } = await service.rpc('reel_admin_revoke', { p_email: email });
  if (error) throw error;
  return { removed: data === true };
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const cors = corsHeaders(origin);
  if (origin && !cors['Access-Control-Allow-Origin']) return new Response(null, { status: 403 });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const fail = (f: Failure) => json({ error: f.code, message: f.message }, f.status, cors);
  if (req.method !== 'POST') return fail(new Failure(405, 'method', 'Méthode non autorisée.'));

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const { data: auth, error: authError } = token ? await service.auth.getUser(token) : { data: null, error: true };
  const user = auth?.user;
  if (authError || !user) return fail(new Failure(401, 'auth', 'Session expirée, reconnectez-vous.'));
  // Adresse confirmée seulement : une adresse non vérifiée ne prouve rien.
  const email = user.email_confirmed_at ? normalizeEmail(user.email) : null;
  const isAdmin = email !== null && admins.has(email);

  let body: Record<string, unknown> = {};
  try {
    const b: unknown = await req.json();
    if (typeof b === 'object' && b !== null && !Array.isArray(b)) body = b as Record<string, unknown>;
  } catch {
    // corps absent ou non JSON : action inconnue
  }
  const action = ADMIN_ACTIONS.find((a) => a === body.action) ?? null;
  try {
    if (!action) throw new Failure(400, 'action', 'Action inconnue.');
    const result = await run(action, body, isAdmin);
    log(action, 'ok', 200);
    return json(result, 200, cors);
  } catch (e) {
    if (e instanceof Failure) {
      log(action, e.code, e.status);
      return fail(e);
    }
    log(action, 'server', 500);
    return fail(new Failure(500, 'server', 'Erreur du service, réessayez plus tard.'));
  }
});

/**
 * Administration : comptes autorisés à importer depuis un lien (SPEC v1.21), produits de la base commune à trancher
 * (SPEC v1.26 §6). Module pur, sans API Deno : partagé par l'Edge Function `reel-admin`, le client et les tests.
 */

const MAX_EMAIL = 254;
export const MAX_NOTE = 200;

export const ADMIN_ACTIONS = ['status', 'list', 'grant', 'revoke', 'products', 'product_decide', 'product_unlock'] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

export type AdminEntry = { email: string; note: string; added_at: string };
export type GrantOutcome = 'added' | 'exists' | 'unknown';
export type AdminErrorBody = { error: string; message: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Adresse saisie, en minuscules ; null si elle n'a pas la forme d'une adresse. */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  return e.length <= MAX_EMAIL && EMAIL.test(e) ? e : null;
}

/** Secret ADMIN_EMAILS : adresses séparées par des virgules, points-virgules ou espaces ; entrées invalides ignorées. */
export function parseAdminEmails(raw: string): Set<string> {
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map(normalizeEmail)
      .filter((e): e is string => e !== null),
  );
}

/** Repère libre : sans caractère de contrôle, espaces repliés ; null si trop long ou d'un autre type. */
export function cleanNote(v: unknown): string | null {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length <= MAX_NOTE ? s : null;
}

export function isAdminEntry(v: unknown): v is AdminEntry {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.email === 'string' && typeof o.note === 'string' && typeof o.added_at === 'string';
}

export function isGrantOutcome(v: unknown): v is GrantOutcome {
  return v === 'added' || v === 'exists' || v === 'unknown';
}

// ---------- Produits de la base commune (SPEC v1.26 §6) ----------

export type AdminValues = { kcal: number | null; prot: number | null; carb: number | null; fat: number | null; per: '100g' | '100ml' };

/** Produit à trancher : valeurs affichées, valeurs d'OFF, propositions regroupées (`count` comptes), sans aucun compte. */
export type AdminProduct = {
  barcode: string;
  name: string;
  brand: string | null;
  values: AdminValues;
  status: string;
  disputed: boolean;
  scans: number;
  off: AdminValues | null;
  proposals: (AdminValues & { count: number })[];
};

/** Décision : toutes les valeurs, telles que sur l'emballage. */
export type ProductDecision = {
  barcode: string;
  name: string;
  brand: string | null;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  per: '100g' | '100ml';
};

function object(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Nombre fini, ou null ; PostgREST peut renvoyer un `numeric` en texte. */
function num(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function values(o: Record<string, unknown>): AdminValues {
  return { kcal: num(o.kcal), prot: num(o.prot), carb: num(o.carb), fat: num(o.fat), per: o.per === '100ml' ? '100ml' : '100g' };
}

/** Ligne de `product_admin_list` → produit ; null si elle est illisible. */
export function adminProduct(v: unknown): AdminProduct | null {
  const r = object(v);
  if (!r || !isBarcode(r.barcode) || typeof r.name !== 'string' || typeof r.status !== 'string') return null;
  const off = object(r.off);
  return {
    barcode: r.barcode,
    name: r.name,
    brand: typeof r.brand === 'string' ? r.brand : null,
    values: values({ kcal: r.kcal_100g, prot: r.prot_100g, carb: r.carb_100g, fat: r.fat_100g, per: r.per }),
    status: r.status,
    disputed: r.disputed === true,
    scans: num(r.scan_count) ?? 0,
    off: off && values(off),
    proposals: (Array.isArray(r.proposals) ? r.proposals : [])
      .map(object)
      .filter((p) => p !== null)
      .map((p) => ({ ...values(p), count: num(p.count) ?? 1 })),
  };
}

export function isBarcode(v: unknown): v is string {
  return typeof v === 'string' && /^\d{8,14}$/.test(v);
}

/** Corps de `product_decide` validé, mêmes bornes que la base ; null s'il est invalide. */
export function parseDecision(v: unknown): ProductDecision | null {
  const r = object(v);
  if (!r || !isBarcode(r.barcode) || (r.per !== '100g' && r.per !== '100ml')) return null;
  const name = cleanNote(r.name);
  const brand = cleanNote(r.brand);
  if (!name || name.length > 120 || brand === null || brand.length > 80) return null;
  const within = (x: unknown, max: number) => (typeof x === 'number' && x >= 0 && x <= max ? Math.round(x * 10) / 10 : null);
  const kcal = within(r.kcal, 900);
  const prot = within(r.prot, 100);
  const carb = within(r.carb, 100);
  const fat = within(r.fat, 100);
  if (kcal === null || prot === null || carb === null || fat === null) return null;
  return { barcode: r.barcode, name, brand: brand || null, kcal, prot, carb, fat, per: r.per };
}

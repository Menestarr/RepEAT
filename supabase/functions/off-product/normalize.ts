/**
 * Normalisation d'une réponse Open Food Facts (API v2, produit par code-barres).
 * Module pur, sans API Deno : partagé par l'Edge Function, les tests (Vitest) et le
 * client (types de la réponse). SPEC v1.5 §4.1, v1.7 §3.
 */

/** Champs demandés à OFF (paramètre `fields`) : réponse courte, rien d'inutile en cache. */
export const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_fr',
  'brands',
  'quantity',
  'product_quantity_unit',
  'nutrition_data_per',
  'nutriments',
  'last_modified_t',
] as const;

/** Unité des valeurs `_100g` : 100 ml pour les liquides (selon OFF). */
export type OffPer = '100g' | '100ml';

export type OffProduct = {
  barcode: string;
  name: string | null;
  brand: string | null;
  kcal_100g: number | null;
  prot_100g: number | null;
  carb_100g: number | null;
  fat_100g: number | null;
  per: OffPer;
  /** Contenance affichée sur l'emballage (« 400 g », « 1 L »), telle que saisie dans OFF. */
  quantity?: string;
};

/**
 * Produit inconnu d'OFF mais saisi par des utilisateurs (base commune, SPEC v1.7 §3) : `proposed` tant qu'un seul
 * compte l'a saisi, `confirmed` quand deux comptes au moins ont saisi des valeurs concordantes.
 */
export type CommunityInfo = { status: 'proposed' | 'confirmed'; scans: number };

/**
 * Confiance dans les valeurs (SPEC v1.26 §2) : fixées par un administrateur, confirmées par deux sources, OFF seul
 * (cohérent ou douteux), un seul compte.
 */
export type ProductTrust = 'verified' | 'confirmed' | 'imported' | 'suspect' | 'proposed';
const TRUSTS: readonly unknown[] = ['verified', 'confirmed', 'imported', 'suspect', 'proposed'] satisfies ProductTrust[];

/** `disputed` : un utilisateur a lu d'autres valeurs sur l'emballage. */
export type ProductStatus = { trust: ProductTrust; disputed: boolean };

/**
 * Réponse de l'Edge Function `off-product` (HTTP 200). `community` : valeurs saisies par des utilisateurs, pas par OFF.
 * `status` absent : serveur antérieur à la v1.26, ou base commune indisponible.
 */
export type OffLookup =
  | { found: true; product: OffProduct; community?: CommunityInfo; status?: ProductStatus }
  | { found: false; barcode: string };

/** Erreur de l'Edge Function (HTTP 4xx/5xx) : code stable et message lisible en français. */
export type OffErrorBody = { error: string; message: string };

const KJ_PER_KCAL = 4.184;

export function isBarcodeParam(v: unknown): v is string {
  return typeof v === 'string' && /^\d{8,14}$/.test(v);
}

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t;
}

/** Nombre positif ou nul ; OFF renvoie parfois des nombres sous forme de texte. */
function amount(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

/** Liquide : unité normalisée par OFF, sinon contenance en ml, cl, dl ou l. */
function perOf(p: Record<string, unknown>): OffPer {
  const unit = text(p.product_quantity_unit)?.toLowerCase();
  if (unit) return unit === 'ml' ? '100ml' : '100g';
  const q = text(p.quantity);
  return q && /\d\s*(ml|cl|dl|l|litres?)\b/i.test(q) ? '100ml' : '100g';
}

/** Première marque de la liste (« Ferrero, Nutella » → « Ferrero »). */
function firstBrand(v: unknown): string | null {
  return text(text(v)?.split(',')[0]);
}

/**
 * Réponse brute d'OFF → résultat normalisé. Produit absent (`status` ≠ 1, pas de
 * `product`) : introuvable. Énergie : kcal, sinon kJ ÷ 4,184.
 */
export function normalizeOff(barcode: string, raw: unknown): OffLookup {
  const r = record(raw);
  const p = record(r?.product);
  if (!r || r.status !== 1 || !p) return { found: false, barcode };
  const n = record(p.nutriments) ?? {};
  const kj = amount(n['energy_100g']);
  const product: OffProduct = {
    barcode,
    name: text(p.product_name_fr) ?? text(p.product_name),
    brand: firstBrand(p.brands),
    kcal_100g: round1(amount(n['energy-kcal_100g']) ?? (kj === null ? null : kj / KJ_PER_KCAL)),
    prot_100g: round1(amount(n['proteins_100g'])),
    carb_100g: round1(amount(n['carbohydrates_100g'])),
    fat_100g: round1(amount(n['fat_100g'])),
    per: perOf(p),
  };
  const quantity = text(p.quantity);
  if (quantity) product.quantity = quantity;
  return { found: true, product };
}

/** Date de modification dans OFF (secondes), ou 0 : une réponse plus ancienne n'écrase pas une plus récente. */
export function offModified(raw: unknown): number {
  const t = amount(record(record(raw)?.product)?.last_modified_t);
  return t === null ? 0 : Math.floor(t);
}

/** Nom proposé pour l'aliment : « Produit (Marque) », sans répéter une marque déjà dans le nom. */
export function offFoodName(p: Pick<OffProduct, 'name' | 'brand'>): string {
  const { name, brand } = p;
  if (!name) return brand ?? '';
  if (!brand || name.toLocaleLowerCase('fr').includes(brand.toLocaleLowerCase('fr'))) return name;
  return `${name} (${brand})`;
}

/** Ligne de `products` (base commune) → produit et origine. Nombres renvoyés en texte par PostgREST pour `numeric`. */
export function productFromRow(
  row: Record<string, unknown>,
): { product: OffProduct; community?: CommunityInfo; status?: ProductStatus } | null {
  const barcode = row.barcode;
  if (!isBarcodeParam(barcode)) return null;
  const product: OffProduct = {
    barcode,
    name: text(row.name),
    brand: text(row.brand),
    kcal_100g: round1(amount(row.kcal_100g)),
    prot_100g: round1(amount(row.prot_100g)),
    carb_100g: round1(amount(row.carb_100g)),
    fat_100g: round1(amount(row.fat_100g)),
    per: row.per === '100ml' ? '100ml' : '100g',
  };
  const quantity = text(row.quantity);
  if (quantity) product.quantity = quantity;
  // Avant la migration 18, `verified` valait « vient d'OFF » : statut sans colonne `disputed`, ignoré.
  const status: ProductStatus | undefined =
    typeof row.disputed === 'boolean' && TRUSTS.includes(row.status)
      ? { trust: row.status as ProductTrust, disputed: row.disputed }
      : undefined;
  if (row.source !== 'user') return { product, ...(status && { status }) };
  const scans = typeof row.scan_count === 'number' && Number.isInteger(row.scan_count) ? row.scan_count : 0;
  const agreed = row.status === 'confirmed' || row.status === 'verified';
  return { product, community: { status: agreed ? 'confirmed' : 'proposed', scans }, ...(status && { status }) };
}

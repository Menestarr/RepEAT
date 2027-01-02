/**
 * Panier Carrefour (SPEC v1.28) : demandes, lecture des réponses du connecteur. Module pur, sans API Deno : partagé par
 * l'Edge Function `carrefour-cart`, le client et les tests.
 */

export type ServiceType = 'LAD' | 'DRIVE';
/** Magasin Drive, ou entrepôt de livraison choisi par Carrefour. `minOrder` en euros. */
export type CarrefourStore = { facility_service_id: string; id: string; name: string; city: string; service_type: ServiceType; minOrder?: number };
export type CartItem = { gtin: string; quantity: number };
/**
 * `total` : produits seuls, en euros. `verified` : le nombre d'ajouts annoncé par Carrefour correspond à la demande moins
 * les refus.
 */
export type CarrefourCart = { rejected: string[]; total: number | null; verified: boolean; link: string };

export const MAX_ITEMS = 100;
export const MAX_QUANTITY = 99;
export const MAX_ADDRESS = 200;

export type CartRequest =
  | { action: 'stores'; service_type: ServiceType; query: string }
  | { action: 'cart'; store: CarrefourStore; items: CartItem[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s && s.length <= max ? s : null;
};
const isGtin = (v: unknown): v is string => typeof v === 'string' && /^\d{8,14}$/.test(v);
const isFacility = (v: unknown): v is string => typeof v === 'string' && /^\d+(-\d+){1,4}$/.test(v) && v.length <= 40;

export function parseStore(v: unknown): CarrefourStore | null {
  if (!isObj(v) || !isFacility(v.facility_service_id)) return null;
  const name = str(v.name, 100);
  const id = str(v.id, 20);
  if (!name || !id || !/^\d+$/.test(id) || (v.service_type !== 'LAD' && v.service_type !== 'DRIVE')) return null;
  const store: CarrefourStore = { facility_service_id: v.facility_service_id, id, name, city: str(v.city, 100) ?? '', service_type: v.service_type };
  if (typeof v.minOrder === 'number' && v.minOrder > 0) store.minOrder = v.minOrder;
  return store;
}

/** Demande du client, ou null si elle est invalide. */
export function parseRequest(body: Obj): CartRequest | null {
  if (body.action === 'stores') {
    const query = str(body.query, MAX_ADDRESS);
    if (!query || (body.service_type !== 'LAD' && body.service_type !== 'DRIVE')) return null;
    return { action: 'stores', service_type: body.service_type, query };
  }
  if (body.action !== 'cart' || !Array.isArray(body.items)) return null;
  const store = parseStore(body.store);
  if (!store || body.items.length === 0 || body.items.length > MAX_ITEMS) return null;
  const items = new Map<string, number>();
  for (const i of body.items as unknown[]) {
    if (!isObj(i) || !isGtin(i.gtin) || !Number.isInteger(i.quantity) || (i.quantity as number) < 1) return null;
    // Deux aliments associés au même produit : une seule ligne.
    const q = (items.get(i.gtin) ?? 0) + (i.quantity as number);
    if (q > MAX_QUANTITY) return null;
    items.set(i.gtin, q);
  }
  return { action: 'cart', store, items: [...items].map(([gtin, quantity]) => ({ gtin, quantity })) };
}

/** Appels que le modèle doit faire, dans l'ordre, avec leurs arguments exacts. */
export function plannedCalls(r: CartRequest): { name: string; input: Obj }[] {
  if (r.action === 'stores') {
    return [
      { name: 'set_pickup_mode', input: { pickup_mode: r.service_type } },
      r.service_type === 'LAD'
        ? { name: 'auto_select_delivery_location', input: { query: r.query } }
        : { name: 'search_store', input: { query: r.query, serviceType: 'DRIVE' } },
    ];
  }
  const { facility_service_id, id, name, city, service_type } = r.store;
  return [
    { name: 'set_pickup_mode', input: { pickup_mode: service_type } },
    { name: 'set_store', input: { store: { id, name, city, facility_service_id } } },
    { name: 'add_to_cart', input: { facility_service_id, service_type, products: r.items } },
  ];
}

/** Le modèle a-t-il envoyé exactement les articles demandés ? Un écart ne doit jamais passer pour un panier juste. */
export function sameItems(input: unknown, items: readonly CartItem[]): boolean {
  if (!isObj(input) || !Array.isArray(input.products) || input.products.length !== items.length) return false;
  const sent = new Map((input.products as unknown[]).map((p) => (isObj(p) ? [p.gtin, p.quantity] : [null, null])));
  return items.every((i) => sent.get(i.gtin) === i.quantity);
}

/** Textes d'un résultat d'outil MCP : tableau de blocs, ou texte seul. */
export function resultTexts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((b) => (isObj(b) && typeof b.text === 'string' ? [b.text] : []));
}

/** Liste JSON placée après une phrase (« Store identifiers. … : [{…}] »). */
function listIn(text: string): unknown[] | null {
  for (const m of text.matchAll(/\[/g)) {
    try {
      const v: unknown = JSON.parse(text.slice(m.index));
      if (Array.isArray(v)) return v;
    } catch {
      // crochet d'une phrase : suivant
    }
  }
  return null;
}

/** Montant en euros écrit en français (« 1 234,56 €», « 60 € ») après `before`. */
function amountAfter(text: string, before: string): number | null {
  const m = text.match(new RegExp(`${before}\\s*(\\d[\\d\\s]*(?:,\\d{1,2})?)\\s*€`, 'i'));
  return m ? Number(m[1]!.replace(/\s/g, '').replace(',', '.')) : null;
}

/**
 * Magasins d'une réponse de search_store ou auto_select_delivery_location. L'API Claude ne transmet que les textes de
 * l'outil, pas ses données structurées. [] : aucun magasin ; null : magasins annoncés mais illisibles.
 */
export function readStores(texts: readonly string[], service_type: ServiceType): CarrefourStore[] | null {
  const minOrder = service_type === 'LAD' ? amountAfter(texts.join('\n'), 'minimum de commande[^€]*?est de') : null;
  for (const t of texts) {
    const stores = (listIn(t) ?? []).map((s) => (isObj(s) ? parseStore({ ...s, service_type, minOrder }) : null)).filter((s) => s !== null);
    if (stores.length > 0) return stores;
  }
  return texts.some((t) => t.includes('facility_service_id')) ? null : [];
}

const CART_ID = /\bMCP_[A-Z]+_[0-9a-f-]{36}\b/i;
const CART_URL = 'https://www.carrefour.fr/cart/merge-from-session/';

/** Panier d'une réponse d'add_to_cart : identifiant, total et codes refusés sont dans des phrases. */
export function readCart(texts: readonly string[], items: readonly CartItem[]): CarrefourCart | null {
  const text = texts.join('\n');
  const id = text.match(CART_ID)?.[0];
  if (!id) return null;
  // Le service ne cite un code que pour dire qu'il n'a pas été ajouté.
  const cited = new Set(text.match(/\b\d{8,14}\b/g) ?? []);
  const rejected = items.filter((i) => cited.has(i.gtin)).map((i) => i.gtin);
  const added = text.match(/successfully added (\d+) product/i);
  return {
    rejected,
    total: amountAfter(text, 'announce'),
    verified: added ? Number(added[1]) === items.length - rejected.length : rejected.length === items.length,
    link: CART_URL + id,
  };
}

export function isCart(v: unknown): v is CarrefourCart {
  return isObj(v) && Array.isArray(v.rejected) && typeof v.verified === 'boolean' && typeof v.link === 'string' && v.link.startsWith(CART_URL) && CART_ID.test(v.link);
}

/**
 * Panier Carrefour (SPEC v1.28) : demandes, lecture des réponses du connecteur. Module pur, sans API Deno : partagé par
 * l'Edge Function `carrefour-cart`, le client et les tests.
 */

export type ServiceType = 'LAD' | 'DRIVE';
/** Magasin Drive, ou entrepôt de livraison choisi par Carrefour. `minOrder` en euros. */
export type CarrefourStore = { facility_service_id: string; id: string; name: string; city: string; service_type: ServiceType; minOrder?: number };
export type CartItem = { gtin: string; quantity: number };
export type CartLine = { gtin: string; name: string; packaging: string; quantity: number; price: number | null };
/** Montants en euros. */
export type CarrefourCart = { lines: CartLine[]; rejected: string[]; total: number | null; deliveryFee: number | null; link: string };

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

/** Première valeur JSON d'un texte, même précédée d'une phrase. */
function jsonIn(text: string): unknown {
  for (const m of text.matchAll(/[[{]/g)) {
    try {
      return JSON.parse(text.slice(m.index));
    } catch {
      // crochet d'une phrase : suivant
    }
  }
  return undefined;
}

export function readStores(texts: readonly string[], service_type: ServiceType): CarrefourStore[] {
  for (const t of texts) {
    const v = jsonIn(t);
    if (service_type === 'DRIVE' && Array.isArray(v)) {
      const stores = v.map((s) => (isObj(s) ? parseStore({ ...s, service_type }) : null)).filter((s) => s !== null);
      if (stores.length > 0) return stores;
    }
    if (service_type === 'LAD' && isObj(v) && isObj(v.auto_selected_store)) {
      const s = v.auto_selected_store;
      const service = Array.isArray(s.services) ? (s.services as unknown[]).find((x) => isObj(x) && isFacility(x.facility_service_id)) : undefined;
      const store = parseStore({ ...s, facility_service_id: isObj(service) ? service.facility_service_id : s.facility_service_id, minOrder: v.min_order_amount, service_type });
      if (store) return [store];
    }
  }
  return [];
}

function euros(v: unknown): number | null {
  if (!isObj(v) || typeof v.unscaled_amount !== 'number' || typeof v.scale !== 'number') return null;
  return v.unscaled_amount / 10 ** v.scale;
}

/** Lien du panier sur Carrefour.fr seulement : il est ouvert par l'app. */
function cartLink(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.host === 'www.carrefour.fr' && u.pathname.startsWith('/cart') ? u.href : null;
  } catch {
    return null;
  }
}

export function readCart(texts: readonly string[], items: readonly CartItem[]): CarrefourCart | null {
  for (const t of texts) {
    const v = jsonIn(t);
    if (!isObj(v) || !isObj(v.cart) || !Array.isArray(v.cart.baskets)) continue;
    const link = cartLink(v.cart_in_carrefour_link);
    if (!link) return null;
    const lines: CartLine[] = [];
    for (const b of v.cart.baskets as unknown[]) {
      if (!isObj(b) || !Array.isArray(b.offers)) continue;
      for (const o of b.offers as unknown[]) {
        if (!isObj(o) || !isGtin(o.gtin) || typeof o.quantity !== 'number') continue;
        lines.push({
          gtin: o.gtin,
          name: str(o.name, 200) ?? o.gtin,
          packaging: str(o.packaging, 100) ?? '',
          quantity: o.quantity,
          price: isObj(o.prices) ? euros(o.prices.line_price) : null,
        });
      }
    }
    const added = new Set(lines.map((l) => l.gtin));
    return {
      lines,
      // Tout article demandé et absent du panier est signalé, même si Carrefour ne le dit pas.
      rejected: items.filter((i) => !added.has(i.gtin)).map((i) => i.gtin),
      total: euros(v.estimated_total),
      deliveryFee: isObj(v.delivery_fee) ? euros(v.delivery_fee.amount) : null,
      link,
    };
  }
  return null;
}

export function isCart(v: unknown): v is CarrefourCart {
  return isObj(v) && Array.isArray(v.lines) && Array.isArray(v.rejected) && cartLink(v.link) !== null;
}

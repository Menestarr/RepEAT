/** Produits Carrefour associés aux aliments (SPEC v1.28 §2) : code, contenu du paquet, nombre de paquets. Pur. */
import { canonicalBarcode } from './barcode';
import type { PurchaseLine } from './purchase';
import type { StoreProduct } from './types';
import { toGrams } from './units';

/** Code-barres saisi, ou pris à la fin du lien d'une page produit de Carrefour.fr ; null si la clé est fausse. */
export function productCode(raw: string): string | null {
  const text = raw.trim();
  const direct = canonicalBarcode(text);
  if (direct) return direct;
  // Texte partagé par l'app ou le site : « Nom du produit https://www.carrefour.fr/p/nom-3017620422003?… »
  const link = text.match(/https:\/\/www\.carrefour\.fr\/p\/[^\s?#]*?(\d{8,14})(?=[?#/\s]|$)/i);
  return link ? canonicalBarcode(link[1]!) : null;
}

/** Paquets entiers pour la quantité à acheter ; null si les unités ne se convertissent pas. */
export function packsFor(l: Pick<PurchaseLine, 'buy' | 'snapshot'>, p: Pick<StoreProduct, 'quantity' | 'unit'>): number | null {
  const needed = l.buy.reduce((t, b) => t + toGrams(b, l.snapshot), 0);
  const pack = toGrams({ unit: p.unit, value: p.quantity }, l.snapshot);
  if (!Number.isFinite(needed) || !Number.isFinite(pack) || needed <= 0 || pack <= 0) return null;
  return Math.max(1, Math.ceil(needed / pack - 1e-6));
}

/** Contenu lu dans un format Carrefour (« le pot de 400g », « le pack de 6x1L ») ; null s'il n'est pas reconnu. */
export function packagingContent(text: string): { quantity: number; unit: 'g' | 'ml' } | null {
  const m = text.match(/(?:(\d+)\s*x\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)\b/i);
  if (!m) return null;
  const factor = { kg: 1000, g: 1, ml: 1, cl: 10, l: 1000 }[m[3]!.toLowerCase() as 'kg' | 'g' | 'ml' | 'cl' | 'l'];
  const quantity = Number(m[1] ?? 1) * Number(m[2]!.replace(',', '.')) * factor;
  if (!(quantity > 0)) return null;
  return { quantity: Math.round(quantity * 1000) / 1000, unit: /g$/i.test(m[3]!) ? 'g' : 'ml' };
}

/** Le format annoncé par Carrefour contredit le contenu saisi (écart de plus de 5 %) ; unités différentes : non comparé. */
export function packagingDiffers(p: StoreProduct): boolean {
  const c = p.packaging ? packagingContent(p.packaging) : null;
  return c !== null && c.unit === p.unit && Math.abs(c.quantity - p.quantity) > 0.05 * c.quantity;
}

/** Aliment pesé cuit : le paquet contient du cru, son contenu doit être donné en poids cuit. */
export const isCooked = (name: string) => /\bcuite?s?\b/i.test(name);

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

/** Aliment pesé cuit : le paquet contient du cru, son contenu doit être donné en poids cuit. */
export const isCooked = (name: string) => /\bcuite?s?\b/i.test(name);

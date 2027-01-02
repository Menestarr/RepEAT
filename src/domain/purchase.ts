/**
 * Quantités à acheter (SPEC v1.27 §2) : les quantités prévues sont comestibles et exactes ; on achète des pièces
 * entières, avec peau et os, moins ce qui reste au placard. Pur.
 */
import { formatParts } from './amountFormat';
import { formatDateFr } from './dates';
import type { AggregatedLine } from './entry';
import type { Food, PantryItem, Stock } from './types';
import { densityOf, hasUnitWeight, toGrams, unitWeightOf, type Amount } from './units';

export type PurchaseLine = AggregatedLine & {
  days: number;
  /** Quantité à acheter ; vide si le placard suffit. */
  buy: Amount[];
  /** `buy` diffère de la quantité prévue (pièces entières, part comestible, placard). */
  adjusted: boolean;
  stock?: Stock;
};

/** Tolérance d'arrondi flottant avant un arrondi supérieur. */
const EPS = 1e-6;
const ceil = (x: number) => Math.ceil(x - EPS);

/** Part comestible d'un aliment acheté au poids, entre 0 et 1. */
function edibleRatio(f: Pick<Food, 'edible_pct'> | undefined): number {
  return f?.edible_pct !== undefined && f.edible_pct > 0 && f.edible_pct < 100 ? f.edible_pct / 100 : 1;
}

/** Unité de saisie du placard : la pièce si l'aliment en a une, ml pour un liquide mesuré en ml, sinon g. */
export function stockUnit(l: Pick<AggregatedLine, 'parts' | 'snapshot'>): Stock['unit'] {
  if (hasUnitWeight(l.snapshot)) return 'u';
  return l.parts.every((p) => p.unit === 'ml') ? 'ml' : 'g';
}

export function purchaseLine(l: AggregatedLine & { days: number }, food?: Food, item?: PantryItem): PurchaseLine {
  // Poids de la pièce de l'aliment actuel : une correction vaut aussi pour les journées déjà prévues.
  const s = food ? { ...l.snapshot, density_g_ml: food.density_g_ml, unit_weight_g: food.unit_weight_g ?? l.snapshot.unit_weight_g, unit_label: food.unit_label ?? l.snapshot.unit_label } : l.snapshot;
  const uw = unitWeightOf(s);
  // Une pièce est déjà exprimée en poids comestible : la part comestible ne vaut qu'au poids.
  const ratio = uw === null ? edibleRatio(food) : 1;
  const stock = item && !item.deleted_at ? item.stock : undefined;
  const line = { ...l, snapshot: s };
  const withStock = stock ? { stock } : {};
  const needed = l.parts.reduce((t, p) => t + toGrams(p, l.snapshot), 0);
  const inStock = stock ? toGrams({ unit: stock.unit, value: stock.quantity }, s) * (stock.unit === 'u' ? 1 : ratio) : 0;
  const missing = needed - (Number.isFinite(inStock) ? inStock : 0);
  if (missing <= EPS) return { ...line, ...withStock, buy: [], adjusted: true };
  let buy: Amount[];
  if (uw !== null) buy = [{ unit: 'u', value: ceil(missing / uw) }];
  else if (!(inStock > 0) && ratio === 1) buy = l.parts;
  else if (l.parts.every((p) => p.unit === 'ml')) buy = [{ unit: 'ml', value: ceil(missing / ratio / densityOf(s)) }];
  else buy = [{ unit: 'g', value: ceil(missing / ratio) }];
  return { ...line, ...withStock, buy, adjusted: JSON.stringify(buy) !== JSON.stringify(l.parts) };
}

/** « 3 bananes », « 2 c. à soupe (28 g) » : les cuillères et pincées ne disent rien à un magasin. */
export function buyText(l: PurchaseLine): string {
  const text = formatParts(l.buy, l.snapshot);
  if (!l.buy.some((p) => p.unit === 'cac' || p.unit === 'pincee')) return text;
  return `${text} (${Math.max(1, ceil(l.buy.reduce((t, p) => t + toGrams(p, l.snapshot), 0)))}\u00a0g)`;
}

/** Une ligne par article à acheter, pour le partage. */
export function purchaseText(lines: readonly PurchaseLine[], bought: ReadonlySet<string>): string {
  return lines
    .filter((l) => l.buy.length > 0 && !bought.has(l.food_id))
    .map((l) => `- ${l.name} : ${buyText(l)}`)
    .join('\n');
}

export type ClaudeOptions = { from: string; to: string; postalCode?: string; notes?: string };

/** Message à envoyer à Claude, connecteur Carrefour activé (SPEC v1.27 §3). */
export function claudeMessage(list: string, o: ClaudeOptions): string {
  const postal = o.postalCode?.trim();
  const notes = o.notes?.trim();
  return [
    `Avec le connecteur Carrefour, prépare mon panier en livraison à domicile${postal ? ` au ${postal}` : ''}.`,
    `Courses du ${formatDateFr(o.from)} au ${formatDateFr(o.to)} :`,
    '',
    list,
    '',
    'Règles :',
    '- Prends le format le plus proche au-dessus de la quantité demandée, sans dépasser inutilement.',
    '- Si un nom précise « cuit », la quantité est un poids cuit : convertis-la en poids cru.',
    '- Ne remplace rien sans le dire : liste les produits introuvables et les remplacements proposés.',
    ...(notes ? [`- Mes préférences : ${notes}`] : []),
    '- Termine par le total et le lien du panier. Je choisis le créneau et je paie moi-même.',
  ].join('\n');
}

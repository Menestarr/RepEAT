/**
 * Base commune des produits (SPEC v1.7 §3) : recherche par nom, propositions de valeurs, utilisation notée.
 * Chargé à la demande (import dynamique), comme le client Supabase.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Food } from '../domain/types';
import { productFromRow, type CommunityInfo, type OffPer, type OffProduct } from './product';

/** Résultat de recherche : produit et origine (`community` absent : Open Food Facts). */
export type CommunityResult = { product: OffProduct; community?: CommunityInfo; scans: number };

export class CommunityError extends Error {}

const MESSAGES: Record<string, string> = {
  RPE12: 'Trop de propositions : réessayez dans une heure.',
  RPE13: 'Produit refusé par la base commune (valeurs invalides).',
};

/** Recherche dans la base commune ; 3 caractères au moins, sinon rien (même règle que le serveur). */
export async function searchProducts(q: string, client: SupabaseClient): Promise<CommunityResult[]> {
  if (q.replace(/[^\p{L}\p{N}]/gu, '').length < 3) return [];
  const { data, error } = await client.rpc('search_products', { q: q.slice(0, 60) });
  if (error) throw new CommunityError(`Recherche des produits impossible : ${error.message}`);
  if (!Array.isArray(data)) return [];
  const out: CommunityResult[] = [];
  for (const row of data as Record<string, unknown>[]) {
    const p = productFromRow(row);
    if (p) out.push({ ...p, scans: typeof row.scan_count === 'number' ? row.scan_count : 0 });
  }
  return out;
}

export type Proposal = {
  barcode: string;
  name: string;
  brand: string | null;
  kcal: number;
  prot: number | null;
  carb: number | null;
  fat: number | null;
  per: OffPer;
};

/** Valeurs d'un aliment personnel à code-barres (pour 100 g), telles que proposées à la base commune. */
export function proposalOf(f: Food): Proposal | null {
  if (!f.barcode || f.source !== 'custom' || f.kcal_100g === null) return null;
  return { barcode: f.barcode, name: f.name, brand: null, kcal: f.kcal_100g, prot: f.prot_100g, carb: f.carb_100g, fat: f.fat_100g, per: '100g' };
}

/** Propose ou remplace les valeurs de l'utilisateur pour ce produit. Renvoie le statut du produit. */
export async function proposeProduct(p: Proposal, client: SupabaseClient): Promise<'verified' | 'proposed' | 'confirmed'> {
  const { data, error } = await client.rpc('propose_product', {
    barcode: p.barcode,
    name: p.name,
    brand: p.brand,
    kcal: p.kcal,
    prot: p.prot,
    carb: p.carb,
    fat: p.fat,
    per: p.per,
  });
  if (error) throw new CommunityError(MESSAGES[error.code] ?? `Proposition impossible : ${error.message}`);
  return data === 'verified' || data === 'confirmed' ? data : 'proposed';
}

/** Produit ajouté depuis la recherche : compté comme utilisé (classement). */
export async function noteProduct(barcode: string, client: SupabaseClient): Promise<void> {
  const { error } = await client.rpc('note_product', { barcode });
  if (error) throw new CommunityError(error.message);
}

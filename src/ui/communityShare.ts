/**
 * Envoi d'une proposition à la base commune des produits (SPEC v1.7 §3.3), en arrière-plan : l'aliment est déjà
 * enregistré sur l'appareil, un échec n'annule rien. Hors ligne ou sans compte : rien n'est envoyé.
 */
import { isSignedIn } from '../cloud/session.svelte';
import type { Food } from '../domain/types';
import type { Proposal } from '../off/community';
import { errorText, notify } from './toast.svelte';

type ShareOptions = { quiet?: boolean };

export function shareWithCommunity(p: Proposal | null, opts: ShareOptions = {}): Promise<void> {
  return share(p, undefined, opts);
}

/** Aliment de l'appareil (valeurs pour 100 g) : proposé dans l'unité de l'emballage. */
export async function shareFood(food: Food, opts: ShareOptions = {}): Promise<void> {
  if (!food.barcode) return;
  const { proposalOf } = await import('../off/community');
  return share(proposalOf(food), food, opts);
}

async function share(p: Proposal | null, food: Food | undefined, opts: ShareOptions): Promise<void> {
  if (!p || !isSignedIn() || !navigator.onLine) return;
  try {
    const [{ inProductUnit, proposeProduct }, { supabase }] = await Promise.all([import('../off/community'), import('../cloud/client')]);
    const client = supabase();
    if (!client) return;
    const status = await proposeProduct(food ? await inProductUnit(p, food.density_g_ml, client) : p, client);
    if (opts.quiet || status === 'verified') return;
    notify(status === 'confirmed' ? 'Produit confirmé dans la base commune.' : 'Valeurs proposées à la base commune.');
  } catch (e) {
    notify(errorText(e), 'error');
  }
}

/** Produit choisi dans la recherche : compté comme utilisé (classement), sans message. */
export async function noteCommunityUse(barcode: string): Promise<void> {
  if (!isSignedIn() || !navigator.onLine) return;
  try {
    const [{ noteProduct }, { supabase }] = await Promise.all([import('../off/community'), import('../cloud/client')]);
    const client = supabase();
    if (client) await noteProduct(barcode, client);
  } catch (e) {
    console.warn('Utilisation du produit non notée :', errorText(e));
  }
}

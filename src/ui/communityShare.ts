/**
 * Envoi d'une proposition à la base commune des produits (SPEC v1.7 §3.3), en arrière-plan : l'aliment est déjà
 * enregistré sur l'appareil, un échec n'annule rien. Hors ligne ou sans compte : rien n'est envoyé.
 */
import { onlineReady } from '../cloud/session.svelte';
import type { Proposal } from '../off/community';
import { errorText, notify } from './toast.svelte';

export async function shareWithCommunity(p: Proposal | null, opts: { quiet?: boolean } = {}): Promise<void> {
  if (!p || !onlineReady() || !navigator.onLine) return;
  try {
    const [{ proposeProduct }, { supabase }] = await Promise.all([import('../off/community'), import('../cloud/client')]);
    const client = supabase();
    if (!client) return;
    const status = await proposeProduct(p, client);
    if (opts.quiet || status === 'verified') return;
    notify(status === 'confirmed' ? 'Produit confirmé dans la base commune.' : 'Produit proposé à la base commune.');
  } catch (e) {
    notify(errorText(e), 'error');
  }
}

/** Produit choisi dans la recherche : compté comme utilisé (classement), sans message. */
export async function noteCommunityUse(barcode: string): Promise<void> {
  if (!onlineReady() || !navigator.onLine) return;
  try {
    const [{ noteProduct }, { supabase }] = await Promise.all([import('../off/community'), import('../cloud/client')]);
    const client = supabase();
    if (client) await noteProduct(barcode, client);
  } catch (e) {
    console.warn('Utilisation du produit non notée :', errorText(e));
  }
}

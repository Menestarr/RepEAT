/** Accès à l'import d'un reel (SPEC v1.17 §11) : logique sans état, testée ; l'état vit dans access.svelte.ts. */
import type { SupabaseClient } from '@supabase/supabase-js';

/** Réponse gardée pour ce compte ; toute autre valeur : non autorisé. */
export function cachedReelAccess(raw: string | null, userId: string): boolean {
  try {
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return typeof v === 'object' && v !== null && (v as { userId?: unknown }).userId === userId && (v as { allowed?: unknown }).allowed === true;
  } catch {
    return false;
  }
}

/**
 * Le compte connecté est-il dans la liste ? null : réponse inconnue (réseau), garder la précédente. Fonction absente
 * (serveur pas encore migré, PGRST202) : non.
 */
export async function askReelAccess(client: Pick<SupabaseClient, 'rpc'>): Promise<boolean | null> {
  try {
    const { data, error } = await client.rpc('reel_import_allowed');
    if (error) return error.code === 'PGRST202' ? false : null;
    return data === true;
  } catch {
    return null;
  }
}

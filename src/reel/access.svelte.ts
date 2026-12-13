/**
 * Accès à l'import d'un reel (SPEC v1.17 §11) : réservé aux comptes de la liste `reel_allowlist`. Le serveur décide
 * (403 hors liste) ; l'app ne fait que masquer le bouton. Dernière réponse gardée par compte sur l'appareil : le bouton
 * ne clignote pas au démarrage, et un compte retiré de la liste le perd à la vérification suivante.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { askReelAccess, cachedReelAccess } from './access';

const STORAGE_KEY = 'repeat-reel-access';

export const reelAccess = $state<{ userId: string | null; allowed: boolean }>({ userId: null, allowed: false });

/** Met à jour `reelAccess` pour ce compte : réponse gardée d'abord, puis question au serveur si possible. */
export async function checkReelAccess(userId: string, client: SupabaseClient | null, online = navigator.onLine): Promise<boolean> {
  if (reelAccess.userId !== userId) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch {
      // stockage indisponible
    }
    reelAccess.userId = userId;
    reelAccess.allowed = cachedReelAccess(raw, userId);
  }
  if (!client || !online) return reelAccess.allowed;
  const answer = await askReelAccess(client);
  // Compte changé pendant la question : la réponse ne le concerne pas.
  if (answer === null || reelAccess.userId !== userId) return reelAccess.allowed;
  reelAccess.allowed = answer;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, allowed: answer }));
  } catch {
    // stockage indisponible : la réponse vaut pour la session
  }
  return answer;
}

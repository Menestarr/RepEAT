/**
 * Statut d'administrateur du compte connecté (SPEC v1.21) : le serveur décide à chaque action ; l'app ne fait qu'afficher
 * l'entrée « Administration ». Dernière réponse gardée par compte sur l'appareil.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { cachedReelAccess } from '../reel/access';
import { askAdmin } from './api';

const STORAGE_KEY = 'repeat-admin';

export const adminState = $state<{ userId: string | null; admin: boolean }>({ userId: null, admin: false });

export async function checkAdmin(userId: string, client: SupabaseClient | null, online = navigator.onLine): Promise<boolean> {
  if (adminState.userId !== userId) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch {
      // stockage indisponible
    }
    adminState.userId = userId;
    // Même forme que la réponse gardée de l'import : { userId, allowed }.
    adminState.admin = cachedReelAccess(raw, userId);
  }
  if (!client || !online) return adminState.admin;
  const answer = await askAdmin(client, online);
  if (answer === null || adminState.userId !== userId) return adminState.admin;
  adminState.admin = answer;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, allowed: answer }));
  } catch {
    // stockage indisponible
  }
  return answer;
}

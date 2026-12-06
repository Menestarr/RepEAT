/**
 * Journées partagées dans le foyer (SPEC v1.11 §3) : consentement réciproque et révocable, lecture en ligne à la
 * demande, jamais copiée dans la base locale. Toute ligne reçue est validée comme une entité synchronisée.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { entityError } from '../domain/entities';
import type { Day, RecipeVersion } from '../domain/types';
import { householdMessage } from './householdErrors';

export class SharingError extends Error {}

export type SharedDay = { userId: string; day: Day };

type Row = Record<string, unknown>;

/** Réponse de household_day_sharing() : identifiants des membres qui partagent. */
export function parseSharingMembers(data: unknown): string[] {
  if (!Array.isArray(data)) throw new SharingError('Réponse du serveur inattendue (partage).');
  return (data as Row[]).map((r) => {
    if (typeof r?.user_id !== 'string') throw new SharingError('Réponse du serveur inattendue (partage).');
    return r.user_id;
  });
}

/**
 * Réponse de household_shared_days() : journées validées une à une ; une ligne invalide est ignorée et comptée.
 * Le serveur ne partage jamais la cible de kcal (un objectif) : `kcal_target_snapshot` vaut 0 dans ces copies en
 * mémoire, jamais enregistrées ni affichées.
 */
export function parseSharedDays(data: unknown): { days: SharedDay[]; invalid: number } {
  if (!Array.isArray(data)) throw new SharingError('Réponse du serveur inattendue (journées).');
  const days: SharedDay[] = [];
  let invalid = 0;
  for (const r of data as Row[]) {
    const day = r && typeof r.data === 'object' && r.data !== null ? { ...(r.data as Row), kcal_target_snapshot: 0 } : null;
    if (typeof r?.user_id !== 'string' || entityError('days', day) !== null) {
      invalid++;
      continue;
    }
    days.push({ userId: r.user_id, day: day as Day });
  }
  return { days, invalid };
}

/** Versions lues dans le catalogue du foyer (RLS) ; invalides ignorées. */
export function parseVersions(data: unknown): RecipeVersion[] {
  if (!Array.isArray(data)) throw new SharingError('Réponse du serveur inattendue (recettes).');
  return (data as Row[]).flatMap((r) => (entityError('recipeVersions', r?.data) === null ? [r.data as RecipeVersion] : []));
}

export function createSharingApi(client: SupabaseClient) {
  async function call(fn: string, args?: Row): Promise<unknown> {
    const res = await client.rpc(fn, args);
    if (res.error) throw new SharingError(householdMessage(res));
    return res.data;
  }

  return {
    /** Active le partage (consentement à la version `consentVersion` de la politique) ou le retire. */
    async set(enabled: boolean, consentVersion: string): Promise<void> {
      await call('set_day_sharing', { enabled, consent_version: consentVersion });
    },
    /** Membres de mon foyer qui partagent leurs journées (moi compris). */
    async members(): Promise<string[]> {
      return parseSharingMembers(await call('household_day_sharing'));
    },
    /** Journées des autres membres qui partagent, si je partage ; 31 jours au plus. */
    async days(from: string, to: string): Promise<{ days: SharedDay[]; invalid: number }> {
      return parseSharedDays(await call('household_shared_days', { from_date: from, to_date: to }));
    },
    /** Versions de recettes du catalogue du foyer absentes de l'appareil (pas encore synchronisées). */
    async versions(householdId: string, ids: string[]): Promise<RecipeVersion[]> {
      if (ids.length === 0) return [];
      const res = await client
        .from('entities')
        .select('data')
        .eq('owner_id', householdId)
        .eq('kind', 'recipeVersions')
        .in('id', ids.slice(0, 200));
      if (res.error) throw new SharingError(householdMessage(res));
      return parseVersions(res.data);
    },
  };
}

export type SharingApi = ReturnType<typeof createSharingApi>;

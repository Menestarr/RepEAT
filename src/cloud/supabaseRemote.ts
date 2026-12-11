import type { SupabaseClient } from '@supabase/supabase-js';
import type { PulledRow } from '../data';
import { CLIENT_FORMAT, CLOCK_AHEAD_MESSAGE, SERVER_OUTDATED_MESSAGE, SyncError, UPDATE_REQUIRED_MESSAGE, type Household, type RemoteStore } from './remote';

const QUOTA_MESSAGE = 'Espace du compte plein : supprimez des données ou contactez l’administrateur.';

type PostgrestFailure = { error: { code?: string; message: string } | null; status: number };

/** Statut 0 : échec réseau (postgrest-js ne lève pas, il renvoie status 0). */
export function toSyncError({ error, status }: PostgrestFailure): SyncError | null {
  if (!error) return null;
  if (error.code === 'RPE01') return new SyncError('clock', CLOCK_AHEAD_MESSAGE);
  if (error.code === 'RPE03') return new SyncError('household', 'Vous ne faites plus partie de ce foyer.');
  // Pas de nouvel essai automatique : seul libérer de la place ou l'administrateur y change quelque chose.
  if (error.code === 'RPE14') return new SyncError('server', QUOTA_MESSAGE);
  // App trop ancienne pour le format des données (v1.14 §9.2) : pas de nouvel essai, mise à jour de l'app proposée.
  if (error.code === 'RPE18') return new SyncError('server', UPDATE_REQUIRED_MESSAGE, 'RPE18');
  // Type d'entité inconnu du serveur (contrainte entities_kind) ou fonction absente : migration non appliquée.
  // Pas de nouvel essai en boucle : l'envoi repart à la synchronisation suivante, une fois le serveur à jour.
  if ((error.code === '23514' && error.message.includes('entities_kind')) || error.code === 'PGRST202') {
    return new SyncError('server', SERVER_OUTDATED_MESSAGE);
  }
  if (status === 0 || status === 429 || status >= 500) return new SyncError('network', 'Serveur injoignable.');
  if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') {
    return new SyncError('auth', 'Session expirée, reconnectez-vous.');
  }
  return new SyncError('server', `Refus du serveur : ${error.message}`);
}

/** Réponse de my_household() : { id, name, role } ou null. Toute autre forme est une erreur (§3.2 : on ne devine pas). */
export function parseHousehold(data: unknown): Household | null {
  if (data === null) return null;
  const h = data as Partial<Household> | undefined;
  if (typeof h?.id === 'string' && typeof h.name === 'string' && (h.role === 'owner' || h.role === 'member')) {
    return { id: h.id, name: h.name, role: h.role };
  }
  throw new SyncError('server', 'Réponse du serveur inattendue (foyer).');
}

/**
 * Envoi par la fonction push_entities (RLS, verrou par propriétaire, LWW côté serveur).
 * Récupération par une simple lecture de la table, propriétaire par propriétaire : RLS filtre,
 * l'index (owner_id, seq) sert le curseur.
 */
export function createSupabaseRemote(client: SupabaseClient): RemoteStore {
  return {
    async household() {
      const res = await client.rpc('my_household');
      const err = toSyncError(res);
      if (err) throw err;
      return parseHousehold(res.data);
    },
    async push(changes) {
      const res = await client.rpc('push_entities', { changes, client_format: CLIENT_FORMAT });
      const err = toSyncError(res);
      if (err) throw err;
    },
    async pull(owner, after, limit) {
      const res = await client
        .from('entities')
        .select('kind, id, data, seq')
        .eq('owner_id', owner)
        .gt('seq', after)
        .order('seq', { ascending: true })
        .limit(limit);
      const err = toSyncError(res);
      if (err) throw err;
      return (res.data ?? []) as PulledRow[];
    },
  };
}

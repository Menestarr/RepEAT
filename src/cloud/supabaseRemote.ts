import type { SupabaseClient } from '@supabase/supabase-js';
import type { PulledRow } from '../data';
import { CLOCK_AHEAD_MESSAGE, SyncError, type RemoteStore } from './remote';

type PostgrestFailure = { error: { code?: string; message: string } | null; status: number };

/** Statut 0 : échec réseau (postgrest-js ne lève pas, il renvoie status 0). */
function toSyncError({ error, status }: PostgrestFailure): SyncError | null {
  if (!error) return null;
  if (error.code === 'RPE01') return new SyncError('clock', CLOCK_AHEAD_MESSAGE);
  if (status === 0 || status === 429 || status >= 500) return new SyncError('network', 'Serveur injoignable.');
  if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') {
    return new SyncError('auth', 'Session expirée, reconnectez-vous.');
  }
  return new SyncError('server', `Refus du serveur : ${error.message}`);
}

/**
 * Envoi par la fonction push_entities (RLS, verrou par utilisateur, LWW côté serveur).
 * Récupération par une simple lecture de la table : RLS filtre les lignes de l'utilisateur,
 * l'index (user_id, seq) sert le curseur, aucune fonction supplémentaire à maintenir.
 */
export function createSupabaseRemote(client: SupabaseClient): RemoteStore {
  return {
    async push(changes) {
      const res = await client.rpc('push_entities', { changes });
      const err = toSyncError(res);
      if (err) throw err;
    },
    async pull(after, limit) {
      const res = await client
        .from('entities')
        .select('kind, id, data, seq')
        .gt('seq', after)
        .order('seq', { ascending: true })
        .limit(limit);
      const err = toSyncError(res);
      if (err) throw err;
      return (res.data ?? []) as PulledRow[];
    },
  };
}

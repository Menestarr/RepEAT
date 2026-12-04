import type { PulledRow, SyncChange, SyncedTable } from '../data';

/** Entité envoyée au compte : le JSON de l'export, sous sa table (SPEC v1.5 §3.3). */
export type RemoteChange = { kind: SyncedTable; id: string; data: SyncChange['data'] };

/**
 * Serveur de synchronisation. Sémantique attendue (§3.4, §3.5) : dernière écriture gagnante par
 * (kind, id) sur updated_at, versions de recettes en insertion seule, seq croissant réattribué
 * à chaque écriture, lecture des lignes de seq > curseur dans l'ordre de seq.
 */
export interface RemoteStore {
  /** Lot de 500 entités au plus, appliqué en entier ou pas du tout. */
  push(changes: RemoteChange[]): Promise<void>;
  pull(after: number, limit: number): Promise<PulledRow[]>;
}

export const PUSH_BATCH = 500;
export const PULL_PAGE = 1000;

/**
 * - network : serveur injoignable ou indisponible, nouvel essai automatique ;
 * - auth : session expirée ou refusée, reconnexion nécessaire ;
 * - clock : horloge de l'appareil en avance (refus du serveur) ;
 * - server : autre refus, non réessayé automatiquement.
 */
export type SyncErrorKind = 'network' | 'auth' | 'clock' | 'server';

export class SyncError extends Error {
  constructor(
    readonly kind: SyncErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export const CLOCK_AHEAD_MESSAGE = "L'horloge de l'appareil est en avance, corrigez l'heure puis réessayez.";

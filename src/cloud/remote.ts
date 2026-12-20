import type { PulledRow, SyncChange, SyncedTable } from '../data';

/**
 * Entité envoyée au compte : le JSON de l'export, sous sa table (SPEC v1.5 §3.3),
 * chez son propriétaire : l'utilisateur ou son foyer (SPEC v1.6 §3.1).
 */
export type RemoteChange = { owner: string; kind: SyncedTable; id: string; data: SyncChange['data'] };

export type HouseholdRole = 'owner' | 'member';
export type Household = { id: string; name: string; role: HouseholdRole };

/**
 * Serveur de synchronisation. Sémantique attendue (v1.5 §3.4, §3.5, v1.6 §2.1) : dernière écriture gagnante par
 * (propriétaire, kind, id) sur updated_at, versions de recettes en insertion seule, seq croissant réattribué
 * à chaque écriture, lecture des lignes d'un propriétaire de seq > curseur dans l'ordre de seq.
 * Propriétaire accepté : l'utilisateur, ou son foyer pour le catalogue.
 */
export interface RemoteStore {
  /** Foyer de l'utilisateur, ou null. */
  household(): Promise<Household | null>;
  /** Lot de 500 entités au plus, appliqué en entier ou pas du tout. */
  push(changes: RemoteChange[]): Promise<void>;
  pull(owner: string, after: number, limit: number): Promise<PulledRow[]>;
}

export const PUSH_BATCH = 500;
export const PULL_PAGE = 1000;

/**
 * - network : serveur injoignable ou indisponible, nouvel essai automatique ;
 * - auth : session expirée ou refusée, reconnexion nécessaire ;
 * - clock : horloge de l'appareil en avance (refus du serveur) ;
 * - household : envoi vers un foyer quitté entre-temps, nouvel essai automatique (le foyer est relu) ;
 * - server : autre refus, non réessayé automatiquement.
 */
export type SyncErrorKind = 'network' | 'auth' | 'clock' | 'household' | 'server';

/**
 * Format des données envoyées par cette app (SPEC v1.14 §9.2), passé à chaque `push`. Le serveur refuse un format
 * inférieur à min_client_format() (RPE18) : une app trop ancienne effacerait des champs qu'elle ne connaît pas.
 * 3 : aliments seuls dans les journées et les modèles (SPEC v1.15 §5).
 * 4 : quantités saisies des entrées de recette (SPEC v1.16 §6, migration 9).
 * 5 : lignes libres des entrées à quantités saisies (SPEC v1.22 §6, migration 15).
 */
export const CLIENT_FORMAT = 5;

export class SyncError extends Error {
  constructor(
    readonly kind: SyncErrorKind,
    message: string,
    /** Code d'erreur du serveur quand il change le comportement de l'app (RPE18 : mise à jour requise). */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** RPE18 : le serveur exige une app plus récente pour enregistrer. */
export const UPDATE_REQUIRED_MESSAGE = "Une nouvelle version de l'app est disponible : mets-la à jour pour enregistrer.";

export function isUpdateRequired(e: unknown): boolean {
  return e instanceof SyncError && e.code === 'RPE18';
}

/** Migration du serveur pas encore appliquée (type d'entité refusé, fonction absente). */
export const SERVER_OUTDATED_MESSAGE =
  "Le serveur n'est pas encore à jour pour cette version de l'app. Vos données restent sur l'appareil, l'envoi reprendra après sa mise à jour.";

export const CLOCK_AHEAD_MESSAGE = "L'horloge de l'appareil est en avance, corrigez l'heure puis réessayez.";

/**
 * RPE14 : quota du propriétaire dépassé (20 000 entités ou 20 Mio, table owner_usage tenue par un déclencheur
 * après écriture, migration 20261208000000_hardening.sql). Le lot entier est refusé ; seule une suppression
 * de données ou l'administrateur débloque l'envoi.
 */
export const QUOTA_MESSAGE = 'Espace du compte plein : supprimez des données ou contactez l’administrateur.';

import type { Day, Phase } from './types';

/**
 * Séries et jokers (SPEC v1.9 §2). Pur : recalculé depuis les journées et les phases, rien n'est stocké.
 */

/** Marge de réussite sans phase ou sans marge définie (SPEC v1.9 §3). */
export const DEFAULT_TOLERANCE_KCAL = 100;
/** Réserve maximale de jokers (SPEC v1.9 §2.3). */
export const MAX_JOKERS = 2;
/** Journées réussies de la série en cours pour gagner un joker (« semaine réussie »). */
export const JOKER_EVERY = 7;

export type DayOutcome = 'success' | 'missed' | 'joker' | 'pending';

export type DayResult = {
  date: string;
  outcome: DayOutcome;
  /** Journée retenue pour cette date (la plus récemment modifiée) ; absente : aucune journée. */
  day?: Day;
  /** Journée validée : blocs × 100. */
  total_kcal?: number;
  /** Journée validée : `kcal_target_snapshot`. */
  target_kcal?: number;
  tolerance_kcal: number;
  /** Série en cours après cette date. */
  streak: number;
};

export type Progress = {
  today: string;
  /** Première journée validée datée au plus tard aujourd'hui ; absente : aucune. */
  start?: string;
  /** Une entrée par date, de `start` à `today` inclus, ordre croissant. Vide sans `start`. */
  days: DayResult[];
  current: number;
  best: number;
  jokers: number;
  /** Journées réussies restant à faire dans la série pour le prochain joker (1 à JOKER_EVERY). */
  toNextJoker: number;
};

/** Marge de la phase active à cette date, sinon DEFAULT_TOLERANCE_KCAL. */
export function toleranceAt(phases: Phase[], date: string): number {
  void phases;
  void date;
  throw new Error('à implémenter');
}

/** Une journée par date, non supprimée : la plus récemment modifiée (`updated_at`), comme DayRepo.getByDate. */
export function latestByDate(days: Day[]): Map<string, Day> {
  void days;
  throw new Error('à implémenter');
}

export function computeProgress(days: Day[], phases: Phase[], today: string): Progress {
  void days;
  void phases;
  void today;
  throw new Error('à implémenter');
}

/** Une journée se valide le jour même ou après (SPEC v1.9 §1). */
export function canValidate(date: string, today: string): boolean {
  return date <= today;
}

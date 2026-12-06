import { BLOCK_KCAL } from './calc';
import { addDays } from './dates';
import type { Day, Phase } from './types';
import { activePhase } from './versions';

/**
 * Séries et jokers (SPEC v1.10 §2). Pur : recalculé depuis les journées et les phases, rien n'est stocké.
 */

/** Marge de réussite sans phase ou sans marge définie (SPEC v1.10 §3). */
export const DEFAULT_TOLERANCE_KCAL = 100;
/** Réserve maximale de jokers (SPEC v1.10 §2.3). */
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
  return activePhase(phases, date)?.tolerance_kcal ?? DEFAULT_TOLERANCE_KCAL;
}

/** Une journée par date, non supprimée : la plus récemment modifiée (`updated_at`), comme DayRepo.getByDate. */
export function latestByDate(days: Day[]): Map<string, Day> {
  const map = new Map<string, Day>();
  for (const d of days) {
    if (d.deleted_at) continue;
    const cur = map.get(d.date);
    if (!cur || d.updated_at > cur.updated_at) map.set(d.date, d);
  }
  return map;
}

/** Tolérance d'écart sur des blocs décimaux (0,5 bloc = 50 kcal) : évite les faux négatifs flottants. */
const EPSILON = 1e-6;

export function computeProgress(days: Day[], phases: Phase[], today: string): Progress {
  const byDate = latestByDate(days);
  let start: string | undefined;
  for (const [date, d] of byDate) {
    if (d.status === 'validated' && date <= today && (start === undefined || date < start)) start = date;
  }
  const out: Progress = { today, days: [], current: 0, best: 0, jokers: 0, toNextJoker: JOKER_EVERY };
  if (start === undefined) return out;
  out.start = start;

  let streak = 0;
  let best = 0;
  let jokers = 0;
  // Journées réussies depuis le dernier joker gagné (ou la dernière cassure).
  let sinceJoker = 0;

  for (let date = start; date <= today; date = addDays(date, 1)) {
    const day = byDate.get(date);
    const tolerance = toleranceAt(phases, date);
    const res: DayResult = { date, outcome: 'missed', tolerance_kcal: tolerance, streak };
    if (day) res.day = day;

    if (day?.status === 'validated') {
      res.total_kcal = day.entries.reduce((n, e) => n + e.blocks, 0) * BLOCK_KCAL;
      res.target_kcal = day.kcal_target_snapshot;
      if (Math.abs(res.total_kcal - res.target_kcal) <= tolerance + EPSILON) res.outcome = 'success';
    } else if (date === today) {
      res.outcome = 'pending';
    }

    if (res.outcome === 'success') {
      streak++;
      best = Math.max(best, streak);
      if (++sinceJoker === JOKER_EVERY) {
        sinceJoker = 0;
        jokers = Math.min(MAX_JOKERS, jokers + 1);
      }
    } else if (res.outcome === 'missed') {
      if (jokers > 0) {
        // Jour couvert par un joker : un jour OK pour la série, quelles que soient les kcal ;
        // il ne compte pas pour le joker suivant (seules les vraies réussites en rapportent).
        jokers--;
        res.outcome = 'joker';
        streak++;
        best = Math.max(best, streak);
      } else {
        streak = 0;
        sinceJoker = 0;
      }
    }
    res.streak = streak;
    out.days.push(res);
  }

  out.current = streak;
  out.best = best;
  out.jokers = jokers;
  out.toNextJoker = JOKER_EVERY - sinceJoker;
  return out;
}

/** Une journée se valide le jour même ou après (SPEC v1.10 §1). */
export function canValidate(date: string, today: string): boolean {
  return date <= today;
}

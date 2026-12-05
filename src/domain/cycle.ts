/**
 * Phase du cycle menstruel à une date (SPEC v1.9 §2). Pur, sans navigateur.
 *
 * Repères du document de référence (cycle de 28 jours) : règles J1 à J6, phase folliculaire J7 à J13,
 * ovulation J14 à J19, phase lutéale J20 à J28. Pour une autre durée, la phase lutéale garde 14 jours
 * (durée la plus stable du cycle) : l'ovulation commence à J(durée − 14) ; la phase folliculaire absorbe l'écart.
 */
import { addDays, isIsoDate } from './dates';

export const CYCLE_LENGTH_MIN = 21;
export const CYCLE_LENGTH_MAX = 45;
export const CYCLE_LENGTH_DEFAULT = 28;

/** Règles : J1 à J6 (document de référence). */
export const MENSTRUAL_DAYS = 6;
/** Fenêtre « ovulation » du document : 6 jours à partir du premier jour d'ovulation. */
export const OVULATION_DAYS = 6;
export const LUTEAL_DAYS = 14;

export type CyclePhase = 'menstruelle' | 'folliculaire' | 'ovulatoire' | 'luteale';

export const CYCLE_PHASES: readonly CyclePhase[] = ['menstruelle', 'folliculaire', 'ovulatoire', 'luteale'];

export type PhaseRange = { phase: CyclePhase; from: number; to: number };

/**
 * Bornes des phases (jours inclus, J1 = premier jour des règles) pour un cycle de `length` jours.
 * Cycle très court (moins de 21 jours, mesuré entre deux débuts saisis) : l'ovulation ne commence pas avant J7,
 * une phase vide est omise.
 */
export function phaseRanges(length: number): PhaseRange[] {
  const ovulation = Math.max(MENSTRUAL_DAYS + 1, length - LUTEAL_DAYS);
  const lutealFrom = ovulation + OVULATION_DAYS;
  const ranges: PhaseRange[] = [
    { phase: 'menstruelle', from: 1, to: MENSTRUAL_DAYS },
    { phase: 'folliculaire', from: MENSTRUAL_DAYS + 1, to: ovulation - 1 },
    { phase: 'ovulatoire', from: ovulation, to: Math.min(lutealFrom - 1, length) },
    { phase: 'luteale', from: lutealFrom, to: length },
  ];
  return ranges.filter((r) => r.from <= r.to);
}

export type CycleDay = {
  /** Jour du cycle, 1 le premier jour des règles. */
  day: number;
  /** null : données trop anciennes pour en déduire une phase (status = 'stale'). */
  phase: CyclePhase | null;
  /** Durée retenue : mesurée entre deux débuts saisis, sinon la durée moyenne déclarée. */
  length: number;
  /** Début du cycle (AAAA-MM-JJ). */
  start: string;
  /** Prochaines règles : début suivant saisi, sinon prévision (début + durée). */
  next_start: string;
  /** La durée vient de deux débuts saisis (cycle terminé). */
  measured: boolean;
  /**
   * ok : dans le cycle ; late : règles attendues, pas encore saisies (phase lutéale prolongée) ;
   * stale : plus d'un cycle de retard, aucune phase fiable.
   */
  status: 'ok' | 'late' | 'stale';
};

/** Nombre de jours de `from` à `to` (AAAA-MM-JJ). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function phaseOfDay(day: number, length: number): CyclePhase {
  const ranges = phaseRanges(length);
  return (ranges.find((r) => day >= r.from && day <= r.to) ?? ranges[ranges.length - 1]!).phase;
}

/**
 * Position de `date` dans le cycle. `starts` : débuts de règles saisis (doublons et dates invalides ignorés),
 * `cycleLength` : durée moyenne déclarée. null avant le premier début saisi.
 */
export function cycleDayAt(starts: readonly string[], cycleLength: number, date: string): CycleDay | null {
  const sorted = [...new Set(starts.filter(isIsoDate))].sort();
  let start: string | undefined;
  let next: string | undefined;
  for (const s of sorted) {
    if (s <= date) start = s;
    else {
      next = s;
      break;
    }
  }
  if (start === undefined) return null;
  const day = daysBetween(start, date) + 1;
  if (next !== undefined) {
    const length = daysBetween(start, next);
    return { day, phase: phaseOfDay(day, length), length, start, next_start: next, measured: true, status: 'ok' };
  }
  const base = { day, length: cycleLength, start, next_start: addDays(start, cycleLength), measured: false };
  if (day <= cycleLength) return { ...base, phase: phaseOfDay(day, cycleLength), status: 'ok' };
  // Règles en retard : la phase lutéale se prolonge jusqu'à la saisie d'un nouveau début.
  if (day <= 2 * cycleLength) return { ...base, phase: 'luteale', status: 'late' };
  return { ...base, phase: null, status: 'stale' };
}

/** Message d'erreur, ou null si la durée est acceptable. */
export function validateCycleLength(n: number): string | null {
  if (!Number.isInteger(n) || n < CYCLE_LENGTH_MIN || n > CYCLE_LENGTH_MAX) {
    return `La durée du cycle doit être un nombre entier de jours entre ${CYCLE_LENGTH_MIN} et ${CYCLE_LENGTH_MAX}.`;
  }
  return null;
}

/** Message d'erreur, ou null si la date de début de règles est acceptable (`today` : date locale du jour). */
export function validatePeriodStart(date: string, today: string): string | null {
  if (!isIsoDate(date)) return 'La date de début des règles est invalide.';
  if (date > today) return 'La date de début des règles ne peut pas être dans le futur.';
  return null;
}

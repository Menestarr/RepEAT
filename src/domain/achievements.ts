import { daySummary, type DayItem } from './calc';
import { addDays, toLocalDate } from './dates';
import { entryItem, isFoodEntry } from './dayEntries';
import { latestByDate, type Progress } from './progress';
import type { Day, Food, Phase, Recipe, RecipeVersion, Template } from './types';
import { activePhase } from './versions';

/** Succès (SPEC v1.10 §4). Dérivés des données, date d'obtention comprise. */

export type AchievementGroup = 'regularite' | 'proteines' | 'cuisine' | 'prevision' | 'catalogue';

export const ACHIEVEMENT_GROUPS: readonly { id: AchievementGroup; label: string }[] = [
  { id: 'regularite', label: 'Régularité' },
  { id: 'proteines', label: 'Protéines' },
  { id: 'cuisine', label: 'Cuisine' },
  { id: 'prevision', label: 'Prévision' },
  { id: 'catalogue', label: 'Catalogue' },
];

export type AchievementDef = {
  /** Stable : sert au marquage « vu » (Settings.seen_achievements). */
  id: string;
  group: AchievementGroup;
  emoji: string;
  title: string;
  description: string;
  /** Seuil d'un succès à compteur (progression affichée tant qu'il est verrouillé). */
  goal?: number;
};

export type AchievementState = AchievementDef & {
  /** Date locale AAAA-MM-JJ d'obtention ; absente : verrouillé. */
  earned_on?: string;
  /** Succès à compteur verrouillé : valeur actuelle plafonnée à `goal`. */
  progress?: { value: number; goal: number };
};

export type AchievementInput = {
  today: string;
  progress: Progress;
  /** Non supprimées (doublons de date possibles : voir latestByDate). */
  days: Day[];
  phases: Phase[];
  /** Au moins les versions des journées validées. */
  versions: Map<string, RecipeVersion>;
  /** Non supprimées, archivées comprises. */
  recipes: Recipe[];
  /** Non supprimés, archivés compris. */
  foods: Food[];
  templates: Template[];
};

const def = (
  id: string,
  group: AchievementGroup,
  emoji: string,
  title: string,
  description: string,
  goal?: number,
): AchievementDef => (goal === undefined ? { id, group, emoji, title, description } : { id, group, emoji, title, description, goal });

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  def('first-success', 'regularite', '🌱', 'Premier pas', 'Ta première journée réussie.'),
  def('streak-3', 'regularite', '🔥', 'Lancé', 'Une série de 3 jours.', 3),
  def('streak-7', 'regularite', '📅', 'Une semaine', 'Une série de 7 jours.', 7),
  def('streak-14', 'regularite', '💪', 'Deux semaines', 'Une série de 14 jours.', 14),
  def('streak-30', 'regularite', '🌟', 'Un mois', 'Une série de 30 jours.', 30),
  def('streak-60', 'regularite', '🏔️', 'Deux mois', 'Une série de 60 jours.', 60),
  def('streak-100', 'regularite', '👑', 'Cent jours', 'Une série de 100 jours.', 100),
  def('total-50', 'regularite', '🎯', '50 journées', '50 journées réussies au total.', 50),
  def('total-200', 'regularite', '🏆', '200 journées', '200 journées réussies au total.', 200),
  def('joker-saved', 'regularite', '🃏', 'Sauvé par le joker', 'Un joker a protégé ta série.'),
  def('phase-held', 'regularite', '🧭', 'Phase tenue', 'Une phase d’au moins 14 jours tenue à 80 % ou plus.'),
  def('prot-1', 'proteines', '🥚', 'Protéines au rendez-vous', 'Ta première cible de protéines atteinte.'),
  def('prot-7', 'proteines', '🍗', 'Une semaine protéinée', 'La cible de protéines atteinte 7 jours de suite.', 7),
  def('prot-30', 'proteines', '🥩', 'Protéines au long cours', 'La cible de protéines atteinte 30 journées.', 30),
  def('recipes-5', 'cuisine', '📖', 'Petit carnet', '5 recettes au catalogue.', 5),
  def('recipes-15', 'cuisine', '📚', 'Beau répertoire', '15 recettes au catalogue.', 15),
  def('recipes-30', 'cuisine', '👨‍🍳', 'Grand livre', '30 recettes au catalogue.', 30),
  def('classic-10', 'cuisine', '🍲', 'Valeur sûre', 'Une même recette dans 10 journées validées.', 10),
  def('classic-50', 'cuisine', '❤️', 'Le grand classique', 'Une même recette dans 50 journées validées.', 50),
  def('variety-20', 'cuisine', '🥗', 'Assiette variée', '20 aliments différents dans une même semaine.', 20),
  def('variety-30', 'cuisine', '🌈', 'Arc-en-ciel', '30 aliments différents dans une même semaine.', 30),
  def('plan-ahead', 'prevision', '🗓️', 'Coup d’avance', 'Une journée préparée avant le jour J.'),
  def('plan-week', 'prevision', '🧳', 'Semaine anticipée', '7 jours de suite préparés à l’avance.', 7),
  def('first-scan', 'catalogue', '📷', 'Premier scan', 'Un aliment ajouté par code-barres.'),
  def('first-custom', 'catalogue', '✏️', 'Fait maison', 'Ton premier aliment personnalisé.'),
  def('first-template', 'catalogue', '📋', 'Premier modèle', 'Ton premier modèle de journée.'),
];

type Result = { earned?: string; value?: number };

const min = (dates: string[]): string | undefined => dates.reduce<string | undefined>((m, d) => (m === undefined || d < m ? d : m), undefined);

/** Date de la N-ième d'une liste de dates (doublons permis), ordre chronologique. */
function nth(dates: string[], n: number): string | undefined {
  return [...dates].sort()[n - 1];
}

/** Séquences de dates consécutives (dates distinctes) : date où une séquence atteint `n`, et plus longue séquence. */
function runs(dates: string[], n: number): { earned?: string; longest: number } {
  const sorted = [...new Set(dates)].sort();
  let earned: string | undefined;
  let longest = 0;
  let len = 0;
  let prev: string | undefined;
  for (const d of sorted) {
    len = prev !== undefined && addDays(prev, 1) === d ? len + 1 : 1;
    longest = Math.max(longest, len);
    if (len >= n && earned === undefined) earned = d;
    prev = d;
  }
  return earned === undefined ? { longest } : { earned, longest };
}

/** Lundi de la semaine ISO d'une date. */
function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}

const localDate = (iso: string): string => toLocalDate(new Date(iso));

/** Phase terminée tenue : date (veille de la suivante) de la première qui remplit la condition. */
function phaseHeld(phases: Phase[], progress: Progress): string | undefined {
  const starts = [...new Set(phases.filter((p) => !p.deleted_at).map((p) => p.start_date))].sort();
  const outcomes = new Map(progress.days.map((r) => [r.date, r.outcome]));
  for (let i = 0; i + 1 < starts.length; i++) {
    const next = starts[i + 1]!;
    if (next > progress.today) break;
    let length = 0;
    let held = 0;
    for (let d = starts[i]!; d < next; d = addDays(d, 1)) {
      length++;
      const o = outcomes.get(d);
      if (o === 'success' || o === 'joker') held++;
    }
    if (length >= 14 && held >= 0.8 * length - 1e-9) return addDays(next, -1);
  }
  return undefined;
}

/** Tous les succès, dans l'ordre de ACHIEVEMENTS. */
export function computeAchievements(input: AchievementInput): AchievementState[] {
  const { today, progress, versions, phases } = input;
  const live = <T extends { deleted_at?: string }>(xs: T[]): T[] => xs.filter((x) => !x.deleted_at);
  const validated = [...latestByDate(input.days).values()]
    .filter((d) => d.status === 'validated' && d.date <= today)
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  const successes = progress.days.filter((r) => r.outcome === 'success').map((r) => r.date);

  // Protéines
  const protDates: string[] = [];
  for (const day of validated) {
    const target = activePhase(phases, day.date)?.prot_target_g;
    if (target === undefined) continue;
    const items: DayItem[] = [];
    for (const e of day.entries) {
      const item = entryItem(e, versions);
      if (!item) break;
      items.push(item);
    }
    if (items.length !== day.entries.length) continue;
    if (Math.round(daySummary(items, day.kcal_target_snapshot).macros.prot) >= target) protDates.push(day.date);
  }
  const protRun = runs(protDates, 7);

  // Cuisine : recettes les plus utilisées, variété par semaine
  const byRecipe = new Map<string, string[]>();
  const weeks = new Map<string, { foods: Set<string> }>();
  let maxVariety = 0;
  const varietyDate = new Map<number, string>();
  for (const day of validated) {
    const w = weekStart(day.date);
    const week = weeks.get(w) ?? { foods: new Set<string>() };
    weeks.set(w, week);
    const recipes = new Set<string>();
    for (const e of day.entries) {
      // Aliment seul (SPEC v1.14) : compte pour la variété, pas comme recette.
      if (isFoodEntry(e)) {
        week.foods.add(e.food.food_id);
        continue;
      }
      const v = versions.get(e.recipe_version_id);
      if (!v) continue;
      recipes.add(v.recipe_id);
      for (const l of v.lines) week.foods.add(l.food_id);
    }
    for (const r of recipes) byRecipe.set(r, [...(byRecipe.get(r) ?? []), day.date]);
    maxVariety = Math.max(maxVariety, week.foods.size);
    for (const n of [20, 30]) if (week.foods.size >= n && !varietyDate.has(n)) varietyDate.set(n, day.date);
  }
  const classicDates = (n: number): string | undefined => min([...byRecipe.values()].map((ds) => nth(ds, n)).filter((d): d is string => d !== undefined));
  const maxClassic = Math.max(0, ...[...byRecipe.values()].map((ds) => ds.length));

  // Prévision
  const plannedDates = validated.filter((d) => localDate(d.created_at) < d.date).map((d) => d.date);
  const planRun = runs(plannedDates, 7);

  const recipeDates = live(input.recipes).map((r) => localDate(r.created_at));
  const foods = live(input.foods);
  const firstFood = (pred: (f: Food) => boolean): string | undefined => min(foods.filter(pred).map((f) => localDate(f.created_at)));

  const streakAt = (n: number): string | undefined => progress.days.find((r) => (r.outcome === 'success' || r.outcome === 'joker') && r.streak >= n)?.date;

  const results: Record<string, Result> = {
    'first-success': { earned: successes[0] },
    'joker-saved': { earned: progress.days.find((r) => r.outcome === 'joker')?.date },
    'phase-held': { earned: phaseHeld(phases, progress) },
    'prot-1': { earned: protDates[0] },
    'prot-7': { earned: protRun.earned, value: protRun.longest },
    'prot-30': { earned: nth(protDates, 30), value: protDates.length },
    'classic-10': { earned: classicDates(10), value: maxClassic },
    'classic-50': { earned: classicDates(50), value: maxClassic },
    'variety-20': { earned: varietyDate.get(20), value: maxVariety },
    'variety-30': { earned: varietyDate.get(30), value: maxVariety },
    'plan-ahead': { earned: plannedDates[0] },
    'plan-week': { earned: planRun.earned, value: planRun.longest },
    'first-scan': { earned: firstFood((f) => f.source === 'off' || !!f.barcode) },
    'first-custom': { earned: firstFood((f) => f.source === 'custom') },
    'first-template': { earned: min(live(input.templates).map((t) => localDate(t.created_at))) },
  };
  for (const n of [3, 7, 14, 30, 60, 100]) results[`streak-${n}`] = { earned: streakAt(n), value: progress.best };
  for (const n of [50, 200]) results[`total-${n}`] = { earned: nth(successes, n), value: successes.length };
  for (const n of [5, 15, 30]) results[`recipes-${n}`] = { earned: nth(recipeDates, n), value: recipeDates.length };

  return ACHIEVEMENTS.map((a): AchievementState => {
    const r = results[a.id] ?? {};
    if (r.earned !== undefined) return { ...a, earned_on: r.earned };
    if (a.goal !== undefined) return { ...a, progress: { value: Math.min(r.value ?? 0, a.goal), goal: a.goal } };
    return { ...a };
  });
}

/** Succès obtenus et pas encore vus. */
export function unseen(states: readonly AchievementState[], seen: readonly string[]): AchievementState[] {
  const s = new Set(seen);
  return states.filter((a) => a.earned_on !== undefined && !s.has(a.id));
}

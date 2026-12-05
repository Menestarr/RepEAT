import type { Progress } from './progress';
import type { Day, Food, Phase, Recipe, RecipeVersion, Template } from './types';

/** Succès (SPEC v1.9 §4). Dérivés des données, date d'obtention comprise. */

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

export const ACHIEVEMENTS: readonly AchievementDef[] = [];

/** Tous les succès, dans l'ordre de ACHIEVEMENTS. */
export function computeAchievements(input: AchievementInput): AchievementState[] {
  void input;
  throw new Error('à implémenter');
}

/** Succès obtenus et pas encore vus. */
export function unseen(states: readonly AchievementState[], seen: readonly string[]): AchievementState[] {
  const s = new Set(seen);
  return states.filter((a) => a.earned_on !== undefined && !s.has(a.id));
}

import { repos } from '../data';
import { computeAchievements, unseen, type AchievementState } from '../domain/achievements';
import { todayLocal } from '../domain/dates';
import { recipeVersionIds } from '../domain/foodEntries';
import { fmtSigned } from '../domain/format';
import { computeProgress, type Progress } from '../domain/progress';
import type { RecipeVersion } from '../domain/types';
import { confetti } from './confetti';
import { data } from './store.svelte';
import { errorText, notify } from './toast.svelte';

/** État partagé de la page Progrès, de l'onglet (pastille) et de l'annonce de validation (SPEC v1.10 §4.1, §5). */
export const progressState: {
  progress: Progress | null;
  achievements: AchievementState[];
  unseenIds: string[];
  loaded: boolean;
} = $state({ progress: null, achievements: [], unseenIds: [], loaded: false });

function uniq(a: string[]): string[] {
  return a.filter((x, i) => a.indexOf(x) === i);
}

type Computed = { progress: Progress; achievements: AchievementState[]; seen: string[] };

let latest = 0;
let applied = 0;

async function compute(): Promise<Computed> {
  const r = repos();
  const today = todayLocal();
  const [days, phases, recipes, foods, templates, settings] = await Promise.all([
    r.days.list(),
    r.phases.list(),
    r.recipes.list({ includeArchived: true }),
    r.foods.list({ includeArchived: true }),
    r.templates.list(),
    r.settings.get(),
  ]);
  const ids = uniq(days.filter((d) => d.status === 'validated').flatMap((d) => recipeVersionIds(d.entries)));
  const versions: Map<string, RecipeVersion> = ids.length ? await r.recipes.getVersions(ids) : new Map();
  const progress = computeProgress(days, phases, today);
  const achievements = computeAchievements({ today, progress, days, phases, versions, recipes, foods, templates });
  let seen = settings.seen_achievements;
  if (seen === undefined) {
    // Premier calcul sur cet appareil : l'existant est marqué vu sans annonce.
    seen = achievements.filter((a) => a.earned_on !== undefined).map((a) => a.id);
    await r.settings.set({ seen_achievements: seen });
  }
  return { progress, achievements, seen };
}

/** Recalcule l'état. Un résultat périmé (une demande plus récente a déjà été appliquée) n'écrase rien. */
async function refresh(): Promise<Computed | undefined> {
  const mine = ++latest;
  try {
    const c = await compute();
    if (mine > applied) {
      applied = mine;
      progressState.progress = c.progress;
      progressState.achievements = c.achievements;
      progressState.unseenIds = unseen(c.achievements, c.seen).map((a) => a.id);
      progressState.loaded = true;
    }
    return c;
  } catch (e) {
    if (mine === latest) notify(errorText(e), 'error');
    return undefined;
  }
}

/** Marque tous les succès obtenus comme vus. */
export async function markAllSeen(): Promise<void> {
  try {
    const earned = progressState.achievements.filter((a) => a.earned_on !== undefined).map((a) => a.id);
    const seen = (await repos().settings.get()).seen_achievements ?? [];
    const merged = uniq([...seen, ...earned]);
    if (merged.length === seen.length) return;
    await repos().settings.set({ seen_achievements: merged });
    progressState.unseenIds = [];
  } catch (e) {
    notify(errorText(e), 'error');
  }
}

/** Après validation d'une journée : une seule notification (résultat, série, succès débloqués), succès annoncés marqués vus. */
export async function announceValidation(date: string): Promise<void> {
  const c = await refresh();
  if (!c) {
    notify('Journée validée.');
    return;
  }
  const res = c.progress.days.find((d) => d.date === date);
  let text = 'Journée validée.';
  if (res?.outcome === 'success') {
    text = `Journée réussie, série de ${res.streak} jour${res.streak > 1 ? 's' : ''}.`;
  } else if (res && res.total_kcal !== undefined && res.target_kcal !== undefined) {
    text = `Journée validée, hors marge (écart ${fmtSigned(res.total_kcal - res.target_kcal)} kcal).`;
  }
  const fresh = unseen(c.achievements, c.seen);
  if (fresh.length) text += ` Succès débloqué : ${fresh.map((a) => a.title).join(', ')}.`;
  notify(text);
  if (res?.outcome === 'success' || fresh.length) confetti();
  if (fresh.length) {
    try {
      await repos().settings.set({ seen_achievements: uniq([...c.seen, ...fresh.map((a) => a.id)]) });
      progressState.unseenIds = progressState.unseenIds.filter((id) => !fresh.some((a) => a.id === id));
    } catch (e) {
      notify(errorText(e), 'error');
    }
  }
}

// Recalcul à chaque écriture et au changement de date locale (app restée ouverte).
// Écritures en rafale (− / + répétés) : un seul recalcul, 300 ms après la dernière.
let day = todayLocal();
let timer: ReturnType<typeof setTimeout> | undefined;
$effect.root(() => {
  $effect(() => {
    void data.rev;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 300);
  });
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || todayLocal() === day) return;
  day = todayLocal();
  void refresh();
});

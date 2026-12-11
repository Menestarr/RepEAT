import type { Phase, RecipeVersion } from './types';

type Ordered = Pick<RecipeVersion, 'created_at' | 'id'>;

function compareVersions(a: Ordered, b: Ordered): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Tri chronologique : created_at, puis id. Le numéro de version en est dérivé. */
export function sortVersions<T extends Ordered>(versions: T[]): T[] {
  return [...versions].sort(compareVersions);
}

export function currentVersion<T extends Ordered>(versions: T[]): T | undefined {
  return sortVersions(versions).at(-1);
}

/** Contenu d'une version comparé pour décider d'une nouvelle version : lignes, cuisson et assaisonnement (v1.14). */
export type VersionContent = Pick<RecipeVersion, 'lines' | 'cooking' | 'extras'>;

/** Même contenu : mêmes lignes, même cuisson, même assaisonnement (champs absents = vides). */
export function sameContent(a: VersionContent, b: VersionContent): boolean {
  return (
    JSON.stringify(a.lines) === JSON.stringify(b.lines) &&
    JSON.stringify(a.cooking ?? null) === JSON.stringify(b.cooking ?? null) &&
    JSON.stringify(a.extras ?? []) === JSON.stringify(b.extras ?? [])
  );
}

/** Phase active à une date : la plus récente dont start_date <= date. */
export function activePhase(phases: Phase[], date: string): Phase | undefined {
  let best: Phase | undefined;
  for (const p of phases) {
    if (p.deleted_at || p.start_date > date) continue;
    if (
      !best ||
      p.start_date > best.start_date ||
      (p.start_date === best.start_date && p.updated_at > best.updated_at)
    ) {
      best = p;
    }
  }
  return best;
}

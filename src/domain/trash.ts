/** Recettes supprimées récemment (v1.19.1) : consultables et restaurables depuis le catalogue. */
import { daysSince } from './dates';
import type { Recipe } from './types';

/** Durée d'affichage dans « Supprimées récemment ». Au-delà, la recette reste en base (journées) et restaurable par son lien. */
export const TRASH_DAYS = 30;

/** Recettes supprimées depuis moins de `days` jours, plus récentes d'abord. */
export function recentlyDeleted<T extends Pick<Recipe, 'id' | 'deleted_at'>>(recipes: T[], now: Date, days = TRASH_DAYS): (T & { deleted_at: string })[] {
  return recipes
    .filter((r): r is T & { deleted_at: string } => !!r.deleted_at && daysSince(r.deleted_at, now) <= days)
    .sort((a, b) => (a.deleted_at !== b.deleted_at ? (a.deleted_at < b.deleted_at ? 1 : -1) : a.id < b.id ? -1 : 1));
}

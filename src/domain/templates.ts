import type { Template } from './types';

/** Tri des modèles : utilisés le plus récemment d'abord, puis jamais utilisés, par nom. */
export function byRecentUse(a: Template, b: Template): number {
  if (a.last_used_at && b.last_used_at) {
    if (a.last_used_at !== b.last_used_at) return a.last_used_at < b.last_used_at ? 1 : -1;
  } else if (a.last_used_at) return -1;
  else if (b.last_used_at) return 1;
  return a.name.localeCompare(b.name, 'fr');
}

/** kcal d'un modèle tel qu'enregistré (1 bloc = 100 kcal). */
export function templateKcal(t: Template): number {
  return t.entries.reduce((s, e) => s + e.blocks, 0) * 100;
}

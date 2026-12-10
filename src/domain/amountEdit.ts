/**
 * Ajustement par les quantités (SPEC v1.14 §1) : on saisit la quantité d'un aliment d'une recette du jour,
 * on obtient les kcal, protéines et lipides de l'entrée. Sens inverse du mode macros (SPEC v1.2 §7).
 *
 * Le modèle ne change pas : une entrée reste des blocs (multiples de 0,5, soit 50 kcal) et, en mode macros,
 * une cible P/L. La saisie fixe le facteur du rôle de la ligne (tous les aliments du rôle varient
 * ensemble). Les kcal obtenues sont arrondies à 50 ; l'écart d'arrondi (25 kcal au plus) est absorbé
 * par les rôles non saisis, au prorata de leurs kcal, s'il les change de MAX_FREE_CHANGE au plus ; sinon
 * (aucun rôle libre, ou trop peu de kcal libres) par tous les rôles. La cible P/L est alors celle des
 * quantités obtenues, au centième de gramme : le solveur la retrouve.
 */
import { BLOCK_KCAL, lineGrams, roleGroups, scaleFactor, solveMacros, type Macros } from './calc';
import { kcalToBlocks } from './dayInput';
import { roleOf, type RoleScales } from './macroTarget';
import { MACRO_ROLES, type MacroRole, type MacroTarget, type RecipeLine } from './types';

type Lines = { lines: RecipeLine[] };

/** Brouillon de l'ajustement d'une entrée : validé seulement par l'utilisateur. */
export type EntryDraft = {
  blocks: number;
  /** Absent : proportions de la recette. */
  macros?: MacroTarget;
  /** Facteurs des rôles saisis par quantité, gardés d'une saisie à l'autre. */
  pinned: Partial<RoleScales>;
};

export type AmountEdit = {
  draft: EntryDraft;
  /** kcal des quantités saisies, avant l'arrondi à 50. */
  raw_kcal: number;
};

const EPS = 1e-9;

/** Variation relative maximale des rôles libres pour absorber l'arrondi : au-delà, tous les rôles l'absorbent. */
export const MAX_FREE_CHANGE = 0.5;

/** Une ligne se règle par sa quantité si elle a des kcal (les autres suivent le facteur global). */
export function isAdjustableLine(line: RecipeLine): boolean {
  return (line.food_snapshot.kcal_100g ?? 0) > 0 && lineGrams(line) > 0;
}

/** Facteur de chaque rôle pour une entrée : solution du mode macros, sinon le facteur global. */
export function roleScales(v: Lines, blocks: number, macros?: MacroTarget): RoleScales {
  const sol = macros ? solveMacros(v, blocks, macros) : null;
  if (sol) return { ...sol.scales };
  const f = scaleFactor(v, blocks);
  return { prot: f, carb: f, fat: f };
}

/** Rôles avec des kcal dans la recette (les seuls qu'on puisse régler). */
function rolesWithKcal(groups: Record<MacroRole, Macros>): MacroRole[] {
  return MACRO_ROLES.filter((r) => groups[r].kcal > 0);
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Nouvelle entrée après la saisie de `grams` (grammes exacts, ≥ 0) pour la ligne `index`.
 * null si la ligne ne se règle pas par sa quantité, ou si l'entrée n'aurait plus de kcal.
 */
export function editLineGrams(v: Lines, draft: EntryDraft, index: number, grams: number): AmountEdit | null {
  const line = v.lines[index];
  if (!line || !isAdjustableLine(line) || !Number.isFinite(grams) || grams < 0) return null;
  const role = roleOf(line);
  const groups = roleGroups(v);
  const roles = rolesWithKcal(groups);
  const pinned: Partial<RoleScales> = { ...draft.pinned, [role]: grams / lineGrams(line) };

  const scales = roleScales(v, draft.blocks, draft.macros);
  for (const r of roles) if (pinned[r] !== undefined) scales[r] = pinned[r];
  const kcalOf = (rs: readonly MacroRole[]) => rs.reduce((acc, r) => acc + scales[r] * groups[r].kcal, 0);

  const raw = kcalOf(roles);
  if (!(raw > EPS)) return null;

  const blocks = Math.max(0.5, kcalToBlocks(raw));
  const target = blocks * BLOCK_KCAL;
  // Rôles libres : non saisis et présents dans la portion.
  const free = roles.filter((r) => pinned[r] === undefined && scales[r] * groups[r].kcal > EPS);
  const freeKcal = kcalOf(free);
  if (freeKcal > EPS && Math.abs(target - raw) <= MAX_FREE_CHANGE * freeKcal) {
    const k = (freeKcal + target - raw) / freeKcal;
    for (const r of free) scales[r] *= k;
  } else {
    for (const r of roles) scales[r] *= target / raw;
  }

  const achieved = roles.reduce(
    (acc, r) => ({ prot: acc.prot + scales[r] * groups[r].prot, fat: acc.fat + scales[r] * groups[r].fat }),
    { prot: 0, fat: 0 },
  );
  const next: EntryDraft = { blocks, pinned };
  // Un seul rôle réglable : toutes les lignes varient ensemble, les kcal suffisent.
  if (roles.length >= 2) next.macros = { prot: round2(achieved.prot), fat: round2(achieved.fat) };
  return { draft: next, raw_kcal: raw };
}

/** Noms des autres aliments réglables du même rôle : ils varient avec la ligne `index`. */
export function linkedLines(v: Lines, index: number): string[] {
  const line = v.lines[index];
  if (!line || !isAdjustableLine(line)) return [];
  const role = roleOf(line);
  return v.lines.filter((l, i) => i !== index && isAdjustableLine(l) && roleOf(l) === role).map((l) => l.food_snapshot.name);
}

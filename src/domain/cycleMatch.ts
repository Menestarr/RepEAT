/**
 * Recettes adaptées à la phase du cycle (SPEC v1.12 §2). Pur, sans navigateur.
 *
 * Un ingrédient correspond à un repère de la phase quand le nom de l'aliment **commence** par une des formes du repère
 * (mots comparés au singulier, accents ignorés) : « Épinard, cru » correspond à « Épinards », pas « Poisson blanc à la
 * florentine (sauce aux épinards) ». Si le mot suivant est « de », « d' » ou « du », l'aliment est un autre aliment
 * (« Pomme de terre », « Noix de coco », « Laitue de mer ») : pas de correspondance, sauf forme qui l'inclut.
 *
 * Seuls les ingrédients principaux comptent : au moins MAIN_SHARE de la masse de la recette. Une cuillère d'huile
 * d'olive, une gousse d'ail ou une pincée de curcuma ne font pas d'un plat une recette de la phase.
 */
import { normalize } from '../ciqual/format';
import { stem } from '../ciqual/search';
import { lineGrams } from './calc';
import type { CyclePhase } from './cycle';
import { PHASE_ADVICE } from './cycleAdvice';
import { resolveEntry } from './entry';
import { kcalToBlocks } from './dayInput';
import { versionTotals } from './calc';
import type { Recipe, RecipeVersion, Swap } from './types';

/** Part minimale de la masse de la recette pour qu'un ingrédient compte (5 %). */
export const MAIN_SHARE = 0.05;

export const MAX_PHASE_PICKS = 5;

/**
 * Formes reconnues d'un repère, quand le libellé du document ne suffit pas. Sans entrée : le libellé, sans parenthèse.
 * Syntaxe d'une forme : mots du début du nom ; `+mot` : mot exigé ailleurs dans le nom ; `=mot` : mot exact (sans
 * réduction au singulier, « pates » ≠ « pâté »). Liste vide : repère sans aliment de recette (boissons, plats).
 */
const FORMS: Record<string, readonly string[]> = {
  'Fruits rouges (myrtilles, fraises, framboises)': ['fruits rouges', 'myrtille', 'fraise', 'framboise'],
  'Fruits rouges': ['fruits rouges', 'myrtille', 'fraise', 'framboise'],
  Baies: ['baie', 'myrtille', 'fraise', 'framboise', 'groseille', 'mure', 'cassis', 'canneberge'],
  Agrumes: ['orange', 'citron', 'pomelo', 'pamplemousse', 'mandarine', 'clementine'],
  Pomelo: ['pomelo', 'pamplemousse'],
  Légumineuses: ['lentille', 'pois chiche', 'haricot rouge', 'haricot blanc', 'haricot noir', 'haricot sec', 'flageolet', 'feve', 'pois casse', 'legume sec'],
  Haricots: ['haricot rouge', 'haricot blanc', 'haricot noir', 'haricot sec', 'flageolet'],
  Poisson: ['poisson', 'saumon', 'cabillaud', 'thon', 'maquereau', 'sardine', 'truite', 'colin', 'lieu', 'merlu', 'dorade', 'bar', 'sole', 'eglefin', 'hareng'],
  Pâtes: ['=pates'],
  'Pâtes complètes': ['=pates +complet', '=pates +integral'],
  'Pain complet': ['pain complet', 'pain integral'],
  'Pain complet ou aux graines': ['pain complet', 'pain integral', 'pain aux graines', 'pain aux cereales'],
  'Riz basmati ou complet': ['riz basmati', 'riz complet'],
  'Graines de lin ou de chia': ['graine de lin', 'lin', 'graine de chia', 'chia'],
  'Graines de chia': ['graine de chia', 'chia'],
  Lin: ['lin', 'graine de lin'],
  Sésame: ['sesame', 'graine de sesame'],
  'Graines de sésame': ['sesame', 'graine de sesame'],
  Pavot: ['pavot', 'graine de pavot'],
  'Graines de courge': ['graine de courge', 'courge graine'],
  'Graines de tournesol': ['graine de tournesol', 'tournesol graine'],
  "Jaunes d'œufs": ["jaune d'oeuf", 'oeuf'],
  'Chocolat noir 70 %': ['chocolat noir'],
  "Flocons d'avoine": ["flocon d'avoine", 'avoine'],
  'Pommes de terre vapeur': ['pomme de terre'],
  'Carottes crues râpées': ['carotte'],
  'Carottes cuites': ['carotte'],
  'Persil frais': ['persil'],
  'Oignon cru': ['oignon'],
  'Poivrons crus': ['poivron'],
  'Bœuf maigre': ['boeuf'],
  'Veau maigre': ['veau'],
  'Poulet fermier': ['poulet'],
  'Foie de volaille': ['foie de volaille', 'foie de poulet'],
  'Abricots secs': ['abricot +sec'],
  'Yaourt nature': ['yaourt +nature', 'lait fermente +nature'],
  Kéfir: ['kefir de lait', 'kefir'],
  "Purée d'amandes": ["puree d'amande"],
  // Boissons et plats : pas un ingrédient de recette (l'eau de cuisson n'est pas un repère).
  Eau: [],
  'Eau citronnée': [],
  'Eau citronnée le matin': [],
  'Infusions, tisanes': [],
  Tisane: [],
  Thé: [],
  'Tisane de menthe poivrée, infusion de fenouil': [],
  'Smoothie vert': [],
  'Smoothie vert (épinards, pomme, menthe, citron)': [],
  'Soupe froide': [],
  'Salades colorées': [],
  'Infusions (ortie, pissenlit, gingembre, camomille)': [],
};

/** Mots qui, juste après la forme, en font un autre aliment (« pomme de terre »). */
const COMPLEMENT = new Set(['de', 'd', 'du', 'des']);

type Form = { head: { s: string; exact: boolean }[]; also: string[] };

function parseForm(f: string): Form {
  const head: Form['head'] = [];
  const also: string[] = [];
  for (const part of f.split(' ')) {
    if (part.startsWith('+')) also.push(stem(normalize(part.slice(1))));
    else if (part.startsWith('=')) head.push({ s: normalize(part.slice(1)), exact: true });
    else for (const t of normalize(part).split(' ').filter(Boolean)) head.push({ s: stem(t), exact: false });
  }
  return { head, also };
}

/** Libellé affiché d'un repère : sans parenthèse (« Fruits rouges »). */
export function adviceLabel(item: string): string {
  return item.replace(/\s*\(.*\)\s*$/, '').trim();
}

export function formsOf(item: string): readonly string[] {
  return FORMS[item] ?? [adviceLabel(item)];
}

const parsed = new Map<string, Form[]>();
function parsedForms(item: string): Form[] {
  let p = parsed.get(item);
  if (!p) {
    p = formsOf(item).map(parseForm);
    parsed.set(item, p);
  }
  return p;
}

/** Le nom d'aliment correspond-il au repère ? */
export function matchesAdvice(foodName: string, item: string): boolean {
  const raw = normalize(foodName).split(' ').filter(Boolean);
  const stems = raw.map(stem);
  return parsedForms(item).some(({ head, also }) => {
    if (head.length === 0 || raw.length < head.length) return false;
    if (!head.every((h, i) => (h.exact ? raw[i] : stems[i]) === h.s)) return false;
    const next = raw[head.length];
    if (next !== undefined && COMPLEMENT.has(next)) return false;
    return also.every((a) => stems.includes(a));
  });
}

/** Repères de la phase, dans l'ordre du document, sans doublon (« à limiter » exclu). */
export function phaseItems(phase: CyclePhase): string[] {
  return [...new Set(PHASE_ADVICE[phase].groups.flatMap((g) => g.items))];
}

/** Premier repère de la phase auquel correspond l'aliment, ou null. */
export function adviceFor(foodName: string, items: readonly string[]): string | null {
  return items.find((it) => matchesAdvice(foodName, it)) ?? null;
}

export type PhasePick = {
  recipe_id: string;
  name: string;
  /** Repères trouvés parmi les ingrédients principaux, libellés courts, dans l'ordre de la recette, sans doublon. */
  matches: string[];
  /** Part de la masse de la recette couverte par ces ingrédients (0 à 1). */
  share: number;
};

export type PhasePickInput = {
  recipes: {
    recipe: Pick<Recipe, 'id' | 'name' | 'archived' | 'deleted_at'>;
    version?: Pick<RecipeVersion, 'lines'>;
    /** Remplacements d'une entrée (v1.14 §8) : lignes principales après remplacement ; partie fixe exclue. */
    swaps?: Swap[];
  }[];
  phase: CyclePhase;
};

/** Toutes les recettes adaptées, classées : plus de repères, puis plus grande part, puis nom. */
export function phasePicks({ recipes, phase }: PhasePickInput): PhasePick[] {
  const items = phaseItems(phase);
  const out: PhasePick[] = [];
  for (const { recipe, version, swaps } of recipes) {
    if (!version || recipe.archived || recipe.deleted_at) continue;
    // Avec remplacements : lignes principales de l'entrée résolue (recette entière, partie fixe exclue).
    const lines = swaps
      ? resolveEntry({ lines: version.lines }, { blocks: Math.max(0.5, kcalToBlocks(versionTotals(version).kcal)), swaps }).lines.map((l) => ({
          name: l.name,
          grams: l.grams,
        }))
      : version.lines.map((line) => ({ name: line.food_snapshot.name, grams: lineGrams(line) }));
    const total = lines.reduce((t, l) => t + l.grams, 0);
    if (!(total > 0)) continue;
    const matches: string[] = [];
    let share = 0;
    for (const l of lines) {
      if (l.grams / total < MAIN_SHARE) continue;
      const it = adviceFor(l.name, items);
      if (!it) continue;
      share += l.grams / total;
      const label = adviceLabel(it);
      if (!matches.includes(label)) matches.push(label);
    }
    if (matches.length > 0) out.push({ recipe_id: recipe.id, name: recipe.name, matches, share });
  }
  return out.sort(
    (a, b) => b.matches.length - a.matches.length || b.share - a.share || a.name.localeCompare(b.name, 'fr'),
  );
}

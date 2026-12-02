/**
 * Aliments génériques embarqués (SPEC v1.2 §2) : produits courants absents de Ciqual 2025.
 *
 * Valeurs typiques d'étiquette, pour 100 g, signalées « valeur indicative » :
 * elles varient d'une marque à l'autre et sont à vérifier sur le produit acheté.
 * Comme pour Ciqual, l'aliment est copié dans `foods` à sa première utilisation,
 * puis ses valeurs sont figées et modifiables.
 */
import { normalize } from '../ciqual/format';
import { buildIndex, search, type SearchIndex } from '../ciqual/search';
import type { UnitStep } from '../domain/types';

export type GenericFood = {
  /** Identifiant stable (« skyr-nature »), conservé dans l'aliment copié. */
  code: string;
  name: string;
  norm: string;
  kcal: number;
  prot: number;
  carb: number;
  fat: number;
  density_g_ml?: number;
  unit_weight_g?: number;
  unit_label?: string;
  unit_step?: UnitStep;
};

type Def = Omit<GenericFood, 'norm'>;

const DEFS: readonly Def[] = [
  { code: 'skyr-nature', name: 'Skyr nature, 0% MG', kcal: 63, prot: 11, carb: 4, fat: 0.2, unit_weight_g: 150, unit_label: 'pot', unit_step: 1 },
  { code: 'cottage-cheese', name: 'Cottage cheese (fromage frais en grains)', kcal: 98, prot: 11, carb: 3.4, fat: 4.3 },
  {
    code: 'chocolat-noir-85',
    name: 'Chocolat noir 85 % de cacao, tablette',
    kcal: 580,
    prot: 12.5,
    carb: 19,
    fat: 46,
    unit_weight_g: 10,
    unit_label: 'carré',
    unit_step: 1,
  },
  { code: 'puree-amande', name: "Purée d'amande complète", kcal: 630, prot: 25, carb: 7, fat: 53 },
  { code: 'whey-nature', name: 'Whey (protéine de lactosérum en poudre), nature', kcal: 400, prot: 80, carb: 6, fat: 6, unit_weight_g: 30, unit_label: 'dose', unit_step: 1 },
  { code: 'whey-aromatisee', name: 'Whey (protéine de lactosérum en poudre), aromatisée', kcal: 390, prot: 74, carb: 8, fat: 6.5, unit_weight_g: 30, unit_label: 'dose', unit_step: 1 },
  {
    code: 'pain-croustillant-seigle',
    name: 'Pain croustillant suédois au seigle complet (type Wasa)',
    kcal: 340,
    prot: 9,
    carb: 62,
    fat: 1.5,
    unit_weight_g: 10,
    unit_label: 'tranche',
    unit_step: 1,
  },
];

export const GENERIC_FOODS: readonly GenericFood[] = DEFS.map((d) => ({ ...d, norm: normalize(d.name) }));

const byCode = new Map(GENERIC_FOODS.map((g) => [g.code, g]));
let index: SearchIndex<GenericFood> | null = null;

export function searchGeneric(query: string, limit = 10): GenericFood[] {
  index ??= buildIndex([...GENERIC_FOODS]);
  return search(index, query, limit);
}

export function genericByCode(code: string): GenericFood | undefined {
  return byCode.get(code);
}

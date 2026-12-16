/**
 * Données de démonstration des tutoriels, écrites par les repositories de l'app (mêmes validations, même format
 * synchronisé) dans une base fake-indexeddb, puis relues table par table : ce sont les lignes que le serveur
 * simulé renvoie à la première synchronisation.
 *
 * Usage : npx tsx tutos/lib/seed.ts '<options JSON>'  → JSON { rows, ids } sur la sortie standard.
 */
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fromRow, type CiqualFood } from '../../src/ciqual/format';
import { RepeatDB, SYNCED_TABLES } from '../../src/data/db';
import { createDexieRepos } from '../../src/data/dexieRepos';
import { addDays } from '../../src/domain/dates';
import type { Category, DayEntry, Food, Meal, RecipeEntry } from '../../src/domain/types';
import { genericByCode } from '../../src/generic/foods';

export type SeedOptions = {
  /** Date du film (AAAA-MM-JJ), « aujourd'hui » dans l'app. */
  today: string;
  /** Journées validées d'affilée jusqu'à hier (série). */
  streak?: number;
  /** Entrées d'aujourd'hui : noms de recettes avec kcal et moment, ou aliments seuls. */
  todayEntries?: ({ recipe: string; kcal: number; meal?: Meal } | { food: string; grams: number; meal?: Meal })[];
  /** Journées préparées à l'avance (non validées) les N jours après aujourd'hui. */
  planned?: number;
  /** Pas de phase : premier lancement. */
  noPhase?: boolean;
  /** Suivi du cycle activé, débuts de règles (dates). */
  cycle?: { length: number; starts: string[] };
  /** Recettes à mettre dans « Supprimées récemment ». */
  deleted?: string[];
  /** Identifiants de l'espace de noms (deux comptes de démo différents ne partagent rien). */
  ns?: string;
};

// privacy.ts lit import.meta.env (Vite) : la version est relue dans le source.
const PRIVACY_VERSION = /PRIVACY_VERSION = '([^']+)'/.exec(readFileSync(new URL('../../src/cloud/privacy.ts', import.meta.url), 'utf8'))![1];

const opts: SeedOptions = JSON.parse(process.argv[2] ?? '{}');
const NS = opts.ns ?? 'camille';

// Identifiants déterministes (UUID v4 en minuscules) : même film, mêmes données.
let counter = 0;
const uuid = (label = String(counter++)): string => {
  const h = createHash('sha256').update(`${NS}:${label}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

// Horloge figée le matin du film à 5 h UTC, une seconde de plus à chaque lecture : updated_at ordonnés et antérieurs
// à tout ce que le film écrira.
const RealDate = Date;
let tick = RealDate.parse(`${opts.today}T05:00:00.000Z`);
class FixedDate extends RealDate {
  constructor(...a: unknown[]) {
    if (a.length === 0) super(tick++ * 1);
    else super(...(a as [string]));
  }
  static now() {
    return tick++;
  }
}
globalThis.Date = FixedDate as DateConstructor;

const ciqual = new Map<string, CiqualFood>(
  (JSON.parse(readFileSync(new URL('../../public/ciqual-2025.json', import.meta.url), 'utf8')) as Parameters<typeof fromRow>[0][]).map(
    (r) => {
      const f = fromRow(r);
      return [f.code, f];
    },
  ),
);

const db = new RepeatDB(`seed-${NS}`);
const repos = createDexieRepos(db, () => uuid());

const foods: Record<string, Food> = {};
async function cq(key: string, code: string, patch: Partial<Food> = {}) {
  const c = ciqual.get(code);
  if (!c) throw new Error(`Ciqual ${code} absent`);
  let f = await repos.foods.fromCiqual(c);
  if (Object.keys(patch).length) f = await repos.foods.update(f.id, patch);
  foods[key] = f;
}
async function gen(key: string, code: string) {
  const g = genericByCode(code);
  if (!g) throw new Error(`générique ${code} absent`);
  foods[key] = await repos.foods.fromGeneric(g);
}

// ---------- Catalogue ----------
await cq('poulet', '36017', { name: 'Poulet, filet sans peau cru' });
await cq('riz', '9119');
await cq('brocoli', '20057');
await cq('avoine', '32140');
await cq('lait', '19041');
await cq('banane', '13005');
await cq('oeuf', '22000');
await cq('amande', '15000');
await cq('huile', '17270');
await cq('saumon', '26036');
await cq('patate', '4101');
await cq('pates', '9810');
await cq('thon', '26039');
await cq('avocat', '13004');
await cq('pain', '7110');
await cq('cacahuete', '15202');
await cq('myrtille', '13028');
await cq('tomate', '20584');
await cq('fromageblanc', '19646');
await cq('quinoa', '9340');
await cq('courgette', '20020');
await cq('pomme', '13039');
await cq('miel', '31008');
await cq('dinde', '36304');
await gen('skyr', 'skyr-nature');
await gen('whey', 'whey-nature');

const feculents = await repos.cooking.createGroup({ name: 'Féculents', food_ids: [foods.riz.id, foods.pates.id, foods.quinoa.id, foods.patate.id] });
const viandes = await repos.cooking.createGroup({ name: 'Viandes blanches', food_ids: [foods.poulet.id, foods.dinde.id] });
const poele = await repos.cooking.createMode({ name: 'Poêle', lines: [{ food_id: foods.huile.id, quantity: 1, unit: 'cas' }] });
await repos.cooking.createMode({ name: 'Four', lines: [{ food_id: foods.huile.id, quantity: 1, unit: 'cac' }] });
await repos.cooking.createMode({ name: 'Vapeur', lines: [] });

type L = { f: string; q: number; u?: 'g' | 'ml' | 'cac' | 'cas' | 'u'; group?: string; slot?: string };
const recipes: Record<string, { id: string; versionId: string }> = {};
async function recipe(name: string, category: Category, lines: L[], extra: { cooking?: string; extras?: L[] } = {}) {
  const r = await repos.recipes.save({
    name,
    category,
    lines: lines.map((l) => ({
      food_id: foods[l.f].id,
      quantity: l.q,
      unit: l.u ?? 'g',
      ...(l.group ? { group_id: l.group, slot_id: uuid(`slot:${name}:${l.f}`) } : {}),
    })),
    cookingModeId: extra.cooking ?? null,
    extras: (extra.extras ?? []).map((l) => ({ food_id: foods[l.f].id, quantity: l.q, unit: l.u ?? 'g' })),
  });
  recipes[name] = { id: r.recipe.id, versionId: r.version.id };
}

await recipe('Porridge banane & cacahuète', 'petit-dejeuner', [
  { f: 'avoine', q: 60 },
  { f: 'lait', q: 200, u: 'ml' },
  { f: 'banane', q: 1, u: 'u' },
  { f: 'cacahuete', q: 25 },
]);
await recipe('Omelette & pain complet', 'petit-dejeuner', [
  { f: 'oeuf', q: 3, u: 'u' },
  { f: 'pain', q: 60 },
  { f: 'tomate', q: 100 },
], { cooking: poele.id });
await recipe('Bowl poulet, riz & brocoli', 'plat', [
  { f: 'poulet', q: 150, group: viandes.id },
  { f: 'riz', q: 80, group: feculents.id },
  { f: 'brocoli', q: 150 },
], { cooking: poele.id });
await recipe('Saumon & patate douce', 'plat', [
  { f: 'saumon', q: 130 },
  { f: 'patate', q: 250 },
  { f: 'courgette', q: 150 },
]);
await recipe('Pâtes au thon & tomate', 'plat', [
  { f: 'pates', q: 90, group: feculents.id },
  { f: 'thon', q: 120 },
  { f: 'tomate', q: 150 },
], { extras: [{ f: 'huile', q: 1, u: 'cac' }] });
await recipe('Skyr, myrtilles & amandes', 'gouter', [
  { f: 'skyr', q: 1, u: 'u' },
  { f: 'myrtille', q: 80 },
  { f: 'amande', q: 20 },
], { extras: [{ f: 'miel', q: 1, u: 'cac' }] });
await recipe('Toast avocat & œuf', 'collation', [
  { f: 'pain', q: 50 },
  { f: 'avocat', q: 0.5, u: 'u' },
  { f: 'oeuf', q: 1, u: 'u' },
]);
await recipe('Shake whey & banane', 'collation', [
  { f: 'whey', q: 30 },
  { f: 'lait', q: 250, u: 'ml' },
  { f: 'banane', q: 1, u: 'u' },
]);

// ---------- Phase et journées ----------
const TARGET = 2200;
if (!opts.noPhase) {
  await repos.phases.create({ name: 'Prise de masse propre', kcal_target: TARGET, start_date: addDays(opts.today, -35), prot_target_g: 150, fat_target_g: 70 });
}

const R = (name: string, kcal: number, meal?: Meal): RecipeEntry => {
  const r = recipes[name];
  if (!r) throw new Error(`recette ${name} absente`);
  return { recipe_version_id: r.versionId, blocks: kcal / 100, ...(meal ? { meal } : {}) };
};
// Quatre journées types qui tombent juste sur la cible.
const PLANS: DayEntry[][] = [
  [R('Porridge banane & cacahuète', 600, 'petit-dejeuner'), R('Bowl poulet, riz & brocoli', 700, 'dejeuner'), R('Skyr, myrtilles & amandes', 300, 'gouter'), R('Saumon & patate douce', 600, 'diner')],
  [R('Omelette & pain complet', 500, 'petit-dejeuner'), R('Pâtes au thon & tomate', 700, 'dejeuner'), R('Shake whey & banane', 400, 'gouter'), R('Bowl poulet, riz & brocoli', 600, 'diner')],
  [R('Porridge banane & cacahuète', 500, 'petit-dejeuner'), R('Saumon & patate douce', 700, 'dejeuner'), R('Toast avocat & œuf', 400, 'gouter'), R('Pâtes au thon & tomate', 600, 'diner')],
  [R('Omelette & pain complet', 600, 'petit-dejeuner'), R('Bowl poulet, riz & brocoli', 800, 'dejeuner'), R('Skyr, myrtilles & amandes', 300, 'gouter'), R('Shake whey & banane', 500, 'diner')],
];
if (!opts.noPhase) {
  const streak = opts.streak ?? 0;
  for (let i = streak; i >= 1; i--) {
    const date = addDays(opts.today, -i);
    const d = await repos.days.create(date, TARGET, PLANS[i % PLANS.length]);
    await repos.days.update(d.id, { status: 'validated' });
  }
  if (opts.todayEntries?.length) {
    const entries: DayEntry[] = opts.todayEntries.map((e) => {
      if ('recipe' in e) return R(e.recipe, e.kcal, e.meal);
      const f = foods[e.food];
      return { food: { food_id: f.id, food_snapshot: { name: f.name, kcal_100g: f.kcal_100g, prot_100g: f.prot_100g, carb_100g: f.carb_100g, fat_100g: f.fat_100g, is_unit_item: f.is_unit_item }, quantity: e.grams, unit: 'g' }, ...(e.meal ? { meal: e.meal } : {}) };
    });
    await repos.days.create(opts.today, TARGET, entries);
  }
  for (let i = 1; i <= (opts.planned ?? 0); i++) await repos.days.create(addDays(opts.today, i), TARGET, PLANS[(i + 1) % PLANS.length]);
  await repos.templates.create('Jour d’entraînement', [
    { recipe_id: recipes['Porridge banane & cacahuète'].id, blocks: 6, meal: 'petit-dejeuner' },
    { recipe_id: recipes['Bowl poulet, riz & brocoli'].id, blocks: 8, meal: 'dejeuner' },
    { recipe_id: recipes['Shake whey & banane'].id, blocks: 4, meal: 'gouter' },
    { recipe_id: recipes['Saumon & patate douce'].id, blocks: 4, meal: 'diner' },
  ]);
}

if (opts.cycle) {
  const [first, ...rest] = opts.cycle.starts;
  await repos.cycle.enable({ cycle_length: opts.cycle.length, consent_version: PRIVACY_VERSION, first_start: first, today: opts.today });
  for (const s of rest) await repos.cycle.addPeriod(s, opts.today);
}

for (const name of opts.deleted ?? []) await repos.recipes.remove(recipes[name].id);

// ---------- Export ----------
const rows: { kind: string; id: string; data: unknown }[] = [];
for (const t of SYNCED_TABLES) for (const data of await db.table(t).toArray()) rows.push({ kind: t, id: (data as { id: string }).id, data });
process.stdout.write(JSON.stringify({ rows, ids: { recipes, foods: Object.fromEntries(Object.entries(foods).map(([k, f]) => [k, f.id])) } }));

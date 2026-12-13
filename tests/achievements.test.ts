import { describe, expect, it } from 'vitest';
import { ACHIEVEMENT_GROUPS, ACHIEVEMENTS, computeAchievements, unseen, type AchievementInput } from '../src/domain/achievements';
import { addDays, toLocalDate } from '../src/domain/dates';
import { computeProgress } from '../src/domain/progress';
import type { Day, DayEntry, Food, Phase, Recipe, RecipeVersion, Template } from '../src/domain/types';

const TODAY = '2026-12-05';
const TS = '2026-01-01T12:00:00.000Z';
let seq = 0;

/** Version d'une recette : une ligne par aliment, 100 g à 100 kcal/100 g (1 bloc = 100 g de la première). */
function version(id: string, recipe_id: string, foodIds: string[] = ['f1'], prot = 5): RecipeVersion {
  return {
    id,
    recipe_id,
    created_at: TS,
    lines: foodIds.map((food_id) => ({
      food_id,
      quantity: 100,
      unit: 'g' as const,
      food_snapshot: { name: food_id, kcal_100g: 100, prot_100g: prot, carb_100g: 0, fat_100g: 0, is_unit_item: false },
    })),
  };
}

function day(date: string, o: Partial<Day> & { blocks?: number; v?: string } = {}): Day {
  const { blocks = 20, v = 'v1', ...rest } = o;
  const entries: DayEntry[] = [{ recipe_version_id: v, blocks }];
  return { id: `d${++seq}`, date, status: 'validated', kcal_target_snapshot: 2000, entries, created_at: `${date}T12:00:00.000Z`, updated_at: TS, ...rest };
}
/** n journées réussies consécutives. */
const run = (from: string, n: number, o: Partial<Day> & { blocks?: number; v?: string } = {}) => Array.from({ length: n }, (_, i) => day(addDays(from, i), o));

const phase = (start: string, o: Partial<Phase> = {}): Phase => ({ id: `p${++seq}`, name: 'P', kcal_target: 2000, start_date: start, created_at: TS, updated_at: TS, ...o });
const food = (o: Partial<Food> = {}): Food => ({
  id: `f${++seq}`, name: 'A', source: 'generic', kcal_100g: 100, prot_100g: 1, carb_100g: 1, fat_100g: 1,
  missing_flags: [], is_unit_item: false, archived: false, created_at: TS, updated_at: TS, ...o,
});
const recipe = (created: string, o: Partial<Recipe> = {}): Recipe => ({ id: `r${++seq}`, name: 'R', category: 'plat', archived: false, created_at: created, updated_at: created, ...o });
const template = (o: Partial<Template> = {}): Template => ({ id: `t${++seq}`, name: 'T', entries: [], created_at: TS, updated_at: TS, ...o });

function states(o: Partial<AchievementInput> & { today?: string } = {}) {
  const today = o.today ?? TODAY;
  const days = o.days ?? [];
  const phases = o.phases ?? [];
  const input: AchievementInput = {
    today,
    progress: o.progress ?? computeProgress(days, phases, today),
    days,
    phases,
    versions: o.versions ?? new Map([['v1', version('v1', 'r1')]]),
    recipes: o.recipes ?? [],
    foods: o.foods ?? [],
    templates: o.templates ?? [],
  };
  const list = computeAchievements(input);
  return { list, get: (id: string) => list.find((a) => a.id === id)! };
}
const vmap = (...vs: RecipeVersion[]) => new Map(vs.map((v) => [v.id, v]));

describe('catalogue', () => {
  it('ids exactement ceux de la spec, uniques, groupes connus, emoji et textes', () => {
    expect(ACHIEVEMENTS.map((a) => a.id)).toEqual([
      'first-success', 'streak-3', 'streak-7', 'streak-14', 'streak-30', 'streak-60', 'streak-100', 'total-50', 'total-200', 'joker-saved', 'phase-held',
      'prot-1', 'prot-7', 'prot-30', 'recipes-5', 'recipes-15', 'recipes-30', 'classic-10', 'classic-50', 'variety-20', 'variety-30',
      'plan-ahead', 'plan-week', 'first-scan', 'first-custom', 'first-template',
    ]);
    const groups = new Set(ACHIEVEMENT_GROUPS.map((g) => g.id));
    for (const a of ACHIEVEMENTS) {
      expect(groups.has(a.group)).toBe(true);
      expect(a.title.length).toBeGreaterThan(0);
      expect(a.description.length).toBeGreaterThan(0);
      expect(a.emoji.length).toBeGreaterThan(0);
    }
  });

  it('rien d\'obtenu sans données : états dans l\'ordre, compteurs à 0', () => {
    const { list } = states();
    expect(list.map((a) => a.id)).toEqual(ACHIEVEMENTS.map((a) => a.id));
    expect(list.every((a) => a.earned_on === undefined)).toBe(true);
    for (const a of list) {
      if (a.goal !== undefined) expect(a.progress).toEqual({ value: 0, goal: a.goal });
      else expect(a.progress).toBeUndefined();
    }
  });
});

describe('régularité', () => {
  it('first-success : date de la première journée réussie', () => {
    const { get } = states({ days: [day('2026-11-01', { blocks: 30 }), day('2026-11-02')] });
    expect(get('first-success').earned_on).toBe('2026-11-02');
  });

  it('streak-N : obtenu à la date du N-ième jour de série, locked juste sous le seuil avec progression', () => {
    for (const n of [3, 7, 14, 30, 60, 100]) {
      const from = '2026-08-01';
      const ok = states({ days: run(from, n) }).get(`streak-${n}`);
      expect(ok.earned_on).toBe(addDays(from, n - 1));
      expect(ok.progress).toBeUndefined();
      const below = states({ days: run(from, n - 1), today: addDays(from, n - 2) }).get(`streak-${n}`);
      expect(below.earned_on).toBeUndefined();
      expect(below.progress).toEqual({ value: n - 1, goal: n });
    }
  });

  it('streak : la meilleure série passée compte, la progression reste à la meilleure série', () => {
    const days = [...run('2026-11-01', 3), day('2026-11-04', { blocks: 30 }), ...run('2026-11-05', 1)];
    const s = states({ days, today: '2026-11-05' });
    expect(s.get('streak-3').earned_on).toBe('2026-11-03');
    expect(s.get('streak-7').progress).toEqual({ value: 3, goal: 7 });
  });

  it('une série avec un joker (compté) atteint le seuil à la bonne date', () => {
    // 7 réussies, 1 jour manqué couvert, puis 7 : série de 14 (joker compris) au 2026-11-14
    const days = [...run('2026-11-01', 7), ...run('2026-11-09', 7)];
    expect(states({ days, today: '2026-11-15' }).get('streak-14').earned_on).toBe('2026-11-14');
  });

  it('total-50 et total-200 : N-ième journée réussie, séries cassées comprises', () => {
    const days = [...run('2026-01-01', 30), ...run('2026-02-05', 30)]; // un trou de 5 jours
    const s = states({ days, today: '2026-03-06' });
    expect(s.get('total-50').earned_on).toBe(days[49]!.date);
    expect(s.get('total-200').progress).toEqual({ value: 60, goal: 200 });
    const just = states({ days: run('2026-01-01', 49), today: '2026-02-18' }).get('total-50');
    expect(just.earned_on).toBeUndefined();
    expect(just.progress).toEqual({ value: 49, goal: 50 });
    const big = states({ days: run('2026-01-01', 200), today: '2026-07-19' });
    expect(big.get('total-200').earned_on).toBe('2026-07-19');
  });

  it('joker-saved : date du premier joker consommé ; absent sans joker', () => {
    const days = [...run('2026-11-01', 7), ...run('2026-11-09', 1)];
    expect(states({ days, today: '2026-11-09' }).get('joker-saved').earned_on).toBe('2026-11-08');
    expect(states({ days: run('2026-11-01', 7), today: '2026-11-07' }).get('joker-saved').earned_on).toBeUndefined();
  });

  describe('phase-held', () => {
    const p1 = phase('2026-10-01');
    const p2 = (start: string) => phase(start);

    it('phase terminée de 14 jours, 100 % : date = veille du début de la suivante', () => {
      const s = states({ days: run('2026-10-01', 14), phases: [p1, p2('2026-10-15')], today: '2026-10-20' });
      expect(s.get('phase-held').earned_on).toBe('2026-10-14');
    });
    it('13 jours : non', () => {
      const s = states({ days: run('2026-10-01', 13), phases: [p1, p2('2026-10-14')], today: '2026-10-20' });
      expect(s.get('phase-held').earned_on).toBeUndefined();
    });
    it('seuil de 80 % : 14 jours dont 12 réussis = 85,7 % oui ; 11 = 78,6 % non', () => {
      // 2 manquées isolées en début de phase : le joker n'existe pas encore
      const make = (missed: string[]) => run('2026-10-01', 14).filter((d) => !missed.includes(d.date));
      const phases = [p1, p2('2026-10-15')];
      expect(states({ days: make(['2026-10-02', '2026-10-04']), phases, today: '2026-10-20' }).get('phase-held').earned_on).toBe('2026-10-14');
      expect(states({ days: make(['2026-10-02', '2026-10-04', '2026-10-06']), phases, today: '2026-10-20' }).get('phase-held').earned_on).toBeUndefined();
    });
    it('exactement 80 % (20 jours dont 16) : oui', () => {
      const days = run('2026-10-01', 20).filter((d) => !['2026-10-03', '2026-10-06', '2026-10-09', '2026-10-12'].includes(d.date));
      expect(states({ days, phases: [p1, p2('2026-10-21')], today: '2026-10-25' }).get('phase-held').earned_on).toBe('2026-10-20');
    });
    it('les jours joker comptent', () => {
      // 7 réussies puis 1 manqué couvert puis 6 réussies : 14 jours, 14 success/joker
      const days = [...run('2026-10-01', 7), ...run('2026-10-09', 6)];
      expect(states({ days, phases: [p1, p2('2026-10-15')], today: '2026-10-20' }).get('phase-held').earned_on).toBe('2026-10-14');
    });
    it('la phase en cours ne compte pas ; une suivante future non plus', () => {
      const days = run('2026-10-01', 20);
      expect(states({ days, phases: [p1], today: '2026-10-20' }).get('phase-held').earned_on).toBeUndefined();
      expect(states({ days, phases: [p1, p2('2026-10-25')], today: '2026-10-20' }).get('phase-held').earned_on).toBeUndefined();
    });
    it('suivante commencée aujourd\'hui : terminée (veille = hier)', () => {
      const s = states({ days: run('2026-10-01', 14), phases: [p1, p2('2026-10-15')], today: '2026-10-15' });
      expect(s.get('phase-held').earned_on).toBe('2026-10-14');
    });
    it('phases supprimées ignorées ; jours avant le début du suivi comptent comme non réussis', () => {
      const deleted = { ...p2('2026-10-10'), deleted_at: 'x' };
      expect(states({ days: run('2026-10-01', 14), phases: [p1, deleted], today: '2026-10-20' }).get('phase-held').earned_on).toBeUndefined();
      // suivi commencé au 10-05 : 10 jours sur 14 réussis = 71 %
      expect(states({ days: run('2026-10-05', 10), phases: [p1, p2('2026-10-15')], today: '2026-10-20' }).get('phase-held').earned_on).toBeUndefined();
    });
  });
});

describe('protéines', () => {
  // Une ligne à 5 g de protéines / 100 g : N blocs = 5N g. 20 blocs = 100 g.
  const ph = (target: number) => [phase('2026-01-01', { prot_target_g: target })];

  it('prot-1 : première journée à la cible, arrondie au gramme ; sous la cible : non', () => {
    const v = version('v1', 'r1', ['f1'], 5.05); // 20 blocs = 101 g
    const s = states({ days: [day('2026-11-01', { blocks: 19 }), day('2026-11-02')], phases: ph(101), versions: vmap(v), today: '2026-11-02' });
    // 19 blocs = 95,95 g -> 96 < 101 ; 20 blocs = 101 g
    expect(s.get('prot-1').earned_on).toBe('2026-11-02');
    const none = states({ days: [day('2026-11-01', { blocks: 19 })], phases: ph(101), versions: vmap(v), today: '2026-11-01' });
    expect(none.get('prot-1').earned_on).toBeUndefined();
  });

  it('arrondi : 99,5 g atteint une cible de 100, 99,4 g non', () => {
    const at = (prot: number) => states({ days: [day('2026-11-01')], phases: ph(100), versions: vmap(version('v1', 'r1', ['f1'], prot)), today: '2026-11-01' }).get('prot-1').earned_on;
    expect(at(4.975)).toBe('2026-11-01'); // 99,5 g
    expect(at(4.97)).toBeUndefined(); // 99,4 g
  });

  it('journée sans phase à cible de protéines : ignorée', () => {
    const noTarget = [phase('2026-01-01')];
    expect(states({ days: [day('2026-11-01')], phases: noTarget, today: '2026-11-01' }).get('prot-1').earned_on).toBeUndefined();
    expect(states({ days: [day('2026-11-01')], phases: [], today: '2026-11-01' }).get('prot-1').earned_on).toBeUndefined();
    // phase active à la date, pas la phase actuelle
    const ps = [phase('2026-01-01', { prot_target_g: 50 }), phase('2026-11-02')];
    expect(states({ days: [day('2026-11-01')], phases: ps, today: '2026-11-03' }).get('prot-1').earned_on).toBe('2026-11-01');
    expect(states({ days: [day('2026-11-02')], phases: ps, today: '2026-11-03' }).get('prot-1').earned_on).toBeUndefined();
  });

  it('version manquante : journée ignorée ; brouillon et journée future ignorés', () => {
    const missing = day('2026-11-01', { entries: [{ recipe_version_id: 'v1', blocks: 20 }, { recipe_version_id: 'absente', blocks: 1 }] });
    const draft = day('2026-11-02', { status: 'draft' });
    const future = day('2026-12-10');
    expect(states({ days: [missing, draft, future], phases: ph(10), today: TODAY }).get('prot-1').earned_on).toBeUndefined();
  });

  it('prot-7 : 7 dates consécutives, date de la 7e ; un trou remet à zéro', () => {
    const days = [...run('2026-11-01', 3), ...run('2026-11-05', 7)];
    const s = states({ days, phases: ph(100), today: '2026-11-11' });
    expect(s.get('prot-7').earned_on).toBe('2026-11-11');
    const six = states({ days: [...run('2026-11-01', 3), ...run('2026-11-05', 6)], phases: ph(100), today: '2026-11-10' }).get('prot-7');
    expect(six.earned_on).toBeUndefined();
    expect(six.progress).toEqual({ value: 6, goal: 7 });
  });

  it('prot-7 : une journée en dessous de la cible casse la séquence', () => {
    const days = [...run('2026-11-01', 3), day('2026-11-04', { blocks: 10 }), ...run('2026-11-05', 4)];
    expect(states({ days, phases: ph(100), today: '2026-11-08' }).get('prot-7').progress).toEqual({ value: 4, goal: 7 });
  });

  it('prot-30 : 30 journées non nécessairement consécutives', () => {
    const days = [...run('2026-09-01', 15), ...run('2026-10-01', 15)];
    const s = states({ days, phases: ph(100), today: '2026-10-15' });
    expect(s.get('prot-30').earned_on).toBe('2026-10-15');
    const less = states({ days: days.slice(1), phases: ph(100), today: '2026-10-15' }).get('prot-30');
    expect(less.progress).toEqual({ value: 29, goal: 30 });
  });

  it('une journée validée hors marge calorique compte quand même', () => {
    const d = day('2026-11-01', { blocks: 40 }); // 200 g de protéines
    expect(states({ days: [d], phases: ph(100), today: '2026-11-01' }).get('prot-1').earned_on).toBe('2026-11-01');
  });
});

describe('cuisine', () => {
  const at = (i: number) => `2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, '0')}T12:00:00.000Z`;

  it('recipes-N : date locale de création de la N-ième ; supprimées comprises (v1.19)', () => {
    const rs = Array.from({ length: 5 }, (_, i) => recipe(at(i)));
    const s = states({ recipes: rs });
    expect(s.get('recipes-5').earned_on).toBe(toLocalDate(new Date(at(4))));
    expect(s.get('recipes-15').progress).toEqual({ value: 5, goal: 15 });
    const four = states({ recipes: rs.slice(0, 4) }).get('recipes-5');
    expect(four.earned_on).toBeUndefined();
    expect(four.progress).toEqual({ value: 4, goal: 5 });
    const arch = states({ recipes: [...rs.slice(0, 4), recipe(at(9), { archived: true })] });
    expect(arch.get('recipes-5').earned_on).toBe(toLocalDate(new Date(at(9))));
    const del = states({ recipes: [...rs.slice(0, 4), recipe(at(9), { deleted_at: 'x' })] });
    expect(del.get('recipes-5').earned_on).toBe(toLocalDate(new Date(at(9))));
  });

  it('recipes : ordre chronologique indépendant de l\'ordre de la liste ; 15 et 30', () => {
    const rs = Array.from({ length: 30 }, (_, i) => recipe(at(i))).reverse();
    const s = states({ recipes: rs });
    expect(s.get('recipes-15').earned_on).toBe(toLocalDate(new Date(at(14))));
    expect(s.get('recipes-30').earned_on).toBe(toLocalDate(new Date(at(29))));
  });

  it('classic-10 : une même recette dans 10 journées validées, date de la 10e', () => {
    const days = run('2026-11-01', 10);
    const s = states({ days, today: '2026-11-10' });
    expect(s.get('classic-10').earned_on).toBe('2026-11-10');
    const below = states({ days: days.slice(0, 9), today: '2026-11-09' }).get('classic-10');
    expect(below.earned_on).toBeUndefined();
    expect(below.progress).toEqual({ value: 9, goal: 10 });
  });

  it('classic : les recettes ne se cumulent pas ; une version d\'une autre recette ne compte pas ; doublons de date une seule fois', () => {
    const v2 = version('v2', 'r2');
    const mixed = [...run('2026-11-01', 5, { v: 'v1' }), ...run('2026-11-06', 5, { v: 'v2' })];
    expect(states({ days: mixed, versions: vmap(version('v1', 'r1'), v2), today: '2026-11-10' }).get('classic-10').progress).toEqual({ value: 5, goal: 10 });
    // deux versions de la même recette dans des journées différentes se cumulent
    const v1b = version('v1b', 'r1');
    const days = [...run('2026-11-01', 5, { v: 'v1' }), ...run('2026-11-06', 5, { v: 'v1b' })];
    expect(states({ days, versions: vmap(version('v1', 'r1'), v1b), today: '2026-11-10' }).get('classic-10').earned_on).toBe('2026-11-10');
    // une recette deux fois le même jour : une journée
    const twice = day('2026-11-01', { entries: [{ recipe_version_id: 'v1', blocks: 10 }, { recipe_version_id: 'v1', blocks: 10 }] });
    expect(states({ days: [twice], today: '2026-11-01' }).get('classic-10').progress).toEqual({ value: 1, goal: 10 });
  });

  it('classic-50 : la date est celle de la 50e journée de la recette qui y arrive en premier', () => {
    const days = [...run('2026-01-01', 50, { v: 'v2' }), ...run('2025-01-01', 50, { v: 'v1' })].filter((d) => d.date <= TODAY);
    const s = states({ days, versions: vmap(version('v1', 'r1'), version('v2', 'r2')), today: TODAY });
    expect(s.get('classic-50').earned_on).toBe('2025-02-19');
  });

  it('classic : brouillons, futur et versions inconnues ignorés', () => {
    const days = [...run('2026-11-01', 9), day('2026-11-10', { status: 'draft' }), day('2026-12-20')];
    expect(states({ days, today: TODAY }).get('classic-10').progress).toEqual({ value: 9, goal: 10 });
    const unknown = run('2026-11-01', 10, { v: 'inconnue' });
    expect(states({ days: unknown, today: '2026-11-10' }).get('classic-10').progress).toEqual({ value: 0, goal: 10 });
  });

  describe('variety', () => {
    const foodIds = (n: number, p = 'a') => Array.from({ length: n }, (_, i) => `${p}${i}`);

    it('variety-20 : date du jour qui fait atteindre 20 aliments distincts dans la semaine', () => {
      // lundi 2026-11-02 : 10 aliments, mardi : 10 autres -> atteint mardi
      const va = version('va', 'ra', foodIds(10, 'a'));
      const vb = version('vb', 'rb', foodIds(10, 'b'));
      const days = [day('2026-11-02', { v: 'va' }), day('2026-11-03', { v: 'vb' })];
      const s = states({ days, versions: vmap(va, vb), today: '2026-11-05' });
      expect(s.get('variety-20').earned_on).toBe('2026-11-03');
      expect(s.get('variety-30').progress).toEqual({ value: 20, goal: 30 });
    });

    it('19 aliments : non, progression 19 ; les doublons d\'aliments ne comptent qu\'une fois', () => {
      const va = version('va', 'ra', foodIds(10, 'a'));
      const vb = version('vb', 'rb', [...foodIds(9, 'b'), 'a0']);
      const s = states({ days: [day('2026-11-02', { v: 'va' }), day('2026-11-03', { v: 'vb' })], versions: vmap(va, vb), today: '2026-11-05' });
      expect(s.get('variety-20').earned_on).toBeUndefined();
      expect(s.get('variety-20').progress).toEqual({ value: 19, goal: 20 });
    });

    it('semaines lundi à dimanche : dimanche et lundi suivant ne se cumulent pas', () => {
      const va = version('va', 'ra', foodIds(10, 'a'));
      const vb = version('vb', 'rb', foodIds(10, 'b'));
      // 2026-11-08 est un dimanche, 2026-11-09 un lundi
      const split = states({ days: [day('2026-11-08', { v: 'va' }), day('2026-11-09', { v: 'vb' })], versions: vmap(va, vb), today: '2026-11-12' });
      expect(split.get('variety-20').earned_on).toBeUndefined();
      const same = states({ days: [day('2026-11-02', { v: 'va' }), day('2026-11-08', { v: 'vb' })], versions: vmap(va, vb), today: '2026-11-12' });
      expect(same.get('variety-20').earned_on).toBe('2026-11-08');
    });

    it('variety-30 ; brouillons ignorés', () => {
      const va = version('va', 'ra', foodIds(15, 'a'));
      const vb = version('vb', 'rb', foodIds(15, 'b'));
      const s = states({ days: [day('2026-11-02', { v: 'va' }), day('2026-11-04', { v: 'vb' })], versions: vmap(va, vb), today: '2026-11-05' });
      expect(s.get('variety-20').earned_on).toBe('2026-11-04');
      expect(s.get('variety-30').earned_on).toBe('2026-11-04');
      const draft = states({ days: [day('2026-11-02', { v: 'va' }), day('2026-11-04', { v: 'vb', status: 'draft' })], versions: vmap(va, vb), today: '2026-11-05' });
      expect(draft.get('variety-20').progress).toEqual({ value: 15, goal: 20 });
    });
  });
});

describe('prévision', () => {
  const prepared = (date: string, daysBefore = 1) => day(date, { created_at: `${addDays(date, -daysBefore)}T12:00:00.000Z` });

  it('plan-ahead : créée la veille ou avant sa date ; créée le jour même : non', () => {
    const s = states({ days: [day('2026-11-01'), prepared('2026-11-02')], today: '2026-11-02' });
    expect(s.get('plan-ahead').earned_on).toBe('2026-11-02');
    expect(states({ days: [day('2026-11-01')], today: '2026-11-01' }).get('plan-ahead').earned_on).toBeUndefined();
    // créée après sa date (validation tardive)
    expect(states({ days: [day('2026-11-01', { created_at: '2026-11-03T12:00:00.000Z' })], today: '2026-11-03' }).get('plan-ahead').earned_on).toBeUndefined();
  });

  it('plan-ahead : la plus ancienne date, quel que soit l\'ordre ; brouillon ignoré', () => {
    const s = states({ days: [prepared('2026-11-05'), prepared('2026-11-03'), prepared('2026-11-04', 2)], today: '2026-11-05' });
    expect(s.get('plan-ahead').earned_on).toBe('2026-11-03');
    expect(states({ days: [{ ...prepared('2026-11-03'), status: 'draft' }], today: '2026-11-05' }).get('plan-ahead').earned_on).toBeUndefined();
  });

  it('plan-week : 7 dates consécutives anticipées, date de la 7e ; 6 : non, progression 6', () => {
    const seven = Array.from({ length: 7 }, (_, i) => prepared(addDays('2026-11-01', i)));
    expect(states({ days: seven, today: '2026-11-07' }).get('plan-week').earned_on).toBe('2026-11-07');
    const six = states({ days: seven.slice(0, 6), today: '2026-11-06' }).get('plan-week');
    expect(six.earned_on).toBeUndefined();
    expect(six.progress).toEqual({ value: 6, goal: 7 });
  });

  it('plan-week : une journée non anticipée au milieu casse la séquence', () => {
    const days = Array.from({ length: 7 }, (_, i) => (i === 3 ? day(addDays('2026-11-01', i)) : prepared(addDays('2026-11-01', i))));
    const s = states({ days, today: '2026-11-07' }).get('plan-week');
    expect(s.earned_on).toBeUndefined();
    expect(s.progress).toEqual({ value: 3, goal: 7 });
  });

  it('journée future déjà validée : ne compte pas avant sa date', () => {
    expect(states({ days: [prepared('2026-12-10')], today: TODAY }).get('plan-ahead').earned_on).toBeUndefined();
  });
});

describe('catalogue d\'aliments et modèles', () => {
  it('first-scan : source off ou code-barres ; date locale du plus ancien', () => {
    const off = food({ source: 'off', created_at: '2026-03-10T12:00:00.000Z' });
    const custom = food({ source: 'custom', barcode: '3017620422003', created_at: '2026-02-10T12:00:00.000Z' });
    const s = states({ foods: [off, custom, food()] });
    expect(s.get('first-scan').earned_on).toBe('2026-02-10');
    expect(states({ foods: [off] }).get('first-scan').earned_on).toBe('2026-03-10');
    expect(states({ foods: [food(), food({ source: 'custom' })] }).get('first-scan').earned_on).toBeUndefined();
  });

  it('first-custom : source custom, le plus ancien ; ignore les supprimés', () => {
    const a = food({ source: 'custom', created_at: '2026-05-01T12:00:00.000Z' });
    const b = food({ source: 'custom', created_at: '2026-04-01T12:00:00.000Z' });
    const gone = food({ source: 'custom', created_at: '2026-01-01T12:00:00.000Z', deleted_at: 'x' });
    expect(states({ foods: [a, b, gone] }).get('first-custom').earned_on).toBe('2026-04-01');
    expect(states({ foods: [gone, food({ source: 'off' })] }).get('first-custom').earned_on).toBeUndefined();
  });

  it('first-template : date du plus ancien modèle non supprimé', () => {
    const s = states({ templates: [template({ created_at: '2026-06-02T12:00:00.000Z' }), template({ created_at: '2026-06-01T12:00:00.000Z' }), template({ created_at: '2026-01-01T12:00:00.000Z', deleted_at: 'x' })] });
    expect(s.get('first-template').earned_on).toBe('2026-06-01');
    expect(states().get('first-template').earned_on).toBeUndefined();
  });
});

describe('unseen', () => {
  it('seuls les succès obtenus non vus', () => {
    const { list } = states({ days: run('2026-11-01', 3), today: '2026-11-03' });
    expect(unseen(list, []).map((a) => a.id)).toEqual(['first-success', 'streak-3']);
    expect(unseen(list, ['first-success']).map((a) => a.id)).toEqual(['streak-3']);
  });
});

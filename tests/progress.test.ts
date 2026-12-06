import { describe, expect, it } from 'vitest';
import { addDays } from '../src/domain/dates';
import { canValidate, computeProgress, DEFAULT_TOLERANCE_KCAL, JOKER_EVERY, latestByDate, MAX_JOKERS, toleranceAt } from '../src/domain/progress';
import type { Day, Phase } from '../src/domain/types';

const TODAY = '2026-12-05';
let seq = 0;

function day(date: string, blocks: number, o: Partial<Day> = {}): Day {
  return {
    id: `d${++seq}`,
    date,
    status: 'validated',
    kcal_target_snapshot: 2000,
    entries: [{ recipe_version_id: 'v1', blocks }],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...o,
  };
}
const ok = (date: string, o: Partial<Day> = {}) => day(date, 20, o);
const ko = (date: string, o: Partial<Day> = {}) => day(date, 30, o);

function phase(start: string, o: Partial<Phase> = {}): Phase {
  return { id: `p${++seq}`, name: 'P', kcal_target: 2000, start_date: start, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...o };
}

/** Journées réussies sur n dates consécutives à partir de `from`. */
function run(from: string, n: number, make = ok): Day[] {
  return Array.from({ length: n }, (_, i) => make(addDays(from, i)));
}
const outcomes = (days: Day[], today: string, phases: Phase[] = []) => computeProgress(days, phases, today).days.map((r) => r.outcome);

describe('toleranceAt', () => {
  it('défaut sans phase ou avant la première phase', () => {
    expect(toleranceAt([], TODAY)).toBe(DEFAULT_TOLERANCE_KCAL);
    expect(toleranceAt([phase('2026-12-01', { tolerance_kcal: 50 })], '2026-11-30')).toBe(DEFAULT_TOLERANCE_KCAL);
  });
  it('phase sans marge : défaut ; avec marge : la sienne (0 compris)', () => {
    expect(toleranceAt([phase('2026-01-01')], TODAY)).toBe(100);
    expect(toleranceAt([phase('2026-01-01', { tolerance_kcal: 0 })], TODAY)).toBe(0);
    expect(toleranceAt([phase('2026-01-01', { tolerance_kcal: 250 })], TODAY)).toBe(250);
  });
  it('phase active à la date, supprimée ignorée', () => {
    const ps = [phase('2026-01-01', { tolerance_kcal: 50 }), phase('2026-11-01', { tolerance_kcal: 200 }), phase('2026-12-01', { tolerance_kcal: 300, deleted_at: 'x' })];
    expect(toleranceAt(ps, '2026-10-31')).toBe(50);
    expect(toleranceAt(ps, '2026-11-01')).toBe(200);
    expect(toleranceAt(ps, TODAY)).toBe(200);
  });
});

describe('latestByDate', () => {
  it('garde la journée la plus récemment modifiée, ignore les supprimées', () => {
    const a = ok('2026-12-01', { updated_at: '2026-02-01T00:00:00.000Z' });
    const b = ko('2026-12-01', { updated_at: '2026-03-01T00:00:00.000Z' });
    const c = ok('2026-12-02', { deleted_at: '2026-03-01T00:00:00.000Z' });
    const m = latestByDate([a, b, c]);
    expect(m.size).toBe(1);
    expect(m.get('2026-12-01')).toBe(b);
  });
  it('une journée supprimée plus récente ne masque pas la vivante', () => {
    const a = ok('2026-12-01');
    const b = ko('2026-12-01', { updated_at: '2027-01-01T00:00:00.000Z', deleted_at: '2027-01-01T00:00:00.000Z' });
    expect(latestByDate([a, b]).get('2026-12-01')).toBe(a);
  });
});

describe('canValidate', () => {
  it('jour même ou passé seulement', () => {
    expect(canValidate(TODAY, TODAY)).toBe(true);
    expect(canValidate('2026-12-04', TODAY)).toBe(true);
    expect(canValidate('2026-12-06', TODAY)).toBe(false);
  });
});

describe('computeProgress : issues', () => {
  it('sans journée validée : vide', () => {
    const p = computeProgress([day('2026-12-01', 20, { status: 'draft' })], [], TODAY);
    expect(p).toEqual({ today: TODAY, days: [], current: 0, best: 0, jokers: 0, toNextJoker: JOKER_EVERY });
    expect(p.start).toBeUndefined();
  });

  it('bornes de tolérance (défaut 100 kcal) : 19 et 21 blocs réussis, 22 et 18 manqués', () => {
    for (const [blocks, expected] of [[19, 'success'], [21, 'success'], [20, 'success'], [22, 'missed'], [18, 'missed']] as const) {
      expect(outcomes([day('2026-12-04', blocks), ok('2026-12-05')], TODAY)[0]).toBe(expected);
    }
  });

  it('blocs décimaux : 20,5 blocs avec marge 50 réussi, 20,5 avec marge 0 manqué', () => {
    expect(outcomes([day('2026-12-04', 20.5)], '2026-12-04', [phase('2026-01-01', { tolerance_kcal: 50 })])).toEqual(['success']);
    expect(outcomes([day('2026-12-04', 20.5)], '2026-12-04', [phase('2026-01-01', { tolerance_kcal: 0 })])).toEqual(['missed']);
    expect(outcomes([day('2026-12-04', 0.1 * 3 * 70)], '2026-12-04', [phase('2026-01-01', { tolerance_kcal: 100 })])).toEqual(['success']);
  });

  it('tolérance de la phase à la date de chaque journée', () => {
    const ps = [phase('2026-01-01', { tolerance_kcal: 0 }), phase('2026-12-03', { tolerance_kcal: 200 })];
    const days = [day('2026-12-02', 21), day('2026-12-03', 21), day('2026-12-04', 22), day('2026-12-05', 23)];
    const p = computeProgress(days, ps, TODAY);
    expect(p.days.map((r) => r.outcome)).toEqual(['missed', 'success', 'success', 'missed']);
    expect(p.days.map((r) => r.tolerance_kcal)).toEqual([0, 200, 200, 200]);
  });

  it('total, cible et journée exposés ; cible figée dans la journée', () => {
    const d = day('2026-12-04', 22, { kcal_target_snapshot: 2300 });
    const r = computeProgress([d], [], '2026-12-04').days[0]!;
    expect(r).toMatchObject({ date: '2026-12-04', outcome: 'success', total_kcal: 2200, target_kcal: 2300, tolerance_kcal: 100, streak: 1 });
    expect(r.day).toBe(d);
  });

  it('début = première journée validée ; brouillons antérieurs ignorés ; dates sans journée = manquées', () => {
    const days = [day('2026-12-01', 20, { status: 'draft' }), ok('2026-12-02'), ok('2026-12-04')];
    const p = computeProgress(days, [], '2026-12-04');
    expect(p.start).toBe('2026-12-02');
    expect(p.days.map((r) => [r.date, r.outcome])).toEqual([['2026-12-02', 'success'], ['2026-12-03', 'missed'], ['2026-12-04', 'success']]);
    expect(p.days[1]!.day).toBeUndefined();
    expect(p.days[1]!.total_kcal).toBeUndefined();
  });

  it('brouillon passé = manqué', () => {
    expect(outcomes([ok('2026-12-02'), day('2026-12-03', 20, { status: 'draft' }), ok('2026-12-04')], '2026-12-04')).toEqual(['success', 'missed', 'success']);
  });

  it('doublons de date : la plus récemment modifiée l\'emporte', () => {
    const old = ok('2026-12-04', { updated_at: '2026-01-01T00:00:00.000Z' });
    const recent = ko('2026-12-04', { updated_at: '2026-02-01T00:00:00.000Z' });
    expect(outcomes([old, recent], '2026-12-04')).toEqual(['missed']);
    expect(outcomes([recent, old], '2026-12-04')).toEqual(['missed']);
    const recentOk = ok('2026-12-04', { updated_at: '2026-03-01T00:00:00.000Z' });
    expect(outcomes([old, recent, recentOk], '2026-12-04')).toEqual(['success']);
  });

  it('aujourd\'hui non validé : en attente, sans casser ni prolonger la série', () => {
    for (const today of [day(TODAY, 20, { status: 'draft' }), undefined]) {
      const days = [...run('2026-12-02', 2), ...(today ? [today] : [])];
      const p = computeProgress(days, [], TODAY);
      expect(p.days.map((r) => r.outcome)).toEqual(['success', 'success', 'missed', 'pending']);
    }
    const p = computeProgress([...run('2026-12-03', 2)], [], TODAY);
    expect(p.days.at(-1)).toMatchObject({ date: TODAY, outcome: 'pending', streak: 2 });
    expect(p.current).toBe(2);
  });

  it('aujourd\'hui seul validé hors marge : manqué', () => {
    expect(outcomes([ko(TODAY)], TODAY)).toEqual(['missed']);
    expect(outcomes([ok(TODAY)], TODAY)).toEqual(['success']);
  });

  it('journées futures ignorées, même validées', () => {
    const p = computeProgress([ok('2026-12-04'), ok('2026-12-06'), ok('2026-12-07')], [], TODAY);
    expect(p.days.at(-1)!.date).toBe(TODAY);
    expect(p.days.map((r) => r.outcome)).toEqual(['success', 'pending']);
    expect(computeProgress([ok('2026-12-06')], [], TODAY).start).toBeUndefined();
  });

  it('journées supprimées ignorées (début compris)', () => {
    const p = computeProgress([ok('2026-12-01', { deleted_at: 'x' }), ok('2026-12-03')], [], '2026-12-03');
    expect(p.start).toBe('2026-12-03');
    expect(p.days).toHaveLength(1);
    expect(outcomes([ok('2026-12-02'), ok('2026-12-03', { deleted_at: 'x' }), ok('2026-12-04')], '2026-12-04')).toEqual(['success', 'missed', 'success']);
  });
});

describe('computeProgress : série et jokers', () => {
  it('série croissante, meilleure série', () => {
    const p = computeProgress(run('2026-12-01', 4), [], '2026-12-04');
    expect(p.current).toBe(4);
    expect(p.best).toBe(4);
    expect(p.days.map((r) => r.streak)).toEqual([1, 2, 3, 4]);
  });

  it('cassure : retour à 0, meilleure série conservée', () => {
    const days = [...run('2026-11-01', 5), ...run('2026-11-07', 2)];
    const p = computeProgress(days, [], '2026-11-08');
    expect(p.days[5]).toMatchObject({ outcome: 'missed', streak: 0 });
    expect(p.current).toBe(2);
    expect(p.best).toBe(5);
  });

  it('série cassée en dernier : current 0, best conservé', () => {
    const p = computeProgress([...run('2026-11-01', 3), ko('2026-11-04')], [], '2026-11-04');
    expect(p.current).toBe(0);
    expect(p.best).toBe(3);
  });

  it('pas de joker avant 7 journées réussies ; toNextJoker décroît', () => {
    const p = computeProgress(run('2026-11-01', 6), [], '2026-11-06');
    expect(p.jokers).toBe(0);
    expect(p.toNextJoker).toBe(1);
    expect(computeProgress(run('2026-11-01', 1), [], '2026-11-01').toNextJoker).toBe(6);
    expect(computeProgress([ko('2026-11-01')], [], '2026-11-01').toNextJoker).toBe(JOKER_EVERY);
  });

  it('1 joker à 7, 2 à 14, plafonné à 2 à 21 (gain perdu) ; compteur repart à 7', () => {
    const at = (n: number) => computeProgress(run('2026-10-01', n), [], addDays('2026-10-01', n - 1));
    expect(at(7)).toMatchObject({ jokers: 1, toNextJoker: 7 });
    expect(at(8)).toMatchObject({ jokers: 1, toNextJoker: 6 });
    expect(at(14)).toMatchObject({ jokers: 2, toNextJoker: 7 });
    expect(at(21)).toMatchObject({ jokers: MAX_JOKERS, toNextJoker: 7 });
    expect(at(28)).toMatchObject({ jokers: 2 });
  });

  it('gain perdu au plafond : après consommation, il faut 7 nouvelles réussites', () => {
    // 21 réussites (2 jokers, gain du 3e perdu), 1 manquée (joker, reste 1), 7 réussites (+1 = 2)
    const days = [...run('2026-10-01', 21), ...run('2026-10-23', 7)];
    const p = computeProgress(days, [], '2026-10-29');
    expect(p.days[21]!.outcome).toBe('joker');
    expect(p.jokers).toBe(2);
    expect(p.current).toBe(29);
  });

  it('joker consommé par la première journée manquée : compte dans la série mais pas vers le prochain joker', () => {
    const days = [...run('2026-11-01', 7), ...run('2026-11-09', 2)];
    const p = computeProgress(days, [], '2026-11-10');
    expect(p.days[7]).toMatchObject({ date: '2026-11-08', outcome: 'joker', streak: 8 });
    expect(p.jokers).toBe(0);
    expect(p.current).toBe(10);
    expect(p.best).toBe(10);
    expect(p.toNextJoker).toBe(5);
  });

  it('un joker couvre aussi une journée validée hors marge ou sans journée', () => {
    const p = computeProgress([...run('2026-11-01', 7), ko('2026-11-08'), ok('2026-11-09')], [], '2026-11-09');
    expect(p.days[7]!.outcome).toBe('joker');
    expect(p.current).toBe(9);
  });

  it('une journée joker incrémente streak, current et best, mais pas le compteur vers le prochain joker', () => {
    const p = computeProgress(run('2026-11-01', 7), [], '2026-11-08');
    expect(p.toNextJoker).toBe(JOKER_EVERY);
    const q = computeProgress([...run('2026-11-01', 7), ko('2026-11-08')], [], '2026-11-08');
    expect(q.days[7]).toMatchObject({ outcome: 'joker', streak: 8 });
    expect(q.current).toBe(8);
    expect(q.best).toBe(8);
    expect(q.jokers).toBe(0);
    expect(q.toNextJoker).toBe(JOKER_EVERY);
  });

  it('deux jokers puis troisième manquée : cassure, réserve et compteur remis à 0', () => {
    const days = run('2026-10-01', 14); // 2 jokers
    const p = computeProgress([...days, ok('2026-10-18')], [], '2026-10-18');
    // 10-15, 10-16, 10-17 manquées : joker, joker, cassure
    expect(p.days.slice(14, 17).map((r) => r.outcome)).toEqual(['joker', 'joker', 'missed']);
    expect(p.days[16]!.streak).toBe(0);
    expect(p.current).toBe(1);
    expect(p.best).toBe(16);
    expect(p.jokers).toBe(0);
    expect(p.toNextJoker).toBe(6);
  });

  it('cassure en cours de compteur : le compteur de 7 repart de zéro', () => {
    const days = [...run('2026-10-01', 6), ...run('2026-10-08', 7)];
    const p = computeProgress(days, [], '2026-10-14');
    // 10-07 manquée sans joker : série 0 ; 7 réussites ensuite : 1 joker
    expect(p.days[6]!.outcome).toBe('missed');
    expect(p.jokers).toBe(1);
    expect(p.toNextJoker).toBe(7);
    expect(p.best).toBe(7);
  });

  it('les jokers ne comptent pas pour le prochain joker', () => {
    const days = [...run('2026-10-01', 7), ...run('2026-10-09', 6)];
    const p = computeProgress(days, [], '2026-10-14');
    expect(p.days[7]!.outcome).toBe('joker');
    expect(p.jokers).toBe(0);
    expect(p.toNextJoker).toBe(1);
  });

  it('aujourd\'hui manqué consomme un joker ; en attente, non', () => {
    const base = run('2026-11-01', 7);
    expect(computeProgress([...base, ko('2026-11-08')], [], '2026-11-08').days.at(-1)!.outcome).toBe('joker');
    const p = computeProgress(base, [], '2026-11-08');
    expect(p.days.at(-1)!.outcome).toBe('pending');
    expect(p.jokers).toBe(1);
  });

  it('rouvrir une journée met à jour la série (recalcul pur)', () => {
    const days = run('2026-11-01', 3);
    const reopened = [days[0]!, { ...days[1]!, status: 'draft' as const }, days[2]!];
    expect(computeProgress(reopened, [], '2026-11-03').current).toBe(1);
  });

  it('ne modifie pas ses entrées', () => {
    const days = run('2026-11-01', 3);
    const copy = structuredClone(days);
    computeProgress(days, [], '2026-11-03');
    expect(days).toEqual(copy);
  });
});

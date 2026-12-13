import { describe, expect, it } from 'vitest';
import { CYCLE_PHASES } from '../src/domain/cycle';
import { PHASE_ADVICE } from '../src/domain/cycleAdvice';
import { adviceLabel, MAIN_SHARE, matchesAdvice, phaseItems, phasePicks, formsOf } from '../src/domain/cycleMatch';
import type { RecipeVersion } from '../src/domain/types';
import { line, recipe, version } from './helpers';

describe('correspondance aliment ↔ repère (SPEC v1.12 §2)', () => {
  it('début du nom, singulier, accents et œ ignorés', () => {
    expect(matchesAdvice('Épinard, cru', 'Épinards')).toBe(true);
    expect(matchesAdvice('Oeuf cru', 'Œufs')).toBe(true);
    expect(matchesAdvice('Pois chiche, appertisé, égoutté', 'Pois chiches')).toBe(true);
    expect(matchesAdvice("Huile d'olive vierge extra", "Huile d'olive")).toBe(true);
  });

  it('aliment cité dans le nom, pas en tête : pas de correspondance', () => {
    expect(matchesAdvice('Poisson blanc à la florentine (sauce aux épinards), préemballé', 'Épinards')).toBe(false);
    expect(matchesAdvice('Compote de pomme', 'Pomme')).toBe(false);
  });

  it('mot entier : « Poire » ne correspond pas à « Poireau »', () => {
    expect(matchesAdvice('Poireau, cru', 'Poire')).toBe(false);
    expect(matchesAdvice('Lingue bleue, crue', 'Lin')).toBe(false);
  });

  it('« de » après la forme : autre aliment', () => {
    expect(matchesAdvice('Pomme de terre, vapeur', 'Pomme')).toBe(false);
    expect(matchesAdvice('Noix de coco, râpée', 'Noix')).toBe(false);
    expect(matchesAdvice('Laitue de mer, séchée', 'Laitue')).toBe(false);
    expect(matchesAdvice("Kéfir d'eau et de fruits", 'Kéfir')).toBe(false);
    expect(matchesAdvice('Kéfir de lait', 'Kéfir')).toBe(true);
    expect(matchesAdvice('Pomme de terre, vapeur', 'Pommes de terre vapeur')).toBe(true);
    expect(matchesAdvice('Noix de cajou, grillée', 'Noix de cajou')).toBe(true);
  });

  it('formes : nom Ciqual inversé, catégorie, mot exigé', () => {
    expect(matchesAdvice('Courge, graine, séchée', 'Graines de courge')).toBe(true);
    expect(matchesAdvice('Graines de courge décortiquées', 'Graines de courge')).toBe(true);
    expect(matchesAdvice('Lentille verte, cuite', 'Légumineuses')).toBe(true);
    expect(matchesAdvice('Haricot vert, cru', 'Haricots')).toBe(false);
    expect(matchesAdvice('Cabillaud, cru', 'Poisson')).toBe(true);
    expect(matchesAdvice('Framboise, crue', 'Fruits rouges (myrtilles, fraises, framboises)')).toBe(true);
    expect(matchesAdvice('Yaourt au lait de brebis, nature', 'Yaourt nature')).toBe(true);
    expect(matchesAdvice('Yaourt aromatisé, sucré', 'Yaourt nature')).toBe(false);
  });

  it('« Pâtes » ne correspond pas à « Pâté » ni « Pâte à pizza »', () => {
    expect(matchesAdvice('Pâtes sèches, crues', 'Pâtes')).toBe(true);
    expect(matchesAdvice('Pâté de campagne', 'Pâtes')).toBe(false);
    expect(matchesAdvice('Pâte à pizza, crue', 'Pâtes')).toBe(false);
    expect(matchesAdvice('Pâtes sèches, au blé complet, crues', 'Pâtes complètes')).toBe(true);
    expect(matchesAdvice('Pâtes sèches, crues', 'Pâtes complètes')).toBe(false);
  });

  it('boissons et plats : jamais un ingrédient', () => {
    expect(formsOf('Eau')).toEqual([]);
    expect(matchesAdvice('Eau du robinet', 'Eau')).toBe(false);
    expect(matchesAdvice('Smoothie vert', 'Smoothie vert')).toBe(false);
  });

  it('libellé court : sans parenthèse', () => {
    expect(adviceLabel('Fruits rouges (myrtilles, fraises, framboises)')).toBe('Fruits rouges');
    expect(adviceLabel('Chocolat noir 70 %')).toBe('Chocolat noir 70 %');
  });

  it('chaque repère du document a une forme ou est explicitement écarté', () => {
    for (const p of CYCLE_PHASES) {
      for (const it of phaseItems(p)) expect(formsOf(it), it).toBeDefined();
    }
    // « À limiter » n'entre jamais dans les repères.
    expect(phaseItems('luteale')).not.toContain('Sucres rapides');
    expect(PHASE_ADVICE.luteale.limit).toContain('Sucres rapides');
  });
});

describe('recettes adaptées à la phase (SPEC v1.12 §2)', () => {
  function entry(id: string, name: string, v: RecipeVersion | undefined, p: { archived?: boolean; deleted_at?: string } = {}) {
    return { recipe: recipe({ id, name, ...p }), version: v };
  }
  const SALADE = version([
    line({ snapshot: { name: 'Épinard, cru' }, quantity: 100 }),
    line({ snapshot: { name: 'Oeuf cru' }, quantity: 100 }),
    line({ snapshot: { name: 'Pain blanc' }, quantity: 100 }),
  ]);
  const BOL = version([
    line({ snapshot: { name: 'Oeuf cru' }, quantity: 150 }),
    line({ snapshot: { name: 'Riz blanc, cuit' }, quantity: 150 }),
  ]);
  const PATES = version([
    line({ snapshot: { name: 'Pâtes sèches, crues' }, quantity: 300 }),
    line({ snapshot: { name: "Huile d'olive vierge extra" }, quantity: 10 }),
    line({ snapshot: { name: 'Curcuma, poudre' }, quantity: 2 }),
  ]);

  it('classement : nombre de repères, puis part de la masse, puis nom', () => {
    const picks = phasePicks({
      phase: 'ovulatoire',
      recipes: [entry('b', 'Bol', BOL), entry('s', 'Salade', SALADE), entry('p', 'Pâtes', PATES)],
    });
    expect(picks.map((p) => p.recipe_id)).toEqual(['s', 'b']);
    expect(picks[0]?.matches).toEqual(['Épinards', 'Œufs']);
    expect(picks[0]?.share).toBeCloseTo(2 / 3);
    expect(picks[1]?.share).toBeCloseTo(0.5);
  });

  it(`ingrédient sous ${MAIN_SHARE * 100} % de la masse : ignoré (huile, épices)`, () => {
    expect(phasePicks({ phase: 'ovulatoire', recipes: [entry('p', 'Pâtes', PATES)] })).toEqual([]);
  });

  it('repère propre à la phase', () => {
    expect(phasePicks({ phase: 'luteale', recipes: [entry('p', 'Pâtes', PATES)] }).map((p) => p.matches)).toEqual([['Pâtes']]);
  });

  it('recettes supprimées ou sans version : exclues ; plus d\'archivage (v1.19)', () => {
    const picks = phasePicks({
      phase: 'ovulatoire',
      recipes: [entry('s', 'Salade', SALADE, { deleted_at: '2026-12-01T00:00:00.000Z' }), entry('x', 'Vide', undefined)],
    });
    expect(picks).toEqual([]);
    expect(phasePicks({ phase: 'ovulatoire', recipes: [entry('s', 'Salade', SALADE, { archived: true })] })).toHaveLength(1);
  });
});

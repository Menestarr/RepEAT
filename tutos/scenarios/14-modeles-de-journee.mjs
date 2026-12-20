// 14 · Modèles de journée : enregistrer la journée type, puis l'appliquer à un autre jour.
import { btn, hero, sheet } from '../lib/ui.mjs';

export default {
  id: '14',
  slug: '14-modeles-de-journee',
  title: 'Les modèles de journée',
  goal: 'Tes journées types, prêtes en un toucher.',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Omelette & pain complet', kcal: 500, meal: 'petit-dejeuner' },
      { recipe: 'Saumon & patate douce', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Shake whey & banane', kcal: 350, meal: 'collation' },
      { recipe: 'Pâtes au thon & tomate', kcal: 650, meal: 'diner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Une journée, zéro effort', sub: 'Tes modèles se gèrent dans Réglages.' },
  async play(f) {
    await f.ring(hero, 2.0, { radius: 24 });
    await f.say('Cette journée te va bien ? <em>Garde-la</em> en modèle.', 1.4);
    await f.tap(btn("Plus d'actions"), { pause: 0.5 });
    await f.tap((a) => sheet(a).getByRole('button', { name: /Enregistrer comme modèle/ }), { pause: 0.3 });
    await f.tap('#tplname', { pause: 0.12 });
    await f.type('Jour de repos');
    await f.wait(0.3);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'OK' }), { pause: 0.8 });
    await f.say('Demain, pars de ce modèle.', 0.5);
    await f.reveal((a) => a.getByRole('link', { name: /jeudi 17 décembre/ }), { at: 0.3 });
    await f.tap((a) => a.getByRole('link', { name: /jeudi 17 décembre/ }), { pause: 0.6 });
    await f.tap((a) => a.getByRole('button', { name: /Modèle/ }).first(), { pause: 0.5 });
    await f.say('Choisis-le : <em>toute la journée</em> est prête.', 0.6);
    await f.tap((a) => sheet(a).getByRole('button').filter({ hasText: 'Jour de repos' }), { pause: 0.8 });
    await f.ring(hero, 2.4, { radius: 24 });
    await f.say('Tu peux encore <em>tout ajuster</em> : ça reste ta journée.', 2.6);
  },
};

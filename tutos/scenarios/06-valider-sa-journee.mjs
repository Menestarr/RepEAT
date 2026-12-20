// 06 · Valider sa journée : série, jokers et succès (écran Progrès).
import { btn, hero, nav } from '../lib/ui.mjs';

export default {
  id: '06',
  slug: '06-valider-sa-journee',
  title: 'Valider sa journée',
  goal: 'Chaque soir, un geste : ta série avance.',
  clock: '2026-12-16T21:40:00+01:00',
  seed: {
    streak: 29,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 300, meal: 'gouter' },
      { recipe: 'Saumon & patate douce', kcal: 600, meal: 'diner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Un jour de plus', sub: 'Valide chaque soir, même un jour imparfait.' },
  async play(f) {
    await f.ring(hero, 2.4, { radius: 24 });
    await f.say('Fin de journée : tout ce que tu as mangé est <em>au menu</em>.', 2.2);
    await f.say('Il ne reste qu’à <em>valider</em>.', 0.6);
    await f.tap(btn('✓ Valider'), { pause: 0.3 });
    await f.sfx('success');
    await f.say('Dans ta marge de kcal : la journée est <em>réussie</em>.', 2.8);
    await f.tap(nav('Progrès'), { pause: 0.6 });
    await f.ring((a) => a.locator('.card, section').filter({ hasText: 'jours de suite' }).first(), 2.6, { radius: 22 });
    await f.say('Ta <em>série</em> : les jours réussis d’affilée.', 2.4);
    await f.ring((a) => a.getByText('Réserve pleine').locator('..'), 4.2, { radius: 14, pad: 4 });
    await f.say('Chaque semaine réussie te donne un <em>joker</em> 🃏.', 1.8);
    await f.say('Un jour raté ? Le joker <em>protège ta série</em>.', 2.2);
    await f.reveal((a) => a.getByText('Un mois', { exact: true }), { at: 0.5 });
    await f.ring((a) => a.locator('li, button, .badge, div').filter({ has: a.getByText('Un mois', { exact: true }) }).last(), 2.6, { radius: 16, pad: 2 });
    await f.say('Et des <em>succès</em> à débloquer au fil des semaines.', 2.6);
  },
};

// 13 · Suggestions : « Pour compléter » propose des recettes adaptées au reste du jour, « Compléter avec le reste » l'ajuste.
import { btn, entry, hero, sheet } from '../lib/ui.mjs';

const PATES = 'Pâtes au thon & tomate';

export default {
  id: '13',
  slug: '13-suggestions',
  title: 'Les suggestions',
  goal: 'Il te reste des kcal ? RepEAT te dit quoi manger.',
  clock: '2026-12-16T19:10:00+01:00',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 600, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 250, meal: 'gouter' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Plus de calcul mental', sub: 'Laisse RepEAT boucler ta journée.' },
  async play(f) {
    await f.ring(hero, 2.4, { radius: 24 });
    await f.say('19 h : il te reste <em>750 kcal</em>. Qu’est-ce qu’on mange ?', 2.2);
    await f.tap(btn(/Ajouter au menu/), { pause: 0.5 });
    await f.ring((a) => sheet(a).locator('h3.cat', { hasText: /Pour compléter/i }).locator('xpath=following-sibling::*[1]'), 3.2, { pad: 4, radius: 14 });
    await f.say('<em>Pour compléter</em> : des recettes qui collent à ce qu’il te reste.', 2.0);
    await f.say('Protéines comprises : ici, les pâtes au thon.', 0.8);
    await f.tap((a) => sheet(a).getByRole('button', { name: new RegExp(`^Ajouter \\d+ kcal de ${PATES}`) }), { pause: 0.7 });
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer' }), { pause: 0.4 });
    await f.say('Il reste 200 kcal ? Pas besoin d’une autre recette.', 0.8);
    await f.tap(entry(PATES), { pause: 0.5 });
    await f.ring((a) => sheet(a).getByRole('button', { name: /Compléter avec le reste/ }), 1.6, { pad: 3, radius: 12 });
    await f.say('<em>Compléter avec le reste</em> ajuste la portion.', 1.0);
    await f.tap((a) => sheet(a).getByRole('button', { name: /Compléter avec le reste/ }), { pause: 0.8 });
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer' }), { pause: 0.4 });
    await f.reveal(hero, { at: 0.3 });
    await f.ring(hero, 2.4, { radius: 24 });
    await f.say('Ta journée tombe <em>pile</em> sur ta cible.', 2.4);
  },
};

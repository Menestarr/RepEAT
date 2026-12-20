// 04 · Ajouter un aliment seul : une pomme au goûter, sans passer par une recette.
import { btn, entry, sheet } from '../lib/ui.mjs';

export default {
  id: '04',
  slug: '04-ajouter-un-aliment',
  title: 'Ajouter un aliment seul',
  goal: 'Un fruit, un yaourt : pas besoin de recette.',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'C’est noté !', sub: 'Tout ce que tu manges compte, même sans recette.' },
  async play(f) {
    await f.say('Un petit creux à 16 h ? Ajoute <em>juste une pomme</em>.', 1.6);
    await f.tap(btn(/Ajouter au menu/));
    await f.say('Passe sur l’onglet <em>Aliments</em>.', 0.9);
    await f.tap((a) => sheet(a).locator('button', { hasText: /Aliments$/ }));
    await f.tap('#add-food-q', { pause: 0.15 });
    await f.type('pomme');
    await f.wait(0.4);
    await f.say('Ciqual, tes aliments, tes produits scannés : <em>tout est là</em>.', 1.2);
    await f.tap((a) => sheet(a).locator('button.item').filter({ hasText: 'Pomme, chair et peau, crue' }).first());
    await f.say('Indique la quantité : <em>à l’unité</em> ou en grammes.', 0.8);
    await f.type('1');
    await f.wait(0.4);
    await f.ring((a) => sheet(a).locator('p.preview'), 1.8, { pad: 4, radius: 10 });
    await f.wait(1.2);
    await f.say('Range-la au <em>goûter</em>.', 0.6);
    await f.tap((a) => sheet(a).locator('button', { hasText: 'Goûter' }));
    await f.tap((a) => sheet(a).locator('button.submit'), { pause: 0.8 });
    await f.reveal(entry('Pomme, chair et peau, crue'), { at: 0.45, margin: 200 });
    await f.ring(entry('Pomme, chair et peau, crue'), 2.6, { pad: 3, radius: 18 });
    await f.say('Elle compte dans ta journée, <em>comme une recette</em>.', 2.4);
  },
};

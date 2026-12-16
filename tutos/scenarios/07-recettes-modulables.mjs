// 07 · Recettes modulables : aliment interchangeable et mode de cuisson changés pour un jour, kcal conservées.
import { entry, sheet } from '../lib/ui.mjs';

const BOWL = 'Bowl poulet, riz & brocoli';
const chip = (name) => (a) => a.getByRole('button', { name: new RegExp(`^${name}`) });

export default {
  id: '07',
  slug: '07-recettes-modulables',
  title: 'Recettes modulables',
  goal: 'Change un ingrédient ou la cuisson, sans refaire la recette.',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: BOWL, kcal: 700, meal: 'dejeuner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Une recette, mille variantes', sub: 'Groupes et cuissons se règlent dans chaque recette.' },
  async play(f) {
    await f.reveal(entry(BOWL), { at: 0.35, margin: 260 });
    await f.ring((a) => a.locator('.chip-btn').first().locator('..').locator('..'), 2.4, { radius: 14, pad: 4 });
    await f.say('Sous la recette, ses <em>options du jour</em>.', 2.0);
    await f.say('Envie de quinoa plutôt que de riz ?', 0.5);
    await f.tap(chip('Riz thaï ou basmati, cru : changer'));
    await f.say('Le riz fait partie des <em>féculents</em> : choisis-en un autre.', 1.6);
    await f.tap((a) => sheet(a).getByRole('button').filter({ hasText: 'Quinoa' }).first(), { pause: 0.6 });
    await f.ring(chip('Quinoa, cru : changer'), 1.8, { radius: 14, pad: 2 });
    await f.say('Même kcal : seuls <em>les grammes</em> changent.', 1.2);
    await f.tap(entry(BOWL), { pause: 0.5 });
    await f.reveal((a) => sheet(a).locator('table').first());
    await f.ring((a) => sheet(a).locator('table').first(), 2.4, { pad: 4 });
    await f.wait(2.4);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer' }));
    await f.say('Pareil pour la <em>cuisson</em>.', 0.6);
    await f.tap(chip('Cuisson : Poêle'));
    await f.say('Choisis <em>Vapeur</em>…', 0.5);
    await f.tap((a) => sheet(a).getByRole('button').filter({ hasText: 'Vapeur' }), { pause: 0.5 });
    await f.ring(chip('Cuisson : Vapeur'), 2.4, { radius: 14, pad: 2 });
    await f.say('… l’huile disparaît : <em>tout est recalculé</em>.', 2.6);
  },
};

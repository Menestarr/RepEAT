// 08 · Mode macros : protéines et lipides fixés en grammes pour une recette du jour, glucides déduits.
import { entry, sheet } from '../lib/ui.mjs';

const BOWL = 'Bowl poulet, riz & brocoli';

export default {
  id: '08',
  slug: '08-mode-macros',
  title: 'Le mode macros',
  goal: 'Vise tes protéines sans changer tes kcal.',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: BOWL, kcal: 700, meal: 'dejeuner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Tes macros, au gramme', sub: 'Les glucides comblent le reste des kcal.' },
  async play(f) {
    await f.say('Ce bowl fait 700 kcal. Tu veux <em>plus de protéines</em> ?', 1.4);
    await f.tap(entry(BOWL), { pause: 0.5 });
    await f.reveal((a) => sheet(a).getByRole('button', { name: `Régler les macros de ${BOWL}` }), { at: 0.6 });
    await f.say('Touche <em>Régler protéines et lipides</em>.', 0.8);
    await f.tap((a) => sheet(a).getByRole('button', { name: `Régler les macros de ${BOWL}` }), { pause: 0.6 });
    await f.reveal((a) => sheet(a).getByLabel(`Protéines (g) de ${BOWL}`), { at: 0.55 });
    await f.say('Fixe les <em>protéines</em> en grammes.', 0.6);
    await f.tap((a) => sheet(a).getByLabel(`Protéines (g) de ${BOWL}`), { pause: 0.2 });
    await f.clear();
    await f.type('65');
    await f.page.keyboard.press('Enter');
    await f.wait(0.6);
    await f.say('Les <em>glucides</em> comblent le reste : toujours 700 kcal.', 2.2);
    await f.reveal((a) => sheet(a).locator('table').first(), { at: 0.45 });
    await f.ring((a) => sheet(a).locator('table').first(), 2.8, { pad: 4 });
    await f.say('Les grammes à peser sont <em>recalculés</em>.', 2.6);
  },
};

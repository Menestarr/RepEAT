// 16 · Feuille du jour : la vue cuisine, repas par repas, et le total par aliment.
import { link } from '../lib/ui.mjs';

export default {
  id: '16',
  slug: '16-feuille-du-jour',
  title: 'La feuille du jour',
  goal: 'En cuisine : tout ce qu’il faut peser, sur un seul écran.',
  clock: '2026-12-16T07:20:00+01:00',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 300, meal: 'gouter' },
      { recipe: 'Saumon & patate douce', kcal: 600, meal: 'diner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Balance, feuille, c’est parti', sub: 'Plus besoin d’ouvrir chaque recette.' },
  async play(f) {
    await f.say('Le matin, tu prépares <em>tes repas de la journée</em>.', 0.8);
    await f.tap(link(/Feuille/), { pause: 0.7 });
    await f.say('La <em>feuille</em> liste tout ce qu’il faut peser, repas par repas.', 1.6);
    await f.ring((a) => a.locator('.card, section, article').filter({ has: a.getByRole('heading', { name: /Porridge/ }) }).last(), 2.2, { radius: 16, pad: 2 });
    await f.wait(2.2);
    await f.scroll(420);
    await f.wait(0.6);
    await f.reveal((a) => a.getByRole('heading', { name: 'Total par aliment' }).first(), { at: 0.15 });
    await f.say('En bas, le <em>total par aliment</em> : parfait pour tout sortir d’un coup.', 2.6);
    await f.scroll(-2000);
    await f.ring((a) => a.getByRole('button', { name: /écran/i }), 2.6, { pad: 4, radius: 12 });
    await f.say('Les mains dans la farine ? <em>L’écran reste allumé</em>.', 2.6);
  },
};

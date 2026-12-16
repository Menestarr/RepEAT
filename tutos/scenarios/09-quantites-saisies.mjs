// 09 · Quantités saisies : une quantité réellement pesée est notée telle quelle et reste fixe.
import { entry, sheet } from '../lib/ui.mjs';

const BOWL = 'Bowl poulet, riz & brocoli';
const qty = (name) => (a) => sheet(a).getByRole('button', { name: `Modifier la quantité de ${name}` });

export default {
  id: '09',
  slug: '09-quantites-saisies',
  title: 'Noter ce que tu as pesé',
  goal: 'Un peu plus de brocoli que prévu ? Note-le tel quel.',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: BOWL, kcal: 700, meal: 'dejeuner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Au gramme près', sub: 'Ce que tu notes compte, le reste s’adapte.' },
  async play(f) {
    await f.say('Le bowl prévoit 175 g de brocoli. Tu en as mis <em>230 g</em>.', 1.6);
    await f.tap(entry(BOWL), { pause: 0.5 });
    await f.reveal(qty('Brocoli, cru'), { at: 0.5 });
    await f.say('Touche la <em>quantité</em> à corriger.', 0.6);
    await f.tap(qty('Brocoli, cru'), { pause: 0.5 });
    await f.tap('#qty-input', { pause: 0.15 });
    await f.clear();
    await f.type('230');
    await f.wait(0.4);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Enregistrer' }), { pause: 0.6 });
    await f.ring(qty('Brocoli, cru'), 2.4, { pad: 4, radius: 8 });
    await f.say('Les autres ingrédients <em>ne bougent pas</em> : seules les kcal suivent.', 2.4);
    await f.reveal((a) => sheet(a).locator('.stepper'), { at: 0.35 });
    await f.say('Et si tu ajoutes des kcal ensuite…', 0.6);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Ajouter 50 kcal' }), { pause: 0.6 });
    await f.reveal(qty('Brocoli, cru'), { at: 0.5 });
    await f.ring(qty('Brocoli, cru'), 2.6, { pad: 4, radius: 8 });
    await f.say('… le brocoli reste à <em>230 g</em> : c’est ce que tu as pesé.', 2.6);
  },
};

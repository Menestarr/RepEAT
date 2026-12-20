// 20 · Apparence : thème clair, sombre ou automatique, et couleur d'accent.
import { nav } from '../lib/ui.mjs';

const card = (a) => a.locator('section.card[aria-labelledby="h-apparence"]');
const theme = (label) => (a) => card(a).getByRole('group', { name: 'Thème' }).getByRole('button', { name: label });
const accent = (label) => (a) => card(a).getByRole('button', { name: label, exact: true });

export default {
  id: '20',
  slug: '20-apparence',
  title: 'L’apparence',
  goal: 'Clair, sombre, et la couleur qui te ressemble.',
  route: '/reglages',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 300, meal: 'gouter' },
    ],
  },
  ready: 'text=Apparence',
  outro: { title: 'À ton image', sub: 'Réglé une fois, gardé sur cet appareil.' },
  async play(f) {
    await f.reveal(card, { at: 0.35 });
    await f.ring(card, 2.2, { radius: 18, pad: 2 });
    await f.say('Dans les Réglages, la carte <em>Apparence</em>.', 2.2);
    await f.say('<em>Auto</em> suit ton téléphone. Tu peux aussi forcer un thème :', 0.8);
    await f.tap(theme('Sombre'), { pause: 1.2 });
    await f.say('<em>Sombre</em>, pour le soir…', 1.2);
    await f.tap(theme('Clair'), { pause: 1.0 });
    await f.say('… ou <em>Clair</em>.', 0.6);
    await f.tap(theme('Sombre'), { pause: 0.8 });
    await f.say('Choisis ensuite <em>ta couleur</em>.', 0.4);
    await f.tap(accent('Framboise'), { pause: 0.9 });
    await f.tap(accent('Pistache'), { pause: 0.9 });
    await f.tap(accent('Myrtille'), { pause: 0.9 });
    await f.say('Boutons, cercles, onglets : <em>tout suit</em>.', 0.4);
    await f.tap(nav('Jour'), { pause: 0.8 });
    await f.wait(1.8);
    await f.tap(nav('Progrès'), { pause: 0.8 });
    await f.wait(1.6);
  },
};

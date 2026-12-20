// 12 · Créer un aliment personnalisé : valeurs de l'emballage pour 100 g, poids d'une unité.
import { btn, link, nav } from '../lib/ui.mjs';

async function field(f, sel, value) {
  await f.tap(sel, { pause: 0.12 });
  await f.type(value);
  await f.wait(0.2);
}

export default {
  id: '12',
  slug: '12-creer-un-aliment',
  title: 'Créer un aliment perso',
  goal: 'Une barre maison, un produit introuvable : crée-le en 20 secondes.',
  route: '/aliments',
  seed: { streak: 23 },
  ready: 'text=Mes aliments',
  outro: { title: 'Ton aliment est prêt', sub: 'Utilise-le dans tes recettes et tes journées.' },
  async play(f) {
    await f.say('Tes <em>barres de céréales maison</em> ne sont dans aucune base ?', 1.2);
    await f.tap(link('+ Personnalisé'), { pause: 0.5 });
    await f.say('Donne-lui un nom…', 0.3);
    await field(f, '#fname', 'Barre de céréales maison');
    await f.say('… puis ses valeurs <em>pour 100 g</em>.', 0.3);
    await field(f, '#fkcal', '410');
    await field(f, '#fprot', '9');
    await field(f, '#fcarb', '55');
    await field(f, '#ffat', '16');
    await f.say('Elle se compte à la pièce ? Indique <em>le poids d’une unité</em>.', 0.6);
    await field(f, '#fuw', '35');
    await f.tap('#ful', { pause: 0.12 });
    await f.clear();
    await f.type('barre');
    await f.wait(0.4);
    await f.tap(btn('Créer', true), { pause: 0.8 });
    await f.tap(link('‹ Aliments'), { pause: 0.5 });
    await f.reveal((a) => a.locator('a.item').filter({ hasText: 'Barre de céréales maison' }), { at: 0.45 });
    await f.ring((a) => a.locator('a.item').filter({ hasText: 'Barre de céréales maison' }), 2.6, { radius: 10, pad: 2 });
    await f.say('Elle rejoint <em>tes aliments</em>, prête pour tes recettes et ta journée.', 2.6);
    await f.ring(nav('Progrès'), 2.2, { radius: 14, pad: 2 });
    await f.say('Et au passage : un <em>succès débloqué</em> !', 2.2);
  },
};

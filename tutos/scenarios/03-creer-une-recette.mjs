// 03 · Créer sa première recette : ingrédients crus, quantités d'une portion type, cuisson.
import { btn, link } from '../lib/ui.mjs';

/** Ajoute un ingrédient : recherche, résultat (nom exact de l'aliment), quantité. */
async function ingredient(f, query, name, qty) {
  await f.tap('#food-q');
  await f.type(query);
  await f.wait(0.35);
  await f.tap((a) => a.locator('button.item').filter({ hasText: name }).first());
  await f.wait(0.3);
  await f.tap((a) => a.getByLabel(`Quantité de ${name}`, { exact: true }), { pause: 0.15 });
  await f.type(qty);
  await f.wait(0.3);
}

export default {
  id: '03',
  slug: '03-creer-une-recette',
  title: 'Créer une recette',
  goal: 'Tes plats à toi, avec leurs ingrédients pesés crus.',
  route: '/catalogue',
  seed: { streak: 23 },
  ready: 'text=Bowl poulet',
  outro: { title: 'Ta recette est prête', sub: 'Ajoute-la à ta journée depuis l’écran Jour.' },
  async play(f) {
    await f.say('Tes recettes sont rangées <em>par moment de la journée</em>.', 1.9);
    await f.tap(link('+ Nouvelle'));
    await f.say('Donne-lui un <em>nom</em>.', 1.0);
    await f.tap('#rname', { pause: 0.15 });
    await f.type('Salade quinoa & dinde');
    await f.wait(0.4);
    await f.say('Ajoute les ingrédients, <em>pesés crus</em>.', 1.2);
    await ingredient(f, 'quinoa', 'Quinoa, cru', '70');
    await f.say('Cherche, touche, puis indique <em>la quantité</em>.', 0.6);
    await ingredient(f, 'dinde', 'Dinde, escalope crue', '120');
    await f.say('RepEAT les range <em>par rôle</em> : protéines, glucides…', 0.4);
    await ingredient(f, 'tomate', 'Tomate grappe, crue', '150');
    await f.say('Les quantités d’<em>une portion habituelle</em> suffisent : RepEAT ajuste ensuite.', 2.4);
    await f.say('Cuisson à la poêle ? Choisis-la : <em>l’huile est comptée</em>.', 1.4);
    await f.choose('#rmode', 'Poêle');
    await f.wait(0.5);
    await f.reveal((a) => a.getByRole('heading', { name: 'Totaux' }), { at: 0.3 });
    await f.ring((a) => a.locator('section, .card').filter({ has: a.getByRole('heading', { name: 'Totaux' }) }).last(), 2.6, { pad: 2 });
    await f.say('Les <em>totaux</em> se calculent en direct.', 2.4);
    await f.tap(btn('Créer la recette'), { pause: 0.8 });
    await f.wait(1.2);
  },
};

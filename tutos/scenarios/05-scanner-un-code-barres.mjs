// 05 · Scanner un code-barres : produit trouvé dans Open Food Facts, valeurs vérifiées, ajouté au menu.
// Caméra simulée (tutos/lib/camera.mjs) ; le produit et sa marque sont fictifs.
import { cameraScript, ean13 } from '../lib/camera.mjs';
import { btn, entry, sheet } from '../lib/ui.mjs';

const CODE = ean13('200314159265');
const NAME = 'Skyr vanille';

export default {
  id: '05',
  slug: '05-scanner-un-code-barres',
  title: 'Scanner un code-barres',
  goal: 'Un produit du commerce ? Scanne-le, c’est fait.',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
    ],
  },
  initScript: { content: `(${cameraScript})(${JSON.stringify({ code: CODE, label: ['SKYR', 'vanille', 'Laiterie du Val · 450 g'], alignAt: 2.0, detectAt: 3.1 })})` },
  server: {
    functions: {
      'off-product': ({ barcode }) => ({
        found: true,
        product: { barcode, name: NAME, brand: 'Laiterie du Val', kcal_100g: 78, prot_100g: 9.6, carb_100g: 8.9, fat_100g: 0.2, per: '100g', quantity: '450 g' },
      }),
    },
  },
  ready: 'text=Au menu',
  outro: { title: 'Scanné, pesé, compté', sub: 'Le produit reste dans tes aliments pour la prochaine fois.' },
  async play(f) {
    await f.say('Au goûter, un <em>skyr du commerce</em>.', 1.0);
    await f.tap(btn(/Ajouter au menu/));
    await f.tap((a) => sheet(a).locator('button', { hasText: /Aliments$/ }));
    await f.say('Touche <em>Scanner</em> et vise le code-barres.', 0.8);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Scanner', exact: true }), { pause: 0.5 });
    await f.zoom((a) => sheet(a).locator('.viewer'), 1.35, 0.7);
    await f.wait(2.45);
    f.sfx('success');
    await f.wait(0.3);
    await f.zoom(null, 1, 0.6);
    await f.wait(0.9);
    await f.say('Les valeurs viennent d’<em>Open Food Facts</em> : vérifie-les sur l’emballage.', 2.6);
    await f.reveal((a) => sheet(a).locator('button[type=submit]').last());
    await f.tap((a) => sheet(a).locator('button[type=submit]').last(), { pause: 0.6 });
    await f.say('Ensuite, comme pour un aliment : <em>la quantité</em>.', 0.6);
    await f.type('170');
    await f.wait(0.4);
    await f.tap((a) => sheet(a).locator('button', { hasText: 'Goûter' }));
    await f.tap((a) => sheet(a).locator('button.submit'), { pause: 0.8 });
    await f.reveal(entry(NAME), { at: 0.45, margin: 200 });
    await f.ring(entry(NAME), 2.4, { pad: 3, radius: 18 });
    await f.say('Ajouté. La prochaine fois, il est <em>déjà dans tes aliments</em>.', 2.4);
  },
};

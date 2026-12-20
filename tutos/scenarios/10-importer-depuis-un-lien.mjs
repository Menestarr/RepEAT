// 10 · Importer une recette depuis un lien (reel Instagram, vidéo TikTok, page web) : analyse, vérification, brouillon.
// Publication et compte fictifs ; l'Edge Function `reel-recipe` est simulée (réponse type d'une analyse).
import { btn, link } from '../lib/ui.mjs';

const CODE = 'C9xRpE4tUq2';
const URL = `https://www.instagram.com/reel/${CODE}/`;
const line = (text, name, query, quantity, unit, grams, kind = 'main', state = 'raw') => ({ text, name, query, state, kind, quantity, unit, grams, source: 'caption' });

export default {
  id: '10',
  slug: '10-importer-depuis-un-lien',
  title: 'Importer depuis un lien',
  goal: 'Une recette vue sur Instagram, TikTok ou un blog ? Colle le lien.',
  route: '/catalogue',
  seed: { streak: 23 },
  server: {
    functions: {
      'reel-recipe': async (body, { sleep }) => {
        await sleep(body.action === 'source' ? 900 : 2200);
        if (body.action === 'source')
          return {
            platform: 'instagram',
            code: CODE,
            url: URL,
            caption: 'Poulet curry coco 🥥 pour 2 : 300 g de poulet, 150 g de riz basmati, 200 ml de lait de coco, 1 oignon, 1 c. à soupe d’huile, 1 c. à café de curry.',
            owner: 'camille.cuisine',
            has_video: false,
            has_image: true,
          };
        return {
          platform: 'instagram',
          code: CODE,
          recipe: {
            is_recipe: true,
            title: 'Poulet curry coco & riz',
            category: 'plat',
            servings: 2,
            notes: '',
            lines: [
              line('300 g de poulet', 'poulet', 'poulet filet cru', 300, 'g', 300),
              line('150 g de riz basmati', 'riz basmati', 'riz basmati cru', 150, 'g', 150),
              line('200 ml de lait de coco', 'lait de coco', 'lait de coco', 200, 'ml', 200, 'main', 'na'),
              line('1 oignon', 'oignon', 'oignon cru', 1, 'u', 110),
              line('1 c. à soupe d’huile', 'huile', "huile d'olive", 1, 'cas', 13, 'extra', 'na'),
              line('1 c. à café de curry', 'curry', 'curry poudre', 1, 'cac', 2, 'extra', 'na'),
            ],
          },
        };
      },
    },
  },
  ready: 'text=Bowl poulet',
  outro: { title: 'De l’écran à ton assiette', sub: 'Import réservé aux comptes autorisés pour l’instant.' },
  async play(f) {
    await f.say('Une recette repérée sur <em>Instagram</em> ?', 0.6);
    await f.tap(link('Depuis un lien'));
    await f.say('Copie le lien de la publication, puis <em>colle-le ici</em>.', 0.6);
    await f.tap('#reel-link', { pause: 0.3 });
    await f.act((a) => a.locator('#reel-link').fill(URL));
    f.sfx('key');
    await f.wait(0.8);
    await f.tap(btn('Importer'), { pause: 0.4 });
    await f.ring('p[role=status]', 2.3, { pad: 6, radius: 12 });
    await f.say('RepEAT lit la publication et <em>trouve les ingrédients</em>.', 3.4);
    await f.reveal('#reel-title', { at: 0.3 });
    await f.ring('#reel-title', 1.6, { pad: 4, radius: 12 });
    await f.say('Nom, catégorie, portions : <em>tout est prérempli</em>.', 1.6);
    await f.reveal((a) => a.getByRole('heading', { name: 'Ingrédients' }), { at: 0.2 });
    await f.say('Vérifie l’<em>aliment choisi</em> pour chaque ingrédient.', 2.4);
    await f.reveal((a) => a.locator('button.primary.wide'), { at: 0.6 });
    await f.say('Puis crée le <em>brouillon</em> de la recette.', 0.6);
    await f.tap((a) => a.locator('button.primary.wide'), { pause: 1.2 });
    await f.say('Ajuste si besoin, et <em>enregistre</em> : c’est une recette comme les autres.', 2.6);
  },
};

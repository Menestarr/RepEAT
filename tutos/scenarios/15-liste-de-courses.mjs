// 15 · Liste de courses : les journées prévues de la semaine, additionnées aliment par aliment.
import { btn, sheet } from '../lib/ui.mjs';

const item = (name) => (a) => a.locator('li, label').filter({ hasText: name }).locator('input[type=checkbox]').first();

export default {
  id: '15',
  slug: '15-liste-de-courses',
  title: 'La liste de courses',
  goal: 'Tes journées prévues deviennent ta liste de courses.',
  permissions: ['clipboard-read', 'clipboard-write'],
  seed: {
    streak: 23,
    planned: 3,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 300, meal: 'gouter' },
      { recipe: 'Saumon & patate douce', kcal: 600, meal: 'diner' },
    ],
  },
  ready: 'text=Au menu',
  outro: { title: 'Au supermarché, sans réfléchir', sub: 'Prépare tes journées, la liste suit.' },
  async play(f) {
    await f.ring((a) => a.locator('.week, nav.week, [class*=week]').first(), 2.2, { radius: 14, pad: 2 }).catch(() => {});
    await f.say('Tes repas des prochains jours sont <em>déjà prévus</em>.', 1.8);
    await f.tap(btn("Plus d'actions"), { pause: 0.5 });
    await f.tap((a) => sheet(a).getByRole('link', { name: /Liste de courses/ }), { pause: 0.6 });
    await f.say('RepEAT additionne tout, <em>aliment par aliment</em>, sur 7 jours.', 2.4);
    await f.reveal(item('Poulet, filet sans peau cru'), { at: 0.5 });
    await f.say('Au magasin, <em>coche</em> au fil des rayons.', 0.6);
    await f.tap(item('Poulet, filet sans peau cru'), { pause: 0.35 });
    await f.tap(item('Riz thaï ou basmati, cru'), { pause: 0.35 });
    await f.tap(item('Brocoli, cru'), { pause: 0.5 });
    await f.say('Tu fais les courses à deux ? <em>Partage</em> la liste.', 0.6);
    await f.tap(btn('Partager', true), { pause: 0.8 });
    await f.wait(1.6);
  },
};

// 11 · Gérer ses recettes : modifier (les journées passées gardent l'ancienne version), supprimer, restaurer.
import { link, sheet } from '../lib/ui.mjs';

const PATES = 'Pâtes au thon & tomate';

export default {
  id: '11',
  slug: '11-gerer-ses-recettes',
  title: 'Modifier, supprimer, restaurer',
  goal: 'Tes recettes évoluent, ton historique ne bouge pas.',
  route: '/catalogue',
  seed: { streak: 23 },
  ready: 'text=Bowl poulet',
  outro: { title: 'Rien ne se perd', sub: 'Les recettes supprimées restent 30 jours.' },
  async play(f) {
    await f.say('Ta recette de pâtes mérite <em>plus de tomate</em> ?', 0.8);
    await f.tap((a) => a.locator('a.item, a').filter({ hasText: PATES }).first(), { pause: 0.5 });
    await f.reveal((a) => a.getByLabel('Quantité de Tomate grappe, crue', { exact: true }), { at: 0.45 });
    await f.tap((a) => a.getByLabel('Quantité de Tomate grappe, crue', { exact: true }), { pause: 0.15 });
    await f.clear();
    await f.type('200');
    await f.wait(0.4);
    await f.say('Enregistre : <em>les jours à venir</em> en profitent.', 0.6);
    await f.tap((a) => a.getByRole('button', { name: 'Enregistrer', exact: true }), { pause: 0.6 });
    await f.say('Les journées déjà passées <em>gardent l’ancienne version</em>.', 2.6);
    await f.say('Plus besoin d’une recette ? <em>Supprime-la</em>.', 0.6);
    await f.tap((a) => a.locator('button.danger', { hasText: 'Supprimer' }), { pause: 0.5 });
    await f.wait(0.8);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Supprimer', exact: true }), { pause: 0.8 });
    await f.say('Supprimée par erreur ? Elle t’attend <em>30 jours</em> ici.', 0.8);
    await f.tap(link(/Supprimées récemment/), { pause: 0.6 });
    await f.tap((a) => a.getByRole('button', { name: 'Restaurer' }), { pause: 0.6 });
    await f.say('Un toucher, et elle est <em>de retour</em>.', 1.2);
    await f.tap(link('‹ Recettes'), { pause: 0.5 });
    await f.reveal((a) => a.locator('a.item, a').filter({ hasText: PATES }).first(), { at: 0.45 });
    await f.ring((a) => a.locator('a.item, a').filter({ hasText: PATES }).first(), 2.2, { radius: 12, pad: 2 });
    await f.wait(2.2);
  },
};

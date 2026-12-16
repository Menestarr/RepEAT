// 02 · Composer sa journée : le principe de l'app (kcal par blocs, grammes à peser).
const sheet = (a) => a.locator('dialog[open]');
const pick = (name) => (a) => sheet(a).locator('ul.picks .pick', { hasText: name }).last();

export default {
  id: '02',
  slug: '02-composer-sa-journee',
  title: 'Composer sa journée',
  goal: 'Tu choisis les kcal, RepEAT te donne les grammes à peser.',
  seed: { streak: 23 },
  ready: 'text=Nouvelle journée',
  outro: { title: 'À toi de jouer !', sub: 'Choisis tes kcal, pèse, mange.' },
  async play(f) {
    await f.ring('.card:has(.num)', 2.6, { radius: 24 });
    await f.say('Ta cible du jour : <em>2 200 kcal</em>. On part de là.');
    await f.tap((a) => a.getByRole('button', { name: /Partir de zéro/ }));
    await f.say('Ajoute ce que tu comptes <em>manger aujourd’hui</em>.', 1.6);
    await f.tap((a) => a.getByRole('button', { name: /Ajouter au menu/ }));
    await f.say('Touche une recette : elle se range dans le <em>bon repas</em>.', 1.9);
    await f.tap(pick('Porridge banane'));
    await f.wait(0.5);
    await f.tap(pick('Bowl poulet'));
    await f.wait(0.6);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer' }));
    await f.say('Touche une recette pour <em>régler ses kcal</em>.', 1.6);
    await f.tap((a) => a.getByRole('button', { name: /Bowl poulet, riz & brocoli, .* kcal : détails/ }));
    await f.wait(0.5);
    await f.zoom((a) => sheet(a).locator('.stepper'), 1.4);
    await f.say('Plus de faim ? <em>+50 kcal</em> à chaque toucher.', 1.2);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Ajouter 50 kcal' }));
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Ajouter 50 kcal' }), { pause: 0.5 });
    await f.zoom(null, 1, 0.6);
    await f.wait(0.6);
    await f.reveal((a) => sheet(a).locator('table').first());
    await f.ring((a) => sheet(a).locator('table').first(), 3, { pad: 4 });
    await f.say('Les <em>grammes à peser</em> suivent, tout seuls.', 2.8);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer' }));
    await f.ring('.card:has(.num)', 2.4, { radius: 24 });
    await f.say('Le cercle te montre <em>ce qu’il te reste</em> pour la journée.', 2.4);
  },
};

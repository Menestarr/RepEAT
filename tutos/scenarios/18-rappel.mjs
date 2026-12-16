// 18 · Rappel de validation : activer la notification du soir, puis la recevoir et valider.
import { btn } from '../lib/ui.mjs';

const card = (a) => a.locator('section.card').filter({ has: a.getByRole('heading', { name: /Rappel/ }) });

export default {
  id: '18',
  slug: '18-rappel',
  title: 'Le rappel du soir',
  goal: 'Une notification si ta journée n’est pas validée.',
  route: '/reglages',
  clock: '2026-12-16T21:12:00+01:00',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 300, meal: 'gouter' },
      { recipe: 'Saumon & patate douce', kcal: 600, meal: 'diner' },
    ],
  },
  ready: 'text=Rappel',
  outro: { title: 'Plus de série perdue par oubli', sub: 'Le rappel ne part que si la journée n’est pas validée.' },
  async play(f) {
    await f.reveal(card, { at: 0.3 });
    await f.ring(card, 2.4, { radius: 18, pad: 2 });
    await f.say('Dans les Réglages, la carte <em>Rappel</em>.', 2.4);
    await f.say('Choisis l’heure', 0.4);
    await f.choose((a) => a.locator('#remind-at'), '21:30');
    await f.wait(0.5);
    await f.say('puis <em>Activer</em>.', 0.4);
    await f.tap((a) => card(a).getByRole('button', { name: 'Activer' }), { pause: 0.5 });
    await f.say('Ton téléphone demande l’autorisation : <em>Autoriser</em>.', 1.2);
    await f.tap((a) => a.getByRole('alertdialog').getByRole('button', { name: 'Autoriser' }), { pause: 0.8, reveal: false });
    await f.ring((a) => card(a).getByText(/^Actif/), 2.2, { pad: 6, radius: 8 });
    await f.say('C’est réglé, <em>pour cet appareil</em>.', 2.2);
    await f.act(async (a) => a.evaluate(() => { window.__remindAt = '21:30'; window.__armReminder(); }));
    await f.say('Le soir venu, si ta journée <em>n’est pas validée</em>…', 1.4);
    await f.act(async (a, film) => {
      const now = await a.evaluate(() => Date.now());
      await film.skip(new Date('2026-12-16T21:29:59.2+01:00').getTime() - now);
    });
    await f.wait(1.0);
    await f.sfx('success');
    await f.say('… une <em>notification</em> te le rappelle.', 1.8);
    await f.tap((a) => a.locator('.__note'), { pause: 0.8, reveal: false });
    await f.say('Un toucher, et tu <em>valides</em>.', 0.4);
    await f.tap(btn('✓ Valider'), { pause: 0.4 });
    await f.sfx('success');
    await f.wait(0.6);
    await f.say('Série <em>sauvée</em>.', 2.2);
  },
};

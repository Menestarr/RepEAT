// 19 · Cycle menstruel : activer le suivi, lire la phase du jour et les recettes adaptées.
import { btn, nav, sheet } from '../lib/ui.mjs';

const START = '2026-11-28';
const settingsCard = (a) => a.locator('section.card').filter({ has: a.getByRole('heading', { name: /Cycle menstruel/ }) });

export default {
  id: '19',
  slug: '19-cycle',
  title: 'Le cycle menstruel',
  goal: 'Des repères alimentaires adaptés à chaque phase.',
  route: '/reglages',
  clock: '2026-12-16T12:05:00+01:00',
  seed: {
    streak: 23,
    todayEntries: [{ recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' }],
  },
  ready: 'text=Cycle menstruel',
  outro: { title: 'Ton cycle, ton assiette', sub: 'Repères alimentaires généraux, pas un avis médical.' },
  async play(f) {
    await f.reveal(settingsCard, { at: 0.35 });
    await f.ring(settingsCard, 2.0, { radius: 18, pad: 2 });
    await f.say('Le suivi du cycle est <em>optionnel</em> : il s’active dans les Réglages.', 1.0);
    await f.tap((a) => settingsCard(a).getByRole('link', { name: 'Activer' }), { pause: 0.7 });
    await f.say('Recopie la date de tes <em>dernières règles</em>', 0.4);
    await f.tap((a) => a.locator('#cstart'), { pause: 0.2, dispatch: false });
    await f.act(async (a) => a.locator('#cstart').fill(START));
    await f.wait(0.6);
    await f.say('et la <em>durée moyenne</em> de ton cycle.', 0.3);
    await f.tap((a) => a.locator('#clength'), { pause: 0.2 });
    await f.clear();
    await f.type('29');
    await f.wait(0.5);
    await f.say('Ce sont des données de santé : <em>ton accord</em> est demandé.', 0.6);
    await f.tap((a) => a.locator('label.check input'), { pause: 0.8 });
    await f.tap(btn('Activer', true), { pause: 0.7 });
    await f.ring((a) => a.locator('section.card').filter({ has: a.getByRole('heading', { name: "Aujourd'hui" }) }), 2.4, { radius: 18, pad: 2 });
    await f.say('L’app calcule <em>ton jour</em> et <em>ta phase</em>.', 2.4);
    const ranges = (a) => a.locator('ul.ranges');
    await f.reveal(ranges, { at: 0.5 });
    await f.ring(ranges, 2.4, { radius: 10, pad: 8 });
    await f.say('Et les phases de ton cycle, <em>jour par jour</em>.', 2.4);
    await f.tap(nav('Jour'), { pause: 0.6 });
    const cycleCard = (a) => a.locator('section.card.cycle');
    await f.reveal(cycleCard, { at: 0.45 });
    await f.ring(cycleCard, 2.0, { radius: 18, pad: 2 });
    await f.say('Sur l’écran Jour, la phase s’affiche <em>avec ses aliments clés</em>.', 2.2);
    await f.tap((a) => cycleCard(a).locator('button.head'), { pause: 0.8 });
    await f.say('Le détail : <em>quoi privilégier</em>, et quoi limiter.', 2.6);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer', exact: true }).last(), { pause: 0.5, reveal: false });
    await f.say('Et quand tu ajoutes un repas…', 0.4);
    await f.tap(btn('Ajouter au menu'), { pause: 0.8 });
    const phase = (a) => sheet(a).locator('h3.cat', { hasText: 'Pour ta phase' });
    await f.ring((a) => phase(a).locator('xpath=following-sibling::*[1]'), 2.6, { radius: 14, pad: 4 });
    await f.say('… les recettes <em>adaptées à ta phase</em> passent en tête.', 2.8);
  },
};

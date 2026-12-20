// 17 · Le foyer : catalogue partagé, invitation, journées partagées et feuille du foyer.
// Foyer déjà formé avec Alex (compte de démo) ; ses journées sont celles d'un second compte simulé.
import { link, nav, sheet } from '../lib/ui.mjs';

const ME = '7d4a1c52-3e8b-4f6a-9c21-5b0e8d3f4a17';
const ALEX = '2b9e6f41-8c3d-4a57-b1e0-6d7f2a9c5e38';
const TODAY = '2026-12-16';

export default {
  id: '17',
  slug: '17-foyer',
  title: 'Le foyer',
  goal: 'À deux, partagez recettes, aliments et repas du jour.',
  route: '/reglages',
  seed: {
    streak: 23,
    todayEntries: [
      { recipe: 'Porridge banane & cacahuète', kcal: 600, meal: 'petit-dejeuner' },
      { recipe: 'Bowl poulet, riz & brocoli', kcal: 700, meal: 'dejeuner' },
      { recipe: 'Skyr, myrtilles & amandes', kcal: 300, meal: 'gouter' },
      { recipe: 'Saumon & patate douce', kcal: 600, meal: 'diner' },
    ],
  },
  server: (seed) => {
    // Journée d'Alex : une journée type du catalogue commun, datée d'aujourd'hui.
    const model = seed.rows.find((r) => r.kind === 'days' && r.data.date === '2026-12-14').data;
    const alexDay = { id: 'f4c2a9e1-7b3d-4e58-9a16-2c8d5f0b7e43', date: TODAY, status: 'draft', entries: model.entries, created_at: model.created_at, updated_at: model.updated_at };
    return {
      household: { id: 'c3f0b9e2-6a14-4d7e-8b25-91a7e6d0c4f3', name: 'Maison', role: 'owner' },
      members: [
        { user_id: ME, display_name: 'Camille', role: 'owner', joined_at: '2026-11-02T18:00:00Z' },
        { user_id: ALEX, display_name: 'Alex', role: 'member', joined_at: '2026-11-03T08:30:00Z' },
      ],
      profiles: [[ME, 'Camille']],
      sharing: [{ user_id: ALEX, display_name: 'Alex', enabled: true }],
      sharedDays: [{ user_id: ALEX, data: alexDay }],
    };
  },
  ready: 'text=Foyer',
  outro: { title: 'À table, à deux', sub: 'Chacun garde ses objectifs et ses journées.' },
  async play(f) {
    const card = (a) => a.locator('section.card[aria-labelledby="household-title"]');
    await f.reveal(card, { at: 0.2 });
    await f.ring((a) => card(a).getByRole('list', { name: 'Membres' }), 2.6, { pad: 4, radius: 12 });
    await f.say('Ton <em>foyer</em> : vous partagez recettes et aliments.', 2.4);
    await f.say('Chacun garde <em>ses objectifs et ses journées</em>.', 1.6);
    await f.say('Pour ajouter quelqu’un : <em>Inviter</em>.', 0.5);
    await f.tap((a) => card(a).getByRole('button', { name: 'Inviter', exact: true }), { pause: 0.7 });
    await f.say('Il saisit ce code dans <em>Rejoindre avec un code</em>.', 2.4);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Fermer', exact: true }).last(), { pause: 0.4, reveal: false });
    await f.say('Pour cuisiner ensemble, <em>partage tes journées</em>.', 0.6);
    await f.tap((a) => card(a).getByRole('button', { name: 'Partager mes journées' }), { pause: 0.6 });
    await f.say('C’est <em>réciproque</em>, et tu peux arrêter à tout moment.', 1.4);
    await f.tap((a) => sheet(a).getByRole('button', { name: 'Partager', exact: true }), { pause: 0.6, reveal: false });
    await f.wait(0.6);
    await f.tap(nav('Jour'), { pause: 0.5 });
    await f.tap(link(/Feuille/), { pause: 0.6 });
    await f.say('Sur la feuille du jour, passe sur <em>Foyer</em>.', 0.5);
    await f.tap((a) => a.getByRole('radio', { name: 'Foyer' }), { pause: 0.8 });
    await f.say('Tout ce qu’il faut peser <em>pour vous deux</em>, repas par repas.', 0.3);
    await f.ring((a) => a.getByText('À cuisiner pour 2 personnes').first(), 1.8, { pad: 6, radius: 8 });
    await f.wait(2.0);
    await f.scroll(380);
    await f.wait(1.4);
  },
};

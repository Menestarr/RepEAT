// 01 · Démarrer : connexion par code, consentement, première phase.
import { btn, hero, nav } from '../lib/ui.mjs';

export default {
  id: '01',
  slug: '01-demarrer',
  title: 'Démarrer',
  goal: 'Ton compte en un code, ton objectif, et c’est parti.',
  seed: false,
  signedIn: false,
  server: { consented: false },
  ready: '#account-email',
  outro: { title: 'Bienvenue !', sub: 'Sur iPhone : Safari, Partager › Sur l’écran d’accueil.' },
  async play(f) {
    await f.say('Pas de mot de passe : <em>ton e-mail suffit</em>.', 1.4);
    await f.tap('#account-email');
    await f.type('camille@exemple.fr');
    await f.wait(0.3);
    await f.tap(btn('Recevoir un code'));
    await f.say('Tu reçois un code par e-mail : <em>recopie-le</em>.', 1.2);
    await f.tap('#account-code');
    await f.type('482915', { speed: 0.8 });
    await f.wait(0.3);
    await f.tap(btn('Se connecter'));
    await f.wait(0.4);
    await f.say('Une seule fois : <em>ton accord</em> pour garder tes données.', 1.6);
    await f.tap('label.check input', { where: [0.5, 0.5] });
    await f.tap(btn('Continuer'));
    await f.wait(0.4);
    await f.say('Dernière étape : <em>ton objectif</em> de kcal par jour.', 1.4);
    await f.tap((a) => a.getByRole('link', { name: 'Créer une phase' }));
    await f.wait(0.3);
    await f.tap('#pname');
    await f.type('Prise de masse');
    await f.tap('#ptarget');
    await f.type('2200');
    await f.say('Protéines et lipides : <em>facultatifs</em>, mais utiles.', 0.4);
    await f.tap('#pprot');
    await f.type('150');
    await f.wait(0.4);
    await f.tap(btn('Créer', true));
    await f.wait(0.6);
    await f.tap(nav('Jour'));
    await f.ring(hero, 2.4, { radius: 24 });
    await f.say('C’est prêt : <em>2 200 kcal</em> à composer chaque jour.', 2.4);
  },
};

<script lang="ts">
  /** Politique de confidentialité complète (v1.8), accessible sans compte : #/confidentialite. */
  import { cloudEnabled } from '../../cloud/config';
  import { PRIVACY_VERSION, privacyController } from '../../cloud/privacy';
  import { turnstileSiteKey } from '../../cloud/turnstile';
  import { formatDayFr } from '../../domain/dates';
  import { reelImportBuilt } from '../../reel/enabled';
  import { href } from '../router.svelte';
</script>

<p><a href={href('/jour')}>← Retour</a></p>

<h1>Confidentialité</h1>
<p class="small muted">Version du {formatDayFr(PRIVACY_VERSION)}</p>

{#if !cloudEnabled}
  <section class="card">
    <p>Cette version de développement n'a pas de compte en ligne : tout reste sur l'appareil.</p>
  </section>
{/if}

<section class="card">
  <h2>Responsable du traitement</h2>
  <p>Nom : {privacyController.name}</p>
  <p>Contact : {privacyController.contact}</p>
</section>

<section class="card">
  <h2>Données traitées</h2>
  <ul>
    <li>Votre adresse e-mail, utilisée pour la connexion par code.</li>
    <li>
      Les données de l'app : aliments, recettes (et leur image du plat, réduite et sans métadonnées de l'appareil),
      phases, journées alimentaires, modèles (semaine type comprise) et courses. Les journées alimentaires et les objectifs sont des données de santé.
    </li>
    <li>
      Si vous activez le suivi du cycle : les dates de début de vos règles, la durée moyenne de votre cycle, la date de
      votre consentement et celle de son retrait. Ce sont des données de santé, jamais partagées avec votre foyer.
    </li>
    <li>Votre nom affiché, facultatif, et votre appartenance à un foyer.</li>
    <li>
      Si vous partagez vos journées avec votre foyer : la date de votre consentement à ce partage. Vos journées ne sont
      pas copiées : les membres qui partagent aussi les leurs les lisent en ligne, sans votre objectif calorique.
    </li>
    <li>
      Si vous activez le rappel de validation : l'adresse d'abonnement aux notifications fournie par votre navigateur,
      ses clés de chiffrement, l'heure du rappel, votre fuseau horaire et la date du dernier rappel envoyé.
    </li>
    <li>
      Les produits issus de vos scans de codes-barres et ceux que vous proposez : ils entrent dans une base commune à tous
      les comptes, sans lien affiché avec vous.
    </li>
    <li>
      Des données techniques : votre adresse IP, traitée par les hébergeurs{turnstileSiteKey ? ' et la protection anti-robots' : ''},
      et les jetons de session conservés sur l'appareil.
    </li>
  </ul>
</section>

<section class="card">
  <h2>Finalités et bases légales</h2>
  <ul>
    <li>Fournir le service et synchroniser vos données entre vos appareils : exécution du contrat (art. 6.1.b du RGPD).</li>
    <li>
      Enregistrer vos données de santé sur votre compte : votre consentement explicite (art. 9.2.a), demandé à la première
      connexion et retirable à tout moment.
    </li>
    <li>
      Afficher la phase de votre cycle et des repères alimentaires adaptés : votre consentement explicite distinct
      (art. 9.2.a), demandé à l'activation du suivi (Réglages, Cycle menstruel). Facultatif : l'app fonctionne sans.
    </li>
    <li>
      Partager vos journées alimentaires avec les membres de votre foyer : votre consentement explicite distinct
      (art. 9.2.a), donné dans Réglages, Foyer. Facultatif et réciproque : seuls les membres qui partagent aussi leurs
      journées voient les vôtres, et vous ne voyez les leurs que si vous partagez.
    </li>
    <li>
      Vous rappeler de valider votre journée : exécution du contrat (art. 6.1.b), à votre demande (Réglages, Rappel).
      La notification ne contient aucune donnée de santé.
    </li>
    <li>Garantir la sécurité et prévenir les abus : intérêt légitime (art. 6.1.f).</li>
  </ul>
  <p>Pas de publicité, pas de revente, pas d'analyse ni de profilage.</p>
</section>

<section class="card">
  <h2>Destinataires et sous-traitants</h2>
  <ul>
    <li>Supabase : hébergement de la base de données et de l'authentification, dans l'Union européenne.</li>
    <li>Cloudflare : hébergement de l'app{turnstileSiteKey ? ' et protection anti-robots Turnstile à la demande de code' : ''}.</li>
    <li>Un prestataire d'envoi d'e-mails (SMTP) : il transmet le code de connexion.</li>
    <li>GitHub : stockage des sauvegardes chiffrées.</li>
    <li>
      Les membres de votre foyer qui partagent aussi leurs journées, si vous avez activé le partage : vos journées
      alimentaires (recettes, quantités, moments de repas, statut), jamais votre objectif calorique ni votre cycle.
    </li>
    <li>
      Le service de notifications de votre navigateur (Apple, Google ou Mozilla selon l'appareil), si vous activez le
      rappel : il reçoit un message chiffré de bout en bout, qu'il ne peut pas lire, sans donnée de santé.
    </li>
    <li>
      Open Food Facts reçoit uniquement des codes-barres, par l'intermédiaire du serveur, jamais d'identifiant ni
      d'information sur vous.
    </li>
    {#if reelImportBuilt}
      <li>
        Si vous importez une recette depuis un lien (page web, reel Instagram ou vidéo TikTok) : Apify (service de
        récupération) reçoit le lien de la page ou de la publication, Anthropic (analyse par l'IA Claude) la recette ou le
        texte de la page, ou la légende et des images de la vidéo. Ce sont des contenus publics, transmis par
        l'intermédiaire du serveur, jamais avec un identifiant ou une information sur vous.
      </li>
      <li>
        Panier Carrefour (administrateurs seulement), quand vous le demandez : Anthropic (IA Claude) et Carrefour reçoivent
        l'adresse ou la ville saisie pour trouver le magasin, puis les codes-barres et les quantités à acheter. Jamais votre
        nom ni votre e-mail. Si vous ouvrez le panier sur Carrefour.fr, ses propres conditions s'appliquent.
      </li>
    {/if}
  </ul>
</section>

<section class="card">
  <h2>Durées de conservation</h2>
  <ul>
    <li>Vos données : jusqu'à la suppression du compte.</li>
    <li>
      Données du cycle : jusqu'au retrait du consentement ou à la suppression du compte. Au retrait, les dates et la
      durée du cycle sont effacées du compte ; seules restent la date du consentement et celle du retrait.
    </li>
    <li>
      Partage des journées : jusqu'à son retrait, la sortie du foyer ou la suppression du compte. Au retrait, les autres
      membres n'ont plus accès à vos journées.
    </li>
    <li>
      Abonnement au rappel : jusqu'à sa désactivation, son expiration signalée par le service de notifications ou la
      suppression du compte.
    </li>
    <li>Sauvegardes chiffrées : 30 jours au plus.</li>
    <li>Essais de code et limites de débit : 1 heure.</li>
    {#if reelImportBuilt}
      <li>
        Import d'une recette depuis un lien : compteurs d'usage 24 heures ; contenu des pages et publications importées
        (texte, et image de la recette pour une page web) et
        correspondance des liens courts TikTok (publics, sans lien avec votre compte) 30 jours ; inscription sur la liste
        des comptes autorisés, jusqu'au retrait de la liste ou à la suppression du compte.
      </li>
    {/if}
  </ul>
</section>

<section class="card">
  <h2>Sécurité</h2>
  <ul>
    <li>Chiffrement en transit (HTTPS) et au repos chez l'hébergeur.</li>
    <li>Accès restreint par compte, par des règles d'accès dans la base de données.</li>
    <li>Sauvegardes chiffrées.</li>
    <li>Code à usage unique, sans mot de passe.</li>
    <li>Aucune donnée revendue.</li>
  </ul>
</section>

<section class="card">
  <h2>Sur votre appareil</h2>
  <p>
    Les brouillons, les réglages et une copie locale de vos données restent sur l'appareil, pour que l'app fonctionne hors
    ligne. Vous pouvez les effacer en vous déconnectant (option « Effacer les données de cet appareil »).
  </p>
</section>

<section class="card">
  <h2>Vos droits</h2>
  <ul>
    <li>Accès, rectification : depuis l'app pour vos données, ou sur demande au contact ci-dessus.</li>
    <li>Effacement : bouton « Supprimer mon compte » dans Réglages, effet immédiat.</li>
    <li>Portabilité et copie de vos données : sur demande au contact ci-dessus.</li>
    <li>Retrait du consentement : supprimez votre compte ou écrivez au contact ci-dessus.</li>
    <li>Retrait du consentement au suivi du cycle : Réglages, Cycle menstruel, « Désactiver et effacer ».</li>
    <li>Retrait du consentement au partage des journées : Réglages, Foyer, « Arrêter de partager mes journées ».</li>
    <li>Arrêt du rappel : Réglages, Rappel, « Désactiver ».</li>
    <li>
      Réclamation auprès de la CNIL :
      <a href="https://www.cnil.fr" target="_blank" rel="noopener">cnil.fr</a>.
    </li>
  </ul>
</section>

<style>
  ul {
    margin: 0 0 0.75rem;
    padding-left: 1.2rem;
  }
  li {
    margin-bottom: 0.4rem;
  }
</style>

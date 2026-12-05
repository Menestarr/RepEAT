<script lang="ts">
  /** Résumé « Données et confidentialité » (écran de connexion, Réglages) ; texte complet : #/confidentialite. */
  import { turnstileSiteKey } from '../../cloud/turnstile';
  import { href } from '../router.svelte';
</script>

<details>
  <summary class="small">Données et confidentialité</summary>
  <p class="small muted">
    Sont stockés : votre adresse e-mail et les données de l'app (aliments, recettes, phases, journées, modèles) et, si vous
    le renseignez, votre nom affiché, chez Supabase, dans l'Union européenne. Les membres d'un foyer voient son catalogue et
    les noms affichés, jamais les adresses e-mail ni les données personnelles des autres. Les brouillons et les réglages
    restent sur l'appareil. Vos journées alimentaires sont des données de santé : elles ne servent qu'à la synchronisation,
    ne sont ni analysées ni partagées, et ne sont enregistrées qu'avec votre consentement.
  </p>
  <p class="small muted">
    Base commune des produits : quand vous scannez un code-barres, le produit (nom, marque, valeurs nutritionnelles) entre
    dans une base partagée par tous les comptes, qui sert à la recherche. Elle ne dit jamais qui l'a scanné. Un produit
    que vous saisissez vous-même y est proposé, affiché comme « à vérifier » jusqu'à confirmation par un autre compte.
  </p>
  {#if turnstileSiteKey}
    <p class="small muted">
      La demande de code est protégée par Cloudflare Turnstile (anti-robots) : votre adresse IP lui est transmise.
    </p>
  {/if}
  <p class="small muted">
    « Supprimer mon compte » efface immédiatement le compte, ses données en ligne et celles de cet appareil. Les produits
    de la base commune restent, sans lien avec vous.
  </p>
  <p class="small"><a href={href('/confidentialite')}>Politique de confidentialité complète</a></p>
</details>

<style>
  details {
    margin-top: 1rem;
  }
  summary {
    cursor: pointer;
    min-height: var(--tap);
    display: flex;
    align-items: center;
  }
</style>

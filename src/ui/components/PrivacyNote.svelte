<script lang="ts">
  /** Texte « Données et confidentialité » (écran de connexion, Réglages). */
</script>

<details>
  <summary class="small">Données et confidentialité</summary>
  <p class="small muted">
    Sont stockés : votre adresse e-mail et les données de l'app (aliments, recettes, phases, journées, modèles) et, si vous
    le renseignez, votre nom affiché, chez Supabase, dans l'Union européenne. Les membres d'un foyer voient son catalogue et
    les noms affichés, jamais les adresses e-mail ni les données personnelles des autres. Les brouillons et les réglages
    restent sur l'appareil. Vos journées alimentaires sont des données de santé : elles ne servent qu'à la synchronisation,
    ne sont ni analysées ni partagées.
  </p>
  <p class="small muted">
    Base commune des produits : quand vous scannez un code-barres, le produit (nom, marque, valeurs nutritionnelles) entre
    dans une base partagée par tous les comptes, qui sert à la recherche. Elle ne dit jamais qui l'a scanné. Un produit
    que vous saisissez vous-même y est proposé, affiché comme « à vérifier » jusqu'à confirmation par un autre compte.
  </p>
  <p class="small muted">
    « Supprimer mon compte » efface immédiatement le compte, ses données en ligne et celles de cet appareil. Les produits
    de la base commune restent, sans lien avec vous.
  </p>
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

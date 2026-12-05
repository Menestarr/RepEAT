<script lang="ts">
  /**
   * Consentement explicite aux données de santé (RGPD art. 9.2.a), v1.8 : bloque l'app et la synchronisation
   * tant que la version courante de la politique n'est pas acceptée. États : voir `account.consent`.
   */
  import { acceptPrivacy, checkConsent, deleteAccount, signOut } from '../../cloud/account';
  import { account } from '../../cloud/session.svelte';
  import { confirmAction } from '../confirm.svelte';
  import { href } from '../router.svelte';
  import { attempt, errorText } from '../toast.svelte';

  let agreed = $state(false);
  let busy = $state(false);
  let error = $state('');

  async function run(fn: () => Promise<void>) {
    busy = true;
    error = '';
    try {
      await fn();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  async function removeAccount() {
    const ok = await confirmAction({
      title: 'Supprimer mon compte ?',
      message: 'Le compte, toutes ses données en ligne et celles de cet appareil seront supprimés définitivement.',
      confirmLabel: 'Supprimer',
    });
    if (ok) await attempt(deleteAccount, 'Compte supprimé.');
  }
</script>

<main>
  <header>
    <img src="{import.meta.env.BASE_URL}icon.svg" alt="" width="64" height="64" />
    <h1>RepEAT</h1>
  </header>

  {#if account.consent === 'unknown'}
    <section class="card" aria-busy="true">
      <p class="muted" role="status">Vérification de votre consentement…</p>
    </section>
  {:else if account.consent === 'error'}
    <section class="card">
      <h2>Vérification impossible</h2>
      <p class="small">La vérification de votre consentement a échoué. L'app reste fermée tant qu'elle n'a pas abouti.</p>
      {#if account.consentError}<p class="errors small" role="alert">{account.consentError}</p>{/if}
      <div class="row wrap">
        <button class="primary" disabled={busy} onclick={() => run(checkConsent)}>Réessayer</button>
        <button class="ghost" disabled={busy} onclick={() => attempt(() => signOut(false))}>Se déconnecter</button>
      </div>
    </section>
  {:else}
    <section class="card">
      <h2>Vos données et votre consentement</h2>
      <p class="small">
        RepEAT enregistre votre adresse e-mail et vos données (aliments, recettes, phases, journées, modèles) sur votre
        compte, chez Supabase dans l'Union européenne, pour les sauvegarder et les synchroniser entre vos appareils. Pas de
        publicité, pas de revente, pas d'analyse.
      </p>
      <p class="small">
        <a href={href('/confidentialite')}>Lire la politique de confidentialité complète</a>
      </p>
      <label class="check">
        <input type="checkbox" bind:checked={agreed} />
        <span>
          J'accepte que mes journées alimentaires et mes objectifs, qui sont des données de santé, soient enregistrés sur
          mon compte pour être sauvegardés et synchronisés entre mes appareils.
        </span>
      </label>
      {#if error}<p class="errors" role="alert">{error}</p>{/if}
      <div class="row wrap">
        <button class="primary" disabled={!agreed || busy} onclick={() => run(acceptPrivacy)}>Continuer</button>
      </div>
      <p class="small muted">Sans consentement, l'app ne peut pas fonctionner. Vous pouvez le retirer à tout moment en supprimant votre compte.</p>
      <div class="row wrap">
        <button class="ghost" disabled={busy} onclick={() => attempt(() => signOut(false))}>Se déconnecter</button>
        <button class="ghost danger-text" disabled={busy} onclick={removeAccount}>Supprimer mon compte</button>
      </div>
    </section>
  {/if}
</main>

<style>
  main {
    max-width: 480px;
    margin: 0 auto;
    padding: calc(env(safe-area-inset-top, 0px) + 2rem) 1rem calc(env(safe-area-inset-bottom, 0px) + 2rem);
  }
  header {
    text-align: center;
    margin-bottom: 1.5rem;
  }
  header img {
    border-radius: 16px;
  }
  header h1 {
    margin: 0.5rem 0 0.25rem;
  }
  label.check {
    align-items: flex-start;
    margin: 0.75rem 0;
  }
  label.check input {
    width: 22px;
    height: 22px;
    min-height: 0;
    margin-top: 0.15rem;
    flex: none;
    accent-color: var(--accent);
  }
  label.check span {
    font-size: 0.95rem;
    line-height: 1.4;
  }
  .danger-text {
    color: var(--danger);
  }
</style>

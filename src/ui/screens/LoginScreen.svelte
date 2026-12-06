<script lang="ts">
  /** Écran de connexion obligatoire (SPEC v1.7 §1). */
  import { repos } from '../../data';
  import PrivacyNote from '../components/PrivacyNote.svelte';
  import SignInForm from '../components/SignInForm.svelte';

  /** Données présentes sur l'appareil, et compte auquel elles sont rattachées. */
  let device = $state<{ hasData: boolean; linked: boolean } | null>(null);

  $effect(() => {
    void Promise.all([repos().sync.hasData(), repos().sync.status()]).then(([hasData, s]) => {
      device = { hasData, linked: s.userId !== null };
    });
  });
</script>

<main>
  <header>
    <img src="{import.meta.env.BASE_URL}icon.svg" alt="" width="64" height="64" />
    <h1>RepEAT</h1>
    <p class="muted">Compose tes repas en kcal, pèse au gramme.</p>
  </header>

  <section class="card">
    <h2>Connexion</h2>
    <p class="small muted">
      Pas de mot de passe : un code arrive par e-mail. Vos données sont sauvegardées sur le compte et synchronisées entre vos
      appareils ; une fois connecté, l'app fonctionne aussi hors ligne.
    </p>
    {#if device?.hasData}
      <p class="small note" role="status">
        {#if device.linked}
          Cet appareil contient les données d'un compte : reconnectez-vous avec la même adresse pour les retrouver.
        {:else}
          Les données déjà présentes sur cet appareil seront rattachées au compte et sauvegardées en ligne.
        {/if}
      </p>
    {/if}
    <SignInForm />
    <PrivacyNote />
  </section>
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
  .note {
    padding: 0.6rem 0.8rem;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
  }
</style>

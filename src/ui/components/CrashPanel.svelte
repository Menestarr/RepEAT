<script lang="ts">
  /**
   * Erreur d'affichage attrapée par un <svelte:boundary> (SPEC v1.22.1) : message exact, version et navigateur à
   * transmettre, plutôt qu'une page blanche. Réparer : service worker et caches retirés (public/boot-guard.js).
   */
  let { error, reset }: { error: unknown; reset: () => void } = $props();

  const detail = $derived(
    [
      window.repeatBoot?.describe(error) ?? (error instanceof Error ? `${error.name}: ${error.message}` : String(error)),
      `RepEAT ${__APP_VERSION__} · ${navigator.userAgent}`,
    ].join('\n'),
  );
  let repairing = $state(false);

  function repair() {
    repairing = true;
    if (window.repeatBoot) void window.repeatBoot.repair();
    else location.reload();
  }
</script>

<section class="card crash" role="alert">
  <h2>Cet écran ne peut pas s’afficher</h2>
  <p class="small">
    Tes données restent enregistrées. Réessaie ou recharge ; si l’erreur revient, répare l’app (connexion requise) : elle
    se télécharge de nouveau, sans rien effacer. Le message ci-dessous aide à corriger le problème.
  </p>
  <pre>{detail}</pre>
  <div class="row">
    <button class="primary" onclick={reset}>Réessayer</button>
    <button class="ghost" onclick={() => location.reload()}>Recharger</button>
    <button class="ghost" disabled={repairing} onclick={repair}>{repairing ? 'Réparation…' : 'Réparer l’app'}</button>
  </div>
</section>

<style>
  .crash {
    margin-top: calc(env(safe-area-inset-top, 0px) + 1rem);
  }
  pre {
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 0.8rem;
    padding: 0.75rem;
    border-radius: 8px;
    background: color-mix(in srgb, currentColor 10%, transparent);
    user-select: text;
    -webkit-user-select: text;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
</style>

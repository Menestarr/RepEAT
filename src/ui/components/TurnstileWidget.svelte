<script lang="ts">
  /**
   * Widget Cloudflare Turnstile (v1.8). Le jeton est à usage unique : l'appelant appelle `reset()` après
   * chaque envoi, réussi ou non. Monté seulement quand la clé de site est configurée.
   */
  import { loadTurnstile, type TurnstileApi } from '../../cloud/turnstile';

  let { siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void } = $props();

  let container = $state<HTMLElement>();
  let api: TurnstileApi | null = null;
  let widgetId: string | null = null;
  let error = $state('');
  let attempt = $state(0);

  $effect(() => {
    void attempt;
    const el = container;
    if (!el) return;
    let cancelled = false;
    onToken(null);
    error = '';
    loadTurnstile().then(
      (t) => {
        if (cancelled) return;
        api = t;
        widgetId = t.render(el, {
          sitekey: siteKey,
          language: 'fr',
          theme: 'auto',
          appearance: 'interaction-only',
          callback: (token) => onToken(token),
          'expired-callback': () => {
            onToken(null);
            reset();
          },
          'error-callback': (code) => {
            onToken(null);
            error = `Vérification anti-robots impossible${code ? ` (${code})` : ''}. Réessayez.`;
          },
        });
      },
      (e: unknown) => {
        if (!cancelled) error = e instanceof Error ? e.message : String(e);
      },
    );
    return () => {
      cancelled = true;
      if (api && widgetId !== null) {
        try {
          api.remove(widgetId);
        } catch {
          // Widget déjà retiré.
        }
      }
      widgetId = null;
    };
  });

  /** Nouveau jeton demandé : à appeler après chaque envoi du code. */
  export function reset(): void {
    onToken(null);
    if (api && widgetId !== null) {
      error = '';
      api.reset(widgetId);
    }
  }
</script>

<div class="captcha">
  <div bind:this={container}></div>
  {#if error}
    <p class="small errors" role="alert">{error}</p>
    <button type="button" class="ghost" onclick={() => attempt++}>Réessayer la vérification</button>
  {/if}
</div>

<style>
  .captcha {
    margin-bottom: 0.75rem;
  }
</style>

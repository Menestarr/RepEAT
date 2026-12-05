<script lang="ts">
  /** Nom affiché aux membres du foyer (SPEC v1.6 §3.3), enregistré à la validation. */
  import { loadDisplayName, saveDisplayName } from '../../cloud/household';
  import { attempt, errorText } from '../toast.svelte';

  let saved = $state<string | null>(null);
  let name = $state('');
  let loaded = $state(false);
  let error = $state('');
  let busy = $state(false);

  $effect(() => {
    loadDisplayName()
      .then((n) => {
        saved = n;
        name = n ?? '';
        loaded = true;
      })
      .catch((e: unknown) => (error = errorText(e)));
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    const value = name.trim();
    const ok = await attempt(async () => (await saveDisplayName(value), true), value ? 'Nom enregistré.' : 'Nom effacé.');
    if (ok) {
      saved = value || null;
      name = value;
    }
    busy = false;
  }
</script>

<form onsubmit={submit}>
  <div class="field">
    <label for="display-name">Nom affiché</label>
    <div class="row">
      <input id="display-name" maxlength="40" autocomplete="nickname" disabled={!loaded} bind:value={name} />
      <button type="submit" disabled={busy || !loaded || name.trim() === (saved ?? '')}>Enregistrer</button>
    </div>
    <p class="small muted hint">Vu par les membres de votre foyer, jamais votre adresse e-mail.</p>
    {#if error}<p class="small load-error" role="alert">{error}</p>{/if}
  </div>
</form>

<style>
  .hint {
    margin: 0.3rem 0 0;
  }
  .load-error {
    color: var(--danger);
    margin: 0.3rem 0 0;
  }
</style>

<script lang="ts">
  /** Rejoindre un foyer avec un code d'invitation (SPEC v1.6 §3.3). */
  import { isCompleteInviteCode } from '../../cloud/inviteCode';
  import { errorText } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';

  let { open, onjoin, onclose }: { open: boolean; onjoin: (code: string) => Promise<void>; onclose: () => void } = $props();

  let code = $state('');
  let busy = $state(false);
  let error = $state('');

  $effect(() => {
    if (open) {
      code = '';
      error = '';
    }
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      await onjoin(code);
      onclose();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<BottomSheet {open} title="Rejoindre un foyer" {onclose}>
  <form onsubmit={submit}>
    <p class="warning">
      Les aliments et recettes de cet appareil seront partagés avec les membres du foyer. Vos phases, journées et modèles
      restent personnels.
    </p>
    <div class="field">
      <label for="join-code">Code d'invitation</label>
      <input
        id="join-code"
        class="code"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        maxlength="20"
        placeholder="XXXXX-XXXXX"
        required
        bind:value={code}
      />
    </div>
    {#if error}<p class="errors" role="alert">{error}</p>{/if}
    <div class="actions">
      <button type="button" onclick={onclose}>Annuler</button>
      <button class="primary" type="submit" disabled={busy || !isCompleteInviteCode(code)}>Rejoindre</button>
    </div>
  </form>
</BottomSheet>

<style>
  .warning {
    margin: 0 0 1rem;
    padding: 0.75rem 0.9rem;
    border-radius: var(--radius-sm);
    background: var(--warn-soft);
    line-height: 1.4;
  }
  .code {
    font-family: ui-monospace, 'SF Mono', Menlo, monospace;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin-top: 1rem;
  }
  .actions button {
    min-height: 50px;
  }
</style>

<script lang="ts">
  import { confirmState, settleConfirm } from '../confirm.svelte';
  import BottomSheet from './BottomSheet.svelte';

  const c = $derived(confirmState.current);
</script>

<BottomSheet open={!!c} title={c?.title ?? ''} onclose={() => settleConfirm(false)}>
  {#if c}
    <p class="warning" role="alert"><span aria-hidden="true">⚠️</span> {c.message}</p>
    <div class="actions">
      <button onclick={() => settleConfirm(false)}>Annuler</button>
      <button class="danger-fill" onclick={() => settleConfirm(true)}>{c.confirmLabel}</button>
    </div>
  {/if}
</BottomSheet>

<style>
  .warning {
    margin: 0 0 1.25rem;
    padding: 0.75rem 0.9rem;
    border-radius: var(--radius-sm);
    background: var(--warn-soft);
    color: var(--text);
    line-height: 1.4;
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
  }
  .actions button {
    min-height: 50px;
  }
  .danger-fill {
    background: var(--danger);
    border-color: var(--danger);
    color: var(--bg); /* contraste en clair (#b3261e) et en sombre (#ff8a80) */
  }
</style>

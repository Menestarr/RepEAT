<script lang="ts">
  /** Saisie d'un nom de 1 à 40 caractères dans une feuille (création ou renommage du foyer). */
  import type { Snippet } from 'svelte';
  import BottomSheet from './BottomSheet.svelte';

  const MAX = 40;

  let {
    open,
    title,
    label,
    submitLabel,
    initial = '',
    onsubmit,
    onclose,
    children,
  }: {
    open: boolean;
    title: string;
    label: string;
    submitLabel: string;
    initial?: string;
    /** Résout à true si l'action a réussi (la feuille se ferme alors). */
    onsubmit: (name: string) => Promise<boolean>;
    onclose: () => void;
    children?: Snippet;
  } = $props();

  let name = $state('');
  let busy = $state(false);

  $effect(() => {
    if (open) name = initial;
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    try {
      if (await onsubmit(name.trim())) onclose();
    } finally {
      busy = false;
    }
  }
</script>

<BottomSheet {open} {title} {onclose}>
  <form onsubmit={submit}>
    {@render children?.()}
    <div class="field">
      <label for="name-sheet-input">{label}</label>
      <input id="name-sheet-input" maxlength={MAX} autocomplete="off" required bind:value={name} />
    </div>
    <div class="actions">
      <button type="button" onclick={onclose}>Annuler</button>
      <button class="primary" type="submit" disabled={busy || !name.trim()}>{submitLabel}</button>
    </div>
  </form>
</BottomSheet>

<style>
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

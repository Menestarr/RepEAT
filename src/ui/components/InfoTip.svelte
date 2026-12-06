<script lang="ts">
  /** Bouton ⓘ (SPEC v1.12 §3) : l'explication s'ouvre dans une feuille au lieu d'un paragraphe permanent. */
  import type { Snippet } from 'svelte';
  import BottomSheet from './BottomSheet.svelte';

  let { title, children }: { title: string; children: Snippet } = $props();
  let open = $state(false);
</script>

<button type="button" class="info" aria-label="En savoir plus : {title}" onclick={() => (open = true)}>ⓘ</button>
<BottomSheet {open} {title} onclose={() => (open = false)}>
  <div class="body">{@render children()}</div>
</BottomSheet>

<style>
  .info {
    width: var(--tap);
    padding: 0;
    /* Cible de 44 px sans agrandir la ligne qui l'accueille. */
    margin: -8px -6px;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font-size: 1.1rem;
    font-weight: 600;
    vertical-align: middle;
  }
  .body {
    padding-bottom: 0.5rem;
  }
  .body :global(p) {
    margin: 0 0 0.75rem;
  }
</style>

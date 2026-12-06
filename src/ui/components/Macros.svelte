<script lang="ts">
  /** Macros d'une portion en ligne (SPEC v1.13 §2) : « 🥩 32 · 🍚 40 · 🥑 12 g ». Emojis décoratifs, noms lus par les lecteurs d'écran. */
  import { fmtInt } from '../../domain/format';
  import { MACROS, type MacroKey } from '../categoryStyle';

  let { values, fmt = fmtInt }: { values: Partial<Record<MacroKey, number>>; fmt?: (n: number) => string } = $props();

  const shown = $derived(MACROS.filter((m) => values[m.key] !== undefined));
</script>

<span class="macros num">
  {#each shown as m, i (m.key)}
    <span class="m"><span aria-hidden="true">{m.emoji}</span> {fmt(values[m.key]!)}{i === shown.length - 1 ? ' g' : ''}<span class="sr-only"> {i === shown.length - 1 ? '' : 'g '}de {m.label}</span></span>
  {/each}
</span>

<style>
  .macros {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0 0.55rem;
  }
  .m {
    white-space: nowrap;
  }
</style>

<script lang="ts">
  /**
   * Quantités à peser pour N blocs, arrondies au pas de leur unité (SPEC v1.1 §5),
   * avec l'écart d'arrondi par ingrédient et le signalement « arrondi fort ».
   * `compact` (feuille de détail du Jour, SPEC v1.4 §1) : quantité et équivalence seules.
   * `fixed` (v1.14 §5) : cuisson et assaisonnement, quantités indicatives par portion, non pesées.
   * `onedit` (v1.16) : la quantité d'une ligne principale devient un bouton qui ouvre sa saisie.
   * `locked` (v1.22) : quantité saisie, figée quand les kcal changent (étiquette « saisi »).
   */
  import { formatAmount, hintFor } from '../../domain/amountFormat';
  import type { PortionLine } from '../../domain/calc';
  import { fmtSigned } from '../../domain/format';

  let {
    lines,
    fixed = [],
    big = false,
    compact = false,
    disabled = false,
    onedit,
  }: {
    lines: (PortionLine & { swapped?: boolean; locked?: boolean })[];
    fixed?: PortionLine[];
    big?: boolean;
    compact?: boolean;
    disabled?: boolean;
    onedit?: (index: number) => void;
  } = $props();
</script>

<table class={['data', { big, compact }]}>
  <tbody>
    {#each lines as l, i (i)}
      {const hint = $derived(hintFor([l.rounded], l.snapshot))}
      {const delta = $derived(compact ? 0 : Math.round(l.delta_kcal))}
      <tr class={{ strong: l.strong }}>
        <td>
          {l.name}
          {#if l.swapped}<span class="badge accent">remplacé</span>{/if}
          {#if l.locked}<span class="badge">saisi</span>{/if}
          {#if l.strong && !compact}<span class="badge warn">arrondi fort</span>{/if}
        </td>
        <td class="r num">
          {#if onedit}
            <button class="qty" {disabled} aria-label="Modifier la quantité de {l.name}" onclick={() => onedit(i)}>
              <strong>{formatAmount(l.rounded, l.snapshot)}</strong>
            </button>
          {:else}
            <strong>{formatAmount(l.rounded, l.snapshot)}</strong>
          {/if}
          {#if hint || delta !== 0}
            <span class="muted small">
              ({[hint, delta !== 0 ? `${fmtSigned(l.delta_kcal)} kcal` : null].filter(Boolean).join(', ')})
            </span>
          {/if}
        </td>
      </tr>
    {/each}
    {#if fixed.length > 0}
      <tr class="fixed-head">
        <th colspan="2" scope="rowgroup">Cuisson et assaisonnement <span class="muted small">· par portion, non pesé</span></th>
      </tr>
      {#each fixed as l, i (i)}
        <tr class="fixed">
          <td>{l.name}</td>
          <td class="r num">{formatAmount(l.rounded, l.snapshot)}</td>
        </tr>
      {/each}
    {/if}
  </tbody>
</table>

<style>
  .big td {
    font-size: 1.2rem;
    padding: 0.55rem 0.3rem;
  }
  .big strong {
    font-size: 1.45rem;
  }
  .compact td {
    padding: 0.4rem 0.2rem;
  }
  tr.strong td {
    color: var(--warn);
  }
  .fixed-head th {
    text-align: left;
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--muted);
    padding-top: 0.75rem;
  }
  tr.fixed td {
    color: var(--muted);
  }
  .qty {
    padding: 0 0.3rem;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
  }
</style>

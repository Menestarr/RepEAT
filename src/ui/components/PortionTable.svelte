<script lang="ts">
  /**
   * Quantités à peser pour N blocs, arrondies au pas de leur unité (SPEC v1.1 §5),
   * avec l'écart d'arrondi par ingrédient et le signalement « arrondi fort ».
   * `compact` (feuille de détail du Jour, SPEC v1.3 §10) : quantité et équivalence seules.
   */
  import { formatAmount, hintFor } from '../../domain/amountFormat';
  import type { PortionLine } from '../../domain/calc';
  import { fmtSigned } from '../../domain/format';

  let { lines, big = false, compact = false }: { lines: PortionLine[]; big?: boolean; compact?: boolean } = $props();
</script>

<table class="data" class:big class:compact>
  <tbody>
    {#each lines as l, i (i)}
      {@const hint = hintFor([l.rounded], l.snapshot)}
      {@const delta = compact ? 0 : Math.round(l.delta_kcal)}
      <tr class:strong={l.strong}>
        <td>
          {l.name}
          {#if l.strong && !compact}<span class="badge warn">arrondi fort</span>{/if}
        </td>
        <td class="r num">
          <strong>{formatAmount(l.rounded, l.snapshot)}</strong>
          {#if hint || delta !== 0}
            <span class="muted small">
              ({[hint, delta !== 0 ? `${fmtSigned(l.delta_kcal)} kcal` : null].filter(Boolean).join(', ')})
            </span>
          {/if}
        </td>
      </tr>
    {/each}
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
</style>

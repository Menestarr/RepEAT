<script lang="ts">
  /**
   * En-tête de la journée (SPEC v1.3 §2) : un chiffre héros (kcal restantes) dans un
   * anneau de progression, puis la répartition P/G/L. Les blocs restent visibles, en petit.
   * Avec une cible de protéines (SPEC v1.5 §1) ou de lipides (SPEC v1.9 §3), la ligne correspondante indique le reste.
   */
  import type { DaySummary } from '../../domain/calc';
  import { fmtBlocks, fmtInt, fmtSigned } from '../../domain/format';
  import { KCAL_PER_G } from '../../domain/macroTarget';

  let { summary, phaseName, protTarget, fatTarget }: { summary: DaySummary; phaseName?: string; protTarget?: number; fatTarget?: number } = $props();

  /** Cible de protéines ou de lipides tenue à ± PROT_OK_G près : affichée en vert. */
  const PROT_OK_G = 5;

  const R = 52;
  const C = 2 * Math.PI * R;
  const ratio = $derived(summary.target_kcal > 0 ? summary.total_kcal / summary.target_kcal : 0);
  const over = $derived(summary.remaining_kcal < 0);
  const dash = $derived(Math.min(1, ratio) * C);

  const macroKcal = $derived({
    prot: summary.macros.prot * KCAL_PER_G.prot,
    carb: summary.macros.carb * KCAL_PER_G.carb,
    fat: summary.macros.fat * KCAL_PER_G.fat,
  });
  const macroTotal = $derived(macroKcal.prot + macroKcal.carb + macroKcal.fat);
  const pct = (k: number) => (macroTotal > 0 ? (k / macroTotal) * 100 : 0);
</script>

<section class="hero card" class:done={summary.done} class:over aria-live="polite">
  <div class="ring">
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="track" cx="60" cy="60" r={R} />
      <circle class="fill" cx="60" cy="60" r={R} stroke-dasharray="{dash} {C}" transform="rotate(-90 60 60)" />
    </svg>
    <div class="center">
      {#if summary.done}
        <strong class="big">Pile</strong>
        <span class="small">objectif atteint</span>
      {:else if over}
        <strong class="big num">+{fmtInt(-summary.remaining_kcal)}</strong>
        <span class="small">kcal en trop</span>
      {:else}
        <strong class="big num">{fmtInt(summary.remaining_kcal)}</strong>
        <span class="small">kcal restantes</span>
      {/if}
    </div>
  </div>

  <div class="side">
    <p class="eaten num">
      <strong>{fmtInt(summary.total_kcal)}</strong>
      <span class="muted">/ {fmtInt(summary.target_kcal)} kcal</span>
    </p>
    <p class="small muted num blocks">
      {fmtBlocks(summary.total_blocks)} / {fmtBlocks(summary.target_blocks)} blocs
      {#if Math.round(summary.delta_kcal) !== 0}· arrondis {fmtSigned(summary.delta_kcal)} kcal{/if}
    </p>

    <div class="bar" aria-hidden="true">
      {#if macroTotal > 0}
        <span style="width: {pct(macroKcal.prot)}%; background: var(--c-prot)"></span>
        <span style="width: {pct(macroKcal.carb)}%; background: var(--c-carb)"></span>
        <span style="width: {pct(macroKcal.fat)}%; background: var(--c-fat)"></span>
      {/if}
    </div>
    <ul class="legend num">
      {#if protTarget !== undefined}
        {@const protLeft = Math.round(protTarget - summary.macros.prot)}
        <li class:ok={Math.abs(protLeft) <= PROT_OK_G}>
          <i style="background: var(--c-prot)"></i><b>P {fmtInt(summary.macros.prot)} / {fmtInt(protTarget)} g</b>
          {protLeft > 0 ? `encore ${fmtInt(protLeft)} g` : protLeft < 0 ? `+${fmtInt(-protLeft)} g` : 'pile'}
        </li>
      {:else}
        <li><i style="background: var(--c-prot)"></i><b>{fmtInt(summary.macros.prot)} g</b> protéines</li>
      {/if}
      <li><i style="background: var(--c-carb)"></i><b>{fmtInt(summary.macros.carb)} g</b> glucides</li>
      {#if fatTarget !== undefined}
        {@const fatLeft = Math.round(fatTarget - summary.macros.fat)}
        <li class:ok={Math.abs(fatLeft) <= PROT_OK_G}>
          <i style="background: var(--c-fat)"></i><b>L {fmtInt(summary.macros.fat)} / {fmtInt(fatTarget)} g</b>
          {fatLeft > 0 ? `encore ${fmtInt(fatLeft)} g` : fatLeft < 0 ? `+${fmtInt(-fatLeft)} g` : 'pile'}
        </li>
      {:else}
        <li><i style="background: var(--c-fat)"></i><b>{fmtInt(summary.macros.fat)} g</b> lipides</li>
      {/if}
    </ul>
    {#if phaseName}<span class="phase">{phaseName}</span>{/if}
  </div>
</section>

<style>
  .hero {
    display: flex;
    align-items: center;
    gap: 1.1rem;
    padding: 1.1rem 1.1rem 1rem;
  }
  .ring {
    position: relative;
    width: 132px;
    height: 132px;
    flex: none;
  }
  .ring svg {
    width: 100%;
    height: 100%;
  }
  circle {
    fill: none;
    stroke-width: 11;
  }
  .track {
    stroke: var(--surface-2);
  }
  .fill {
    stroke: var(--accent);
    stroke-linecap: round;
    transition: stroke-dasharray 0.35s ease;
  }
  .done .fill {
    stroke: var(--ok);
  }
  .over .fill {
    stroke: var(--danger);
  }
  .center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    line-height: 1.1;
  }
  .big {
    font-family: var(--font-display);
    font-size: 1.85rem;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .done .big {
    color: var(--ok);
  }
  .over .big {
    color: var(--danger);
  }
  .center .small {
    color: var(--muted);
  }
  .side {
    flex: 1;
    min-width: 0;
  }
  .eaten {
    margin: 0;
    font-size: 1.05rem;
  }
  .eaten strong {
    font-family: var(--font-display);
    font-size: 1.35rem;
  }
  .blocks {
    margin: 0.1rem 0 0.6rem;
  }
  .bar {
    display: flex;
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--surface-2);
    gap: 2px;
  }
  .bar span {
    display: block;
    height: 100%;
    transition: width 0.35s ease;
  }
  .legend {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
    font-size: 0.85rem;
    color: var(--muted);
    display: grid;
    gap: 0.1rem;
  }
  .legend b {
    color: var(--text);
  }
  .legend .ok,
  .legend .ok b {
    color: var(--ok);
  }
  .legend i {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    margin-right: 0.4rem;
    vertical-align: 1px;
  }
  .phase {
    display: inline-block;
    margin-top: 0.5rem;
    font-size: 0.75rem;
    font-weight: 700;
    padding: 0.1rem 0.55rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  @media (max-width: 360px) {
    .hero {
      flex-direction: column;
      align-items: stretch;
    }
    .ring {
      margin: 0 auto;
    }
  }
</style>

<script lang="ts">
  /**
   * En-tête de la journée (SPEC v1.3 §2) : un chiffre héros (kcal restantes) dans un
   * anneau de progression, puis la répartition P/G/L. Les blocs restent visibles, en petit.
   * Avec une cible de protéines (SPEC v1.5 §1) ou de lipides (SPEC v1.10 §3), ou de glucides calculée (§5 bis), la ligne correspondante indique le reste.
   * v1.12 : trois mini-anneaux (🥩 🍚 🥑) remplacent la barre ; rempli = valeur / cible, ou part des kcal sans cible.
   */
  import type { DaySummary } from '../../domain/calc';
  import { fmtBlocks, fmtInt, fmtSigned } from '../../domain/format';
  import { KCAL_PER_G } from '../../domain/macroTarget';
  import { MACROS, phaseEmoji, type MacroKey } from '../categoryStyle';

  let { summary, phaseName, protTarget, fatTarget, carbTarget }: { summary: DaySummary; phaseName?: string; protTarget?: number; fatTarget?: number; carbTarget?: number } = $props();

  /** Cible de macro (protéines, glucides, lipides) tenue à ± MACRO_OK_G près : affichée en vert. */
  const MACRO_OK_G = 5;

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
  const targets = $derived<Record<MacroKey, number | undefined>>({ prot: protTarget, carb: carbTarget, fat: fatTarget });

  const r = 19;
  const c = 2 * Math.PI * r;
  /** Remplissage d'un mini-anneau, entre 0 et 1. */
  function fillOf(k: MacroKey): number {
    const t = targets[k];
    if (t !== undefined) return t > 0 ? Math.min(1, summary.macros[k] / t) : 0;
    return macroTotal > 0 ? macroKcal[k] / macroTotal : 0;
  }
  function leftText(k: MacroKey): string {
    const t = targets[k];
    if (t === undefined) return '';
    const left = Math.round(t - summary.macros[k]);
    return left > 0 ? `encore ${fmtInt(left)} g` : left < 0 ? `${fmtInt(-left)} g de trop` : 'pile';
  }
</script>

<section class="hero card" class:done={summary.done} class:over aria-live="polite">
  <div class="ring">
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="track" cx="60" cy="60" r={R} />
      <circle class="fill" cx="60" cy="60" r={R} stroke-dasharray="{dash} {C}" transform="rotate(-90 60 60)" />
    </svg>
    <div class="center">
      {#if summary.done}
        <strong class="big"><span aria-hidden="true">🎯</span> Pile</strong>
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

    <ul class="minis num">
      {#each MACROS as m (m.key)}
        {@const t = targets[m.key]}
        {@const v = summary.macros[m.key]}
        {@const ok = t !== undefined && Math.abs(t - v) <= MACRO_OK_G}
        <li class:ok>
          <span class="mini" style="--c: {m.color}">
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <circle class="mtrack" cx="24" cy="24" r={r} />
              <circle class="mfill" cx="24" cy="24" r={r} stroke-dasharray="{fillOf(m.key) * c} {c}" transform="rotate(-90 24 24)" />
            </svg>
            <span class="memoji" aria-hidden="true">{ok ? '✅' : m.emoji}</span>
          </span>
          <span class="mval"
            ><b>{fmtInt(v)}</b>{#if t !== undefined}<span class="muted">/{fmtInt(t)}</span>{/if} g<span class="sr-only">
              de {m.label}{t !== undefined ? `, ${leftText(m.key)}` : ''}</span
            ></span
          >
        </li>
      {/each}
    </ul>
    {#if phaseName}<span class="phase"><span aria-hidden="true">{phaseEmoji(phaseName)}</span> {phaseName}</span>{/if}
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
    /* Couleur selon l'état : accent, vert atteint, orange dépassé (v1.12). */
    stroke-linecap: round;
    transition: stroke-dasharray 0.35s ease;
  }
  .done .fill {
    stroke: var(--ok);
  }
  .over .fill {
    stroke: var(--warn);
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
    font-weight: 850;
    letter-spacing: -0.02em;
  }
  .done .big {
    color: var(--ok);
  }
  .over .big {
    color: var(--warn);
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
    font-weight: 850;
    font-size: 1.35rem;
  }
  .blocks {
    margin: 0.1rem 0 0.6rem;
  }
  .minis {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.25rem;
    text-align: center;
  }
  .minis li {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
    min-width: 0;
  }
  .mini {
    position: relative;
    width: 46px;
    height: 46px;
  }
  .mini svg {
    width: 100%;
    height: 100%;
  }
  .mtrack,
  .mfill {
    stroke-width: 6;
  }
  .mtrack {
    stroke: color-mix(in srgb, var(--c) 18%, var(--surface));
  }
  .mfill {
    stroke: var(--c);
    stroke-linecap: round;
    transition: stroke-dasharray 0.35s ease;
  }
  .memoji {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 1.05rem;
  }
  .mval {
    font-size: 0.75rem;
    white-space: nowrap;
    color: var(--muted);
  }
  .mval b {
    color: var(--text);
    font-size: 0.85rem;
  }
  .ok .mval,
  .ok .mval b {
    color: var(--ok);
  }
  .phase {
    display: inline-block;
    margin-top: 0.6rem;
    font-size: 0.75rem;
    font-weight: 700;
    padding: 0.1rem 0.55rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  @media (prefers-reduced-motion: reduce) {
    .fill,
    .mfill {
      transition: none;
    }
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

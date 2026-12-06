<script lang="ts">
  /**
   * Bande de la semaine (SPEC v1.12 §4) : lundi à dimanche de la date affichée, une pastille d'état par jour
   * (issue calculée par la page Progrès). Un appui ouvre la journée.
   */
  import { addDays } from '../../domain/dates';
  import type { DayOutcome } from '../../domain/progress';
  import { href } from '../router.svelte';
  import { progressState } from '../progress.svelte';

  let { date, today }: { date: string; today: string } = $props();

  const LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  const TEXT: Record<DayOutcome, string> = {
    success: 'réussie',
    joker: 'sauvée par un joker',
    missed: 'manquée',
    pending: 'en attente',
  };

  const week = $derived.by(() => {
    const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = lundi
    return Array.from({ length: 7 }, (_, i) => addDays(date, i - dow));
  });
  const byDate = $derived(new Map((progressState.progress?.days ?? []).map((d) => [d.date, d.outcome])));

  function label(d: string): string {
    const day = new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    const o = byDate.get(d);
    return o ? `${day}, ${TEXT[o]}` : day;
  }
</script>

<ol class="week" aria-label="Semaine">
  {#each week as d, i (d)}
    {@const o = byDate.get(d)}
    <li>
      <a
        href={href(d === today ? '/jour' : `/jour?date=${d}`)}
        class="day {o ?? ''}"
        class:sel={d === date}
        class:today={d === today}
        aria-current={d === date ? 'date' : undefined}
        aria-label={label(d)}
      >
        <span class="l" aria-hidden="true">{LETTERS[i]}</span>
        <span class="n num" aria-hidden="true">{Number(d.slice(8))}</span>
        <span class="dot" aria-hidden="true">{o === 'joker' ? '🃏' : ''}</span>
      </a>
    </li>
  {/each}
</ol>

<style>
  .week {
    list-style: none;
    margin: 0 0 0.9rem;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 0.25rem;
  }
  .day {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.1rem;
    min-height: 58px;
    padding: 0.35rem 0 0.3rem;
    border-radius: 14px;
    text-decoration: none;
    color: var(--muted);
    border: 2px solid transparent;
  }
  .day:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 1px;
  }
  .l {
    font-size: 0.68rem;
    font-weight: 800;
  }
  .n {
    font-size: 0.95rem;
    font-weight: 800;
    color: var(--text);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    font-size: 0.6rem;
    line-height: 7px;
    display: grid;
    place-items: center;
  }
  .success .dot {
    background: var(--ok);
  }
  .missed .dot {
    background: var(--border);
  }
  .pending .dot {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .today:not(.sel) {
    border-color: var(--accent-soft);
  }
  .sel {
    background: var(--accent);
    color: var(--accent-text);
  }
  .sel .n {
    color: var(--accent-text);
  }
  .sel.success .dot {
    background: var(--accent-text);
  }
  .sel.pending .dot {
    box-shadow: inset 0 0 0 2px var(--accent-text);
  }
</style>

<script lang="ts">
  /**
   * Phase du cycle à la date affichée et repères alimentaires (SPEC v1.9 §4). Affichée seulement si le suivi est activé.
   * Carte compacte ; le détail s'ouvre dans une feuille (SPEC v1.12 §1) : repères en puces, listes longues repliées,
   * antioxydants (toute phase) repliés.
   */
  import { cycleDayAt, type CycleDay } from '../../domain/cycle';
  import { ANTIOXIDANTS, PHASE_ADVICE } from '../../domain/cycleAdvice';
  import { formatDateFr } from '../../domain/dates';
  import { href } from '../router.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import Icon from './Icon.svelte';

  let { date, starts, cycleLength }: { date: string; starts: string[]; cycleLength: number } = $props();

  /** Puces affichées par groupe avant « +N ». */
  const CHIPS = 6;

  let open = $state(false);
  /** Groupes dépliés (titre). */
  let expanded = $state<Record<string, boolean>>({});

  const cd: CycleDay | null = $derived(cycleDayAt(starts, cycleLength, date));
  const advice = $derived(cd?.phase ? PHASE_ADVICE[cd.phase] : null);
</script>

{#if cd && advice}
  <section class="card cycle">
    <button class="head" onclick={() => (open = true)} aria-label="{advice.title}, jour {cd.day} du cycle : aliments conseillés">
      <span class="emoji" aria-hidden="true">{advice.emoji}</span>
      <span class="grow text">
        <span class="title">J{cd.day} · {advice.label}</span>
        <span class="small muted">{advice.groups.map((g) => g.title).join(' · ')}</span>
      </span>
      <Icon name="chevron" size={18} />
    </button>
    {#if cd.status === 'late'}
      <p class="small note">
        Règles prévues le {formatDateFr(cd.next_start)}. Si elles ont commencé,
        <a href={href('/cycle')}>ajoutez la date</a>.
      </p>
    {/if}
  </section>

  <BottomSheet {open} title="{advice.emoji} {advice.title}, J{cd.day}" onclose={() => (open = false)}>
    <ul class="chips hormones" aria-label="État hormonal">
      {#each advice.hormones as h (h)}<li class="chip quiet">{h}</li>{/each}
    </ul>
    {#each advice.groups as g (g.title)}
      {const all = $derived(!!expanded[g.title] || g.items.length <= CHIPS + 1)}
      <section class="group">
        <h3 class="sub-title">
          {g.title}
          {#if g.note}<span class="small muted group-note">{g.note}</span>{/if}
        </h3>
        <ul class="chips">
          {#each all ? g.items : g.items.slice(0, CHIPS) as it (it)}<li class="chip">{it}</li>{/each}
          {#if !all}
            <li>
              <button class="chip more" onclick={() => (expanded[g.title] = true)} aria-label="Afficher les {g.items.length - CHIPS} autres : {g.title}">
                +{g.items.length - CHIPS}
              </button>
            </li>
          {/if}
        </ul>
      </section>
    {/each}
    {#if advice.limit}
      <section class="group">
        <h3 class="sub-title">À limiter</h3>
        <ul class="chips">
          {#each advice.limit as it (it)}<li class="chip warn">{it}</li>{/each}
        </ul>
      </section>
    {/if}
    <details class="antiox">
      <summary>Antioxydants, toute phase</summary>
      <p class="small muted">{ANTIOXIDANTS.benefits}</p>
      {#each ANTIOXIDANTS.groups as g (g.title)}
        <h4 class="small antiox-title">{g.title}</h4>
        <ul class="chips">
          {#each g.items as it (it)}<li class="chip">{it}</li>{/each}
        </ul>
      {/each}
    </details>
    <p class="small muted disclaimer">Repères alimentaires généraux, pas un avis médical.</p>
    <a class="btn" href={href('/cycle')}>Gérer le cycle</a>
  </BottomSheet>
{:else if cd?.status === 'stale'}
  <section class="card cycle">
    <p class="small">
      Cycle : dernières règles saisies le {formatDateFr(cd.start)}.
      <a href={href('/cycle')}>Ajoutez la date des dernières règles</a> pour retrouver les suggestions.
    </p>
  </section>
{/if}

<style>
  .cycle {
    padding: 0.5rem 0.75rem;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    border: 0;
    background: none;
    padding: 0.25rem 0;
    text-align: left;
    color: inherit;
  }
  .emoji {
    font-size: 1.5rem;
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .text .small {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .title {
    font-weight: 700;
  }
  .note {
    margin: 0.25rem 0 0.25rem;
  }
  .group {
    margin-top: 1rem;
  }
  .sub-title {
    margin: 0 0 0.4rem;
    font-size: 0.95rem;
  }
  .group-note {
    margin-left: 0.4rem;
    font-weight: 400;
  }
  .chips {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 30px;
    padding: 0.15rem 0.65rem;
    border-radius: 999px;
    background: var(--surface-2);
    font-size: 0.85rem;
    line-height: 1.35;
  }
  .chip.quiet {
    min-height: 0;
    background: none;
    border: 1px solid var(--surface-2);
    color: var(--muted);
    font-size: 0.75rem;
  }
  .chip.warn {
    background: var(--warn-soft);
    color: var(--warn);
  }
  .chip.more {
    /* Même hauteur que les puces voisines (le style global des boutons impose 44 px). */
    min-height: 30px;
    min-width: 0;
    padding: 0.15rem 0.75rem;
    border: 0;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 700;
  }
  .antiox {
    margin-top: 1.25rem;
  }
  .antiox summary {
    cursor: pointer;
    min-height: var(--tap);
    display: flex;
    align-items: center;
    font-weight: 700;
  }
  .antiox-title {
    margin: 0.6rem 0 0.3rem;
  }
  .disclaimer {
    margin-top: 1rem;
  }
</style>

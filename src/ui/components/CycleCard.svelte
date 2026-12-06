<script lang="ts">
  /**
   * Phase du cycle à la date affichée et repères alimentaires (SPEC v1.9 §4). Affichée seulement si le suivi est activé.
   * Carte compacte ; le détail (toutes les listes, antioxydants) s'ouvre dans une feuille.
   */
  import { cycleDayAt, type CycleDay } from '../../domain/cycle';
  import { ANTIOXIDANTS, PHASE_ADVICE } from '../../domain/cycleAdvice';
  import { formatDateFr } from '../../domain/dates';
  import { href } from '../router.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import Icon from './Icon.svelte';

  let { date, starts, cycleLength }: { date: string; starts: string[]; cycleLength: number } = $props();

  let open = $state(false);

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
    <p class="small muted">{advice.hormones.join(' · ')}</p>
    {#each advice.groups as g (g.title)}
      <h3 class="sub-title">{g.title}</h3>
      {#if g.note}<p class="small muted group-note">{g.note}</p>{/if}
      <p class="items">{g.items.join(', ')}</p>
    {/each}
    {#if advice.limit}
      <h3 class="sub-title">À limiter</h3>
      <p class="items">{advice.limit.join(', ')}</p>
    {/if}
    <h3 class="sub-title">Antioxydants, toute phase</h3>
    <p class="small muted">{ANTIOXIDANTS.benefits}</p>
    {#each ANTIOXIDANTS.groups as g (g.title)}
      <p class="items"><strong>{g.title} :</strong> {g.items.join(', ')}</p>
    {/each}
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
  .sub-title {
    margin: 1rem 0 0.25rem;
    font-size: 1rem;
  }
  .group-note {
    margin: 0 0 0.2rem;
  }
  .items {
    margin: 0 0 0.5rem;
    line-height: 1.45;
  }
  .disclaimer {
    margin-top: 1rem;
  }
</style>

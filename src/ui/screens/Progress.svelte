<script lang="ts">
  /**
   * Progrès (SPEC v1.10 §5, compacté en v1.13 §3) : série et calendrier, résumé de l'objectif (édition dans Phases),
   * succès en grille, détail au toucher.
   */
  import { repos } from '../../data';
  import { ACHIEVEMENT_GROUPS, type AchievementState } from '../../domain/achievements';
  import { addDays, todayLocal } from '../../domain/dates';
  import { fmtInt } from '../../domain/format';
  import { carbTarget } from '../../domain/macroTarget';
  import { DEFAULT_TOLERANCE_KCAL, JOKER_EVERY, MAX_JOKERS, type DayResult } from '../../domain/progress';
  import type { Phase } from '../../domain/types';
  import { activePhase } from '../../domain/versions';
  import { phaseEmoji } from '../categoryStyle';
  import BottomSheet from '../components/BottomSheet.svelte';
  import InfoTip from '../components/InfoTip.svelte';
  import Macros from '../components/Macros.svelte';
  import { confetti } from '../confetti';
  import { href } from '../router.svelte';
  import { markAllSeen, progressState } from '../progress.svelte';
  import { data } from '../store.svelte';

  let phases = $state<Phase[]>([]);
  $effect(() => {
    void data.rev;
    void repos()
      .phases.list()
      .then((p) => (phases = p));
  });

  const today = $derived(todayLocal());
  const progress = $derived(progressState.progress);
  const active = $derived(activePhase(phases, today));
  const carbs = $derived(active ? carbTarget(active.kcal_target, active.prot_target_g, active.fat_target_g) : undefined);

  const byDate = $derived(new Map((progress?.days ?? []).map((d) => [d.date, d])));

  /** 5 semaines, lundi à dimanche, la dernière contenant aujourd'hui. */
  const weeks = $derived.by(() => {
    const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = lundi
    const first = addDays(today, -dow - 28);
    return Array.from({ length: 5 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d)));
  });
  const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

  function dayLabel(date: string): string {
    return new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
  type Kind = 'success' | 'joker' | 'missed' | 'pending' | 'empty';
  function kindOf(date: string): Kind {
    return byDate.get(date)?.outcome ?? 'empty';
  }
  const KIND_TEXT: Record<Kind, string> = {
    success: 'réussie',
    joker: 'joker utilisé',
    missed: 'manquée',
    pending: "aujourd'hui, en attente",
    empty: 'sans suivi',
  };
  function cellLabel(date: string): string {
    const r: DayResult | undefined = byDate.get(date);
    const k = r?.outcome ?? 'empty';
    const text = k === 'empty' && date > today ? 'à venir' : KIND_TEXT[k];
    return `${dayLabel(date)} : ${text}`;
  }

  const earnedCount = $derived(progressState.achievements.filter((a) => a.earned_on !== undefined).length);

  /** Par groupe, les succès obtenus d'abord (ordre de définition conservé dans chaque moitié). */
  const grouped = $derived(
    ACHIEVEMENT_GROUPS.map((g) => {
      const items = progressState.achievements.filter((a) => a.group === g.id);
      return { ...g, items: [...items.filter((a) => a.earned_on), ...items.filter((a) => !a.earned_on)] };
    }).filter((g) => g.items.length > 0),
  );

  // Succès nouveaux : mémorisés à l'ouverture, marqués vus ensuite ; les mentions « Nouveau » restent affichées pendant la visite.
  let fresh = $state<string[]>([]);
  let marked = false;
  $effect(() => {
    if (!progressState.loaded || marked) return;
    marked = true;
    fresh = [...progressState.unseenIds];
    if (fresh.length) confetti();
    void markAllSeen();
  });

  let openId = $state<string | null>(null);
  const opened = $derived<AchievementState | undefined>(progressState.achievements.find((a) => a.id === openId));

  function earnedOn(iso: string): string {
    return new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  function sinceFr(iso: string): string {
    return new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
</script>

<h1>Progrès</h1>

<section class="card" aria-labelledby="h-serie">
  <div class="head">
    <h2 id="h-serie"><span aria-hidden="true">🔥</span> Série</h2>
    <InfoTip title="Série et jokers">
      <p>Valide une journée une fois mangée. Dans la marge de ta cible, elle est réussie et prolonge ta série.</p>
      <p>Tous les {JOKER_EVERY} jours réussis : un joker 🃏 qui sauve la série un jour raté ({MAX_JOKERS} au plus).</p>
    </InfoTip>
  </div>
  {#if !progressState.loaded}
    <p class="muted" role="status">Chargement…</p>
  {:else}
    {#if progress}
      <div class="streak">
        <div class="hero-num">
          <span class="big num">{progress.current}</span>
          <span class="unit">{progress.current > 1 ? 'jours' : 'jour'} de suite</span>
        </div>
        <div class="side">
          <p class="best"><span aria-hidden="true">🏆</span> Record : <strong class="num">{progress.best}</strong></p>
          <p class="jokers" aria-label="Jokers en réserve : {progress.jokers} sur {MAX_JOKERS}">
            {#each Array.from({ length: MAX_JOKERS }, (_, i) => i) as i (i)}
              <span class={['token', { off: i >= progress.jokers }]} aria-hidden="true">🃏</span>
            {/each}
          </p>
          <p class="small muted">
            {#if progress.jokers >= MAX_JOKERS}
              Réserve pleine
            {:else}
              Prochain dans {progress.toNextJoker} réussite{progress.toNextJoker > 1 ? 's' : ''}
            {/if}
          </p>
        </div>
      </div>
    {/if}

    <ul class="cal" aria-label="Cinq dernières semaines">
      <li class="whead" aria-hidden="true">
        {#each WEEKDAYS as w, i (i)}<span>{w}</span>{/each}
      </li>
      {#each weeks as week (week[0])}
        <li class="week">
          <ul>
            {#each week as date (date)}
              {const k = $derived(kindOf(date))}
              <li>
                <a
                  class={['cell', k, { today: date === today }]}
                  href={href(`/jour?date=${date}`)}
                  aria-label={cellLabel(date)}
                  aria-current={date === today ? 'date' : undefined}
                >
                  <span class="n num">{Number(date.slice(8))}</span>
                  {#if k === 'joker'}<span class="mark" aria-hidden="true">🃏</span>{/if}
                </a>
              </li>
            {/each}
          </ul>
        </li>
      {/each}
    </ul>
    <p class="small muted legend" aria-hidden="true">
      <span><i class="dot success"></i>Réussie</span>
      <span><i class="dot joker"></i>Joker</span>
      <span><i class="dot missed"></i>Manquée</span>
      <span><i class="dot pending"></i>En attente</span>
    </p>
  {/if}
</section>

<section class="card objective" aria-labelledby="h-objectif">
  <h2 id="h-objectif" class="sr-only">Objectif</h2>
  {#if active}
    <div class="obj-head">
      <span class="obj-emoji" aria-hidden="true">{phaseEmoji(active.name)}</span>
      <div class="grow">
        <p class="phase-name">{active.name}</p>
        <p class="small muted">depuis le {sinceFr(active.start_date)}</p>
      </div>
      <a class="btn tonal" href={href(`/phases?modifier=${active.id}`)}>Modifier</a>
    </div>
    <p class="obj-line num">
      <span><span aria-hidden="true">🎯</span> <strong>{fmtInt(active.kcal_target)}</strong> kcal</span>
      <span class="muted">± {fmtInt(active.tolerance_kcal ?? DEFAULT_TOLERANCE_KCAL)}</span>
    </p>
    {#if active.prot_target_g !== undefined || active.fat_target_g !== undefined}
      <p class="obj-line small"><Macros values={{ prot: active.prot_target_g, carb: carbs, fat: active.fat_target_g }} /></p>
    {/if}
    <a class="manage small" href={href('/phases')}>Gérer les phases</a>
  {:else}
    <div class="obj-empty">
      <span class="obj-emoji" aria-hidden="true">🎯</span>
      <p class="grow"><strong>Fixe ton objectif</strong></p>
      <a class="btn primary" href={href('/phases')}>Créer</a>
    </div>
  {/if}
</section>

<section aria-labelledby="h-succes">
  <div class="spread succes-head">
    <h2 id="h-succes"><span aria-hidden="true">🏅</span> Succès</h2>
    <span class="badge num">{earnedCount} / {progressState.achievements.length}</span>
  </div>
  {#each grouped as g (g.id)}
    <h3 class="group">{g.label}</h3>
    <ul class="grid">
      {#each g.items as a (a.id)}
        {const earned = $derived(a.earned_on !== undefined)}
        <li>
          <button class={['tile', { locked: !earned }]} onclick={() => (openId = a.id)} aria-label="{a.title}{earned ? ', obtenu' : ', à débloquer'}">
            {#if fresh.includes(a.id)}<span class="new" aria-hidden="true"></span>{/if}
            <span class="emoji" aria-hidden="true">{a.emoji}</span>
            <span class="title">{a.title}</span>
            {#if !earned && a.progress}
              <span class="meter" aria-hidden="true"><span style="width: {Math.min(100, (a.progress.value / a.progress.goal) * 100)}%"></span></span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/each}
</section>

<BottomSheet open={!!opened} title={opened?.title ?? 'Succès'} onclose={() => (openId = null)}>
  {#if opened}
    <div class={['detail', { locked: !opened.earned_on }]}>
      <span class="emoji" aria-hidden="true">{opened.emoji}</span>
      <p>{opened.description}</p>
      {#if opened.earned_on}
        <p class="when">✓ Obtenu le {earnedOn(opened.earned_on)}</p>
      {:else if opened.progress}
        <div
          class="meter big-meter"
          role="progressbar"
          aria-label="{opened.title} : progression"
          aria-valuemin="0"
          aria-valuemax={opened.progress.goal}
          aria-valuenow={opened.progress.value}
        >
          <span style="width: {Math.min(100, (opened.progress.value / opened.progress.goal) * 100)}%"></span>
        </div>
        <p class="small muted num">{opened.progress.value} / {opened.progress.goal}</p>
      {/if}
    </div>
  {/if}
</BottomSheet>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .head h2 {
    margin: 0;
  }
  .streak {
    display: flex;
    align-items: center;
    gap: 1.25rem;
    margin: 0.5rem 0 1rem;
  }
  .hero-num {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 6.5rem;
  }
  .big {
    font-family: var(--font-display);
    font-size: 3.6rem;
    line-height: 1;
    font-weight: 900;
    letter-spacing: -0.02em;
    color: var(--accent);
  }
  .unit {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .side p {
    margin: 0 0 0.25rem;
  }
  .jokers {
    display: flex;
    gap: 0.35rem;
    font-size: 1.5rem;
    line-height: 1;
  }
  .token.off {
    filter: grayscale(1);
    opacity: 0.3;
  }

  .cal,
  .cal ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .cal {
    display: grid;
    gap: 6px;
  }
  .cal > li {
    min-width: 0;
  }
  .cal ul,
  .whead {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 6px;
  }
  .whead span {
    text-align: center;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--muted);
  }
  .cell {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
    min-height: 38px;
    border-radius: 999px;
    font-size: 0.8rem;
    font-weight: 700;
    text-decoration: none;
    color: var(--muted);
    border: 2px solid transparent;
  }
  .cell:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 1px;
  }
  .cell.empty {
    opacity: 0.55;
    font-weight: 600;
  }
  .cell.success {
    background: var(--ok);
    color: var(--bg);
  }
  .cell.joker {
    border-color: var(--ok);
    color: var(--text);
  }
  .cell.joker .n {
    opacity: 0;
  }
  .cell .mark {
    position: absolute;
    font-size: 1rem;
  }
  .cell.missed {
    background: var(--surface-2);
  }
  .cell.pending {
    border-color: var(--accent);
    color: var(--accent);
  }
  .cell.today:not(.pending) {
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.9rem;
    margin: 0.8rem 0 0;
  }
  .dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 999px;
    margin-right: 0.35rem;
    border: 2px solid transparent;
    box-sizing: border-box;
  }
  .dot.success {
    background: var(--ok);
  }
  .dot.joker {
    border-color: var(--ok);
  }
  .dot.missed {
    background: var(--surface-2);
    border-color: var(--border);
  }
  .dot.pending {
    border-color: var(--accent);
  }

  .obj-head,
  .obj-empty {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .obj-head p,
  .obj-empty p {
    margin: 0;
  }
  .obj-emoji {
    flex: none;
    width: 48px;
    height: 48px;
    border-radius: 16px;
    background: var(--accent-soft);
    display: grid;
    place-items: center;
    font-size: 1.6rem;
  }
  .phase-name {
    font-family: var(--font-display);
    font-size: 1.2rem;
    font-weight: 850;
  }
  .obj-line {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    margin: 0.75rem 0 0;
  }
  .obj-line + .obj-line {
    margin-top: 0.3rem;
  }
  .manage {
    display: inline-block;
    margin-top: 0.75rem;
  }

  .succes-head {
    margin: 1.5rem 0 0.25rem;
  }
  .succes-head h2 {
    margin: 0;
  }
  .group {
    margin: 1rem 0 0.5rem;
    color: var(--muted);
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 0.6rem;
  }
  .tile {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 104px;
    padding: 0.7rem 0.4rem 0.6rem;
    flex-direction: column;
    justify-content: flex-start;
    gap: 0.35rem;
    background: var(--surface);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow);
    font-weight: 700;
  }
  .tile .emoji {
    font-size: 2rem;
    line-height: 1;
  }
  .tile .title {
    font-size: 0.78rem;
    line-height: 1.2;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .tile.locked {
    background: var(--surface-2);
    box-shadow: none;
  }
  .locked .emoji {
    filter: grayscale(1);
    opacity: 0.4;
  }
  .tile.locked .title {
    color: var(--muted);
  }
  .new {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: var(--c-prot);
  }
  .meter {
    display: block;
    width: 70%;
    height: 5px;
    margin-top: auto;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--accent);
    border-radius: 999px;
    transition: width 0.35s ease;
  }
  .detail {
    text-align: center;
    padding-bottom: 0.5rem;
  }
  .detail .emoji {
    display: block;
    font-size: 3.5rem;
    margin-bottom: 0.5rem;
  }
  .detail .big-meter {
    width: 100%;
    height: 8px;
    margin: 0.5rem 0 0.35rem;
  }
  .when {
    color: var(--ok);
    font-weight: 700;
  }
  @media (prefers-reduced-motion: reduce) {
    .meter span {
      transition: none;
    }
  }
</style>

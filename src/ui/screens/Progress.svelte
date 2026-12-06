<script lang="ts">
  import { repos } from '../../data';
  import { ACHIEVEMENT_GROUPS } from '../../domain/achievements';
  import { addDays, formatDateFr, todayLocal } from '../../domain/dates';
  import { parseNumber } from '../../domain/format';
  import { DEFAULT_TOLERANCE_KCAL, JOKER_EVERY, MAX_JOKERS, type DayResult } from '../../domain/progress';
  import type { Phase } from '../../domain/types';
  import { carbTarget, validateMacroSplit } from '../../domain/macroTarget';
  import { TOLERANCE_CHOICES, validateFatTarget, validateKcalTarget, validateProtTarget } from '../../domain/validation';
  import { activePhase } from '../../domain/versions';
  import { onDestroy, untrack } from 'svelte';
  import { href } from '../router.svelte';
  import { markAllSeen, progressState } from '../progress.svelte';
  import { data, editing } from '../store.svelte';
  import { attempt } from '../toast.svelte';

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

  // Formulaire de l'objectif : phase active, ou création s'il n'y en a pas.
  type ObjForm = { name: string; target: string; prot: string; fat: string; tol: string };
  const EMPTY_FORM: ObjForm = { name: '', target: '', prot: '', fat: '', tol: String(DEFAULT_TOLERANCE_KCAL) };
  const formOf = (p: Phase | undefined): ObjForm =>
    p
      ? {
          name: p.name,
          target: String(p.kcal_target),
          prot: p.prot_target_g === undefined ? '' : String(p.prot_target_g),
          fat: p.fat_target_g === undefined ? '' : String(p.fat_target_g),
          tol: String(p.tolerance_kcal ?? DEFAULT_TOLERANCE_KCAL),
        }
      : EMPTY_FORM;
  let form = $state<ObjForm>({ ...EMPTY_FORM });
  let tried = $state(false);
  let saving = $state(false);
  let syncedKey: string | null = null;
  let snapshot: ObjForm = EMPTY_FORM;
  const same = (a: ObjForm, b: ObjForm) => (Object.keys(a) as (keyof ObjForm)[]).every((k) => a[k].trim() === b[k].trim());

  const baseline = $derived(formOf(active));
  const dirty = $derived(
    (Object.keys(baseline) as (keyof ObjForm)[]).some((k) => (k === 'name' && active ? false : form[k].trim() !== baseline[k])),
  );

  // Recharge le formulaire quand la phase (id ou updated_at) change, sans écraser une saisie en cours.
  $effect(() => {
    const key = active ? `${active.id}|${active.updated_at}` : 'none';
    const b = baseline;
    untrack(() => {
      if (key === syncedKey) return;
      // Saisie en cours (différente de la dernière version chargée et de la nouvelle) : on la garde.
      if (!same(form, snapshot) && !same(form, b)) return;
      form = { ...b };
      snapshot = b;
      syncedKey = key;
    });
  });
  $effect(() => {
    editing.dirty = dirty;
  });
  onDestroy(() => (editing.dirty = false));

  const target = $derived(parseNumber(form.target));
  const prot = $derived(parseNumber(form.prot));
  const fat = $derived(parseNumber(form.fat));
  /** Glucides calculés (SPEC v1.10 §5 bis) : définis si protéines et lipides sont valides et tiennent dans les kcal. */
  const carbs = $derived(
    target !== null && prot !== null && fat !== null && validateProtTarget(prot) === null && validateFatTarget(fat) === null && !validateMacroSplit(target, prot, fat)
      ? carbTarget(target, prot, fat)
      : undefined,
  );
  const errors = $derived(
    [
      !active && !form.name.trim() ? 'Le nom est requis.' : null,
      target === null ? 'La cible est requise.' : validateKcalTarget(target),
      prot !== null ? validateProtTarget(prot) : form.prot.trim() ? 'La cible de protéines doit être un nombre.' : null,
      fat !== null ? validateFatTarget(fat) : form.fat.trim() ? 'La cible de lipides doit être un nombre.' : null,
      target !== null && validateKcalTarget(target) === null && (prot ?? 0) >= 0 && (fat ?? 0) >= 0 ? validateMacroSplit(target, prot ?? undefined, fat ?? undefined) : null,
    ].filter((e): e is string => !!e),
  );

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (errors.length || target === null || saving) return;
    saving = true;
    // prot_target_g / fat_target_g à undefined : retire la cible.
    const common = { kcal_target: target, prot_target_g: prot ?? undefined, fat_target_g: fat ?? undefined, tolerance_kcal: Number(form.tol) };
    const a = active;
    const ok = a
      ? await attempt(() => repos().phases.update(a.id, common), 'Objectif enregistré.')
      : await attempt(() => repos().phases.create({ name: form.name.trim(), start_date: todayLocal(), ...common }), 'Objectif enregistré.');
    saving = false;
    if (ok) {
      tried = false;
      editing.dirty = false;
    }
  }

  const hasStarted = $derived(progress?.start !== undefined);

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
  function dayNumber(date: string): number {
    return Number(date.slice(8));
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

  // Succès nouveaux : mémorisés à l'ouverture, marqués vus ensuite ; les mentions « Nouveau » restent affichées pendant la visite.
  let fresh = $state<string[]>([]);
  let marked = false;
  $effect(() => {
    if (!progressState.loaded || marked) return;
    marked = true;
    fresh = [...progressState.unseenIds];
    void markAllSeen();
  });

  function earnedOn(iso: string): string {
    return new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
</script>

<h1>Progrès</h1>

<section class="card" aria-labelledby="h-serie">
  <h2 id="h-serie">Série</h2>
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
          <p class="small muted best">Meilleure série : <strong class="num">{progress.best}</strong> {progress.best > 1 ? 'jours' : 'jour'}</p>
          <p class="jokers" aria-label="Jokers en réserve : {progress.jokers} sur {MAX_JOKERS}">
            {#each Array.from({ length: MAX_JOKERS }, (_, i) => i) as i (i)}
              <span class="token" class:off={i >= progress.jokers} aria-hidden="true">🃏</span>
            {/each}
          </p>
          <p class="small muted">
            {#if progress.jokers >= MAX_JOKERS}
              Réserve pleine
            {:else}
              Encore {progress.toNextJoker} {progress.toNextJoker > 1 ? 'journées réussies' : 'journée réussie'} pour un joker
            {/if}
          </p>
        </div>
      </div>
    {/if}

    {#if !hasStarted}
      <p class="intro">
        Valide une journée une fois mangée, après y avoir reporté ce que tu as vraiment mangé : dans la marge de ta cible, elle
        est réussie et lance ta série. Tous les {JOKER_EVERY} jours réussis, tu gagnes un joker qui sauve la série un jour raté.
      </p>
    {/if}

    <ul class="cal" aria-label="Cinq dernières semaines">
      <li class="head" aria-hidden="true">
        {#each WEEKDAYS as w, i (i)}<span>{w}</span>{/each}
      </li>
      {#each weeks as week (week[0])}
        <li class="week">
          <ul>
            {#each week as date (date)}
              {@const k = kindOf(date)}
              <li>
                <a
                  class="cell {k}"
                  class:today={date === today}
                  href={href(`/jour?date=${date}`)}
                  aria-label={cellLabel(date)}
                  aria-current={date === today ? 'date' : undefined}
                >
                  <span class="n num">{dayNumber(date)}</span>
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

<section class="card" aria-labelledby="h-objectif">
  <h2 id="h-objectif">Objectif</h2>
  {#if active}
    <p class="phase-name">{active.name}</p>
    <p class="small muted since">Depuis le {formatDateFr(active.start_date)}</p>
  {:else}
    <p>Fixe ton objectif pour savoir si une journée est réussie : une cible de kcal, des protéines et des lipides si tu veux.</p>
  {/if}
  <form onsubmit={submit} novalidate>
    {#if !active}
      <div class="field">
        <label for="onom">Nom</label>
        <input id="onom" bind:value={form.name} placeholder="Sèche, maintien…" autocomplete="off" />
      </div>
    {/if}
    <div class="grid2">
      <div class="field">
        <label for="otarget">Cible (kcal)</label>
        <input id="otarget" inputmode="numeric" bind:value={form.target} placeholder="Multiple de 50" />
      </div>
      <div class="field">
        <label for="otol">Marge de réussite</label>
        <select id="otol" bind:value={form.tol}>
          {#each TOLERANCE_CHOICES as t (t)}<option value={String(t)}>± {t} kcal</option>{/each}
        </select>
      </div>
      <div class="field">
        <label for="oprot">Protéines (g/jour)</label>
        <input id="oprot" inputmode="numeric" bind:value={form.prot} placeholder="Facultatif" />
      </div>
      <div class="field">
        <label for="ofat">Lipides (g/jour)</label>
        <input id="ofat" inputmode="numeric" bind:value={form.fat} placeholder="Facultatif" />
      </div>
    </div>
    <p class="small muted carbs">
      {#if carbs !== undefined}Glucides : {carbs} g, calculés pour compléter les kcal.{:else}Glucides : calculés pour compléter les kcal, une fois protéines et lipides renseignés.{/if}
    </p>
    {#if tried && errors.length}
      <ul class="errors">
        {#each errors as e (e)}<li>{e}</li>{/each}
      </ul>
    {/if}
    <div class="row wrap">
      <button class="primary" type="submit" disabled={saving || (!!active && !dirty)}>{active ? 'Enregistrer' : 'Créer'}</button>
      <a class="btn ghost" href={href('/phases')}>Gérer les phases</a>
    </div>
    {#if active}
      <p class="small muted hint">Les journées en brouillon suivent l'objectif ; les journées validées gardent leur cible.</p>
    {/if}
  </form>
</section>

<section aria-labelledby="h-succes">
  <div class="spread succes-head">
    <h2 id="h-succes">Succès</h2>
    <span class="badge num">{earnedCount} / {progressState.achievements.length}</span>
  </div>
  {#each ACHIEVEMENT_GROUPS as g (g.id)}
    {@const items = progressState.achievements.filter((a) => a.group === g.id)}
    {#if items.length > 0}
      <h3 class="group">{g.label}</h3>
      <ul class="grid">
        {#each items as a (a.id)}
          {@const earned = a.earned_on !== undefined}
          <li class="ach card" class:locked={!earned}>
            <span class="emoji" aria-hidden="true">{a.emoji}</span>
            <div class="grow">
              <div class="title">
                {a.title}
                {#if fresh.includes(a.id)}<span class="badge ok">Nouveau</span>{/if}
              </div>
              <p class="small muted desc">{a.description}</p>
              {#if a.earned_on}
                <p class="small when">Obtenu le {earnedOn(a.earned_on)}</p>
              {:else if a.progress}
                <div
                  class="meter"
                  role="progressbar"
                  aria-label="{a.title} : progression"
                  aria-valuemin="0"
                  aria-valuemax={a.progress.goal}
                  aria-valuenow={a.progress.value}
                >
                  <span style="width: {Math.min(100, (a.progress.value / a.progress.goal) * 100)}%"></span>
                </div>
                <p class="small muted num">{a.progress.value} / {a.progress.goal}</p>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
</section>

<style>
  .streak {
    display: flex;
    align-items: center;
    gap: 1.25rem;
    margin-bottom: 1rem;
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
    font-weight: 700;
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
  .best strong {
    color: var(--text);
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
  .intro {
    background: var(--surface-2);
    border-radius: var(--radius-sm);
    padding: 0.7rem 0.9rem;
    font-size: 0.9rem;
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
  .head {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 6px;
  }
  .head span {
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
    color: var(--muted);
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
    color: var(--muted);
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

  .phase-name {
    font-family: var(--font-display);
    font-size: 1.3rem;
    font-weight: 650;
    margin: 0 0 0.4rem;
  }
  .phase-name {
    margin-bottom: 0;
  }
  .since {
    margin: 0 0 0.75rem;
  }
  .carbs {
    margin: 0.4rem 0 0;
  }
  .hint {
    margin: 0.6rem 0 0;
  }
  .row.wrap {
    margin-top: 0.5rem;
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
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 0.75rem;
  }
  .ach {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    margin: 0;
    padding: 0.9rem;
  }
  .emoji {
    font-size: 1.8rem;
    line-height: 1;
  }
  .title {
    font-weight: 700;
  }
  .desc {
    margin: 0.1rem 0 0.3rem;
  }
  .when {
    margin: 0;
    color: var(--ok);
    font-weight: 600;
  }
  .locked .emoji {
    filter: grayscale(1);
    opacity: 0.4;
  }
  .locked .title {
    color: var(--muted);
  }
  .meter {
    height: 6px;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--accent);
    border-radius: 999px;
    transition: width 0.35s ease;
  }
  .ach p {
    margin: 0.25rem 0 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .meter span {
      transition: none;
    }
  }
</style>

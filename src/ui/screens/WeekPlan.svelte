<script lang="ts">
  /** Semaine type (SPEC v1.27 §1) : aperçu, création depuis une semaine remplie, arrêt. Un jour se modifie depuis l'écran Jour. */
  import { repos } from '../../data';
  import { addDays, todayLocal } from '../../domain/dates';
  import { entryKcal, isFoodEntry, recipeVersionIds } from '../../domain/foodEntries';
  import { fmtInt } from '../../domain/format';
  import { isUntouched } from '../../domain/merge';
  import { latestByDate } from '../../domain/progress';
  import type { Day, DayEntry, WeekPlan } from '../../domain/types';
  import { mondayOf, weekDates, WEEKDAYS } from '../../domain/weekPlan';
  import { confirmAction } from '../confirm.svelte';
  import InfoTip from '../components/InfoTip.svelte';
  import { href } from '../router.svelte';
  import { data } from '../store.svelte';
  import { attempt } from '../toast.svelte';

  let plan = $state<WeekPlan | undefined>(undefined);
  let byDate = $state(new Map<string, Day>());
  /** Nom de la recette de chaque version connue. */
  let names = $state(new Map<string, string>());
  let monday = $state('');
  let loaded = $state(false);
  let busy = $state(false);

  $effect(() => {
    void data.rev;
    void load();
  });

  async function load() {
    const r = repos();
    const [p, days, recipes] = await Promise.all([r.weekPlan.get(), r.days.list(), r.recipes.list({ includeDeleted: true })]);
    const ids = [...new Set([...(p?.days.flat() ?? []), ...days.flatMap((d) => d.entries)].flatMap((e) => recipeVersionIds([e])))];
    const versions = await r.recipes.getVersions(ids);
    const recipeName = new Map(recipes.map((x) => [x.id, x.deleted_at ? `${x.name} (supprimée)` : x.name]));
    names = new Map([...versions].map(([id, v]) => [id, recipeName.get(v.recipe_id) ?? 'Recette supprimée']));
    byDate = latestByDate(days);
    plan = p;
    if (!monday) monday = bestWeek();
    loaded = true;
  }

  /** Semaine proposée : la plus remplie à la main, de la semaine passée à dans trois semaines ; à égalité, la plus proche. */
  function bestWeek(): string {
    const current = mondayOf(todayLocal());
    const score = (m: string) => weekDates(m).filter((d) => (byDate.get(d)?.entries.length ?? 0) > 0 && !isUntouched(byDate.get(d)!)).length;
    return [0, 7, -7, 14, 21].map((n) => addDays(current, n)).reduce((best, m) => (score(m) > score(best) ? m : best));
  }

  const source = $derived(monday ? weekDates(monday).map((d) => byDate.get(d)?.entries ?? []) : []);
  const filled = $derived(source.filter((d) => d.length > 0).length);
  const nextMonday = $derived(addDays(mondayOf(todayLocal()), 7));

  const kcal = (entries: DayEntry[]) => entries.reduce((s, e) => s + entryKcal(e), 0);
  const summary = (entries: DayEntry[]) =>
    entries.map((e) => (isFoodEntry(e) ? e.food.food_snapshot.name : (names.get(e.recipe_version_id) ?? 'Recette introuvable'))).join(', ');
  const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  async function run<T>(fn: () => Promise<T>, success: string) {
    busy = true;
    await attempt(fn, success);
    busy = false;
  }

  async function saveWeek() {
    const days = $state.snapshot(source) as DayEntry[][];
    if (plan) {
      const ok = await confirmAction({
        title: 'Remplacer la semaine type ?',
        message: `Les 7 jours prennent le contenu de la semaine du ${short(monday)}. Les journées futures que tu n'as pas retouchées suivent.`,
        confirmLabel: 'Remplacer',
      });
      if (!ok) return;
    }
    await run(() => repos().weekPlan.save(days), 'Semaine type enregistrée.');
  }

  async function stop() {
    const ok = await confirmAction({
      title: 'Arrêter la semaine type ?',
      message: "Elle est supprimée, avec les journées futures qu'elle a créées et que tu n'as pas retouchées. Les autres journées restent.",
      confirmLabel: 'Arrêter',
    });
    if (ok) await run(() => repos().weekPlan.remove(todayLocal()), 'Semaine type arrêtée.');
  }
</script>

<header class="spread">
  <a class="btn ghost" href={href('/jour')}>‹ Jour</a>
</header>
<div class="title">
  <h1>Semaine type</h1>
  <InfoTip title="Semaine type">
    <p>L'app remplit les jours vides jusqu'à la fin de la semaine prochaine.</p>
    <p>Une journée que tu as retouchée, validée ou supprimée n'est jamais écrasée.</p>
    <p>Pour modifier un jour : ajuste une journée, puis ⋯ et « Enregistrer comme lundi type » (ou un autre jour).</p>
  </InfoTip>
</div>

{#if !loaded}
  <p class="muted">Chargement…</p>
{:else}
  {#if plan}
    <section class="card">
      <ul class="days">
        {#each plan.days as entries, i (i)}
          <li>
            <span class="spread"><strong class="day">{WEEKDAYS[i]}</strong><span class="small muted num">{entries.length > 0 ? `${fmtInt(kcal(entries))} kcal` : 'vide'}</span></span>
            {#if entries.length > 0}<span class="small muted">{summary(entries)}</span>{/if}
          </li>
        {/each}
      </ul>
      <a class="btn primary wide" href={href(`/courses?du=${nextMonday}&au=${addDays(nextMonday, 6)}`)}>🛒 Courses de la semaine prochaine</a>
    </section>
  {/if}

  <section class="card">
    <h2>{plan ? 'Reprendre une autre semaine' : 'Partir d’une semaine remplie'}</h2>
    <div class="spread nav">
      <button class="ghost" aria-label="Semaine précédente" onclick={() => (monday = addDays(monday, -7))}>‹</button>
      <strong>{short(monday)} au {short(addDays(monday, 6))}</strong>
      <button class="ghost" aria-label="Semaine suivante" onclick={() => (monday = addDays(monday, 7))}>›</button>
    </div>
    {#if filled === 0}
      <p class="small muted center">Aucune journée remplie cette semaine.</p>
    {:else}
      <ul class="days">
        {#each source as entries, i (i)}
          <li>
            <span class="spread"><strong class="day">{WEEKDAYS[i]}</strong><span class="small muted num">{entries.length > 0 ? `${fmtInt(kcal(entries))} kcal` : 'vide'}</span></span>
            {#if entries.length > 0}<span class="small muted">{summary(entries)}</span>{/if}
          </li>
        {/each}
      </ul>
      {#if filled < 7}<p class="small muted">{7 - filled} jour{7 - filled > 1 ? 's' : ''} vide{7 - filled > 1 ? 's' : ''} : rien n'y sera prévu.</p>{/if}
    {/if}
    <button class={['wide', { primary: !plan }]} disabled={busy || filled === 0} onclick={saveWeek}>{plan ? 'Remplacer ma semaine type' : 'En faire ma semaine type'}</button>
  </section>

  {#if plan}
    <button class="ghost danger-text" disabled={busy} onclick={stop}>Arrêter la semaine type</button>
  {/if}
{/if}

<style>
  .title {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .days {
    list-style: none;
    margin: 0 0 0.75rem;
    padding: 0;
  }
  .days li {
    display: flex;
    flex-direction: column;
    padding: 0.5rem 0;
    overflow-wrap: anywhere;
  }
  .days li + li {
    border-top: 1px solid var(--border);
  }
  .day {
    text-transform: capitalize;
  }
  .nav {
    margin: 0.25rem 0 0.5rem;
  }
  .wide {
    width: 100%;
  }
  .danger-text {
    color: var(--danger);
  }
  .center {
    text-align: center;
  }
</style>

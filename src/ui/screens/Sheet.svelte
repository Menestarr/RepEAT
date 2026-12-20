<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { cloudEnabled } from '../../cloud/config';
  import { loadHouseholdDays, sharingState, type SharingState } from '../../cloud/householdDays';
  import { syncView } from '../../cloud/session.svelte';
  import { repos } from '../../data';
  import { formatParts, hintFor } from '../../domain/amountFormat';
  import { aggregate, itemKcal, itemPortion, type DayItem } from '../../domain/entry';
  import { entryItem, isFoodEntry, recipeVersionIds } from '../../domain/foodEntries';
  import { formatDateFr } from '../../domain/dates';
  import { fmtInt, fmtSigned } from '../../domain/format';
  import { entryKey } from '../../domain/dayEntries';
  import { groupByMeal } from '../../domain/meals';
  import { latestByDate } from '../../domain/progress';
  import { sharedSheet, type PersonEntries, type SharedSheet } from '../../domain/shopping';
  import type { Day, Recipe, RecipeVersion } from '../../domain/types';
  import { createWakeLock } from '../../platform';
  import { href, replace, route } from '../router.svelte';
  import { data } from '../store.svelte';
  import { errorText } from '../toast.svelte';
  import Macros from '../components/Macros.svelte';
  import PortionTable from '../components/PortionTable.svelte';

  let { date }: { date: string } = $props();

  let day = $state<Day | undefined>(undefined);
  let versions = $state(new Map<string, RecipeVersion>());
  let recipes = $state(new Map<string, Recipe>());
  let loaded = $state(false);

  /** Feuille du foyer (SPEC v1.11 §4) : présente si je partage et qu'un autre membre partage aussi. */
  let sharing = $state<SharingState | null>(null);
  let shared = $state<SharedSheet | null>(null);
  let sharedError = $state('');
  const household = $derived(route.query.get('pour') === 'foyer' && sharing?.kind === 'on' && sharing.others > 0);

  const wake = createWakeLock();
  let awake = $state(false);

  onMount(async () => {
    awake = await wake.enable();
  });
  onDestroy(() => void wake.disable());

  async function toggleWake() {
    if (awake) {
      await wake.disable();
      awake = false;
    } else {
      awake = await wake.enable();
    }
  }

  $effect(() => {
    void data.rev;
    void (async () => {
      const r = repos();
      const d = await r.days.getByDate(date);
      const v = d ? await r.recipes.getVersions(recipeVersionIds(d.entries)) : new Map();
      const rs = await r.recipes.list({ includeDeleted: true });
      day = d;
      versions = v;
      recipes = new Map(rs.map((x) => [x.id, x]));
      loaded = true;
    })();
  });

  // État du partage : en ligne seulement ; sans lui, la bascule n'apparaît pas.
  $effect(() => {
    if (!cloudEnabled || !syncView.online) return;
    void sharingState()
      .then((s) => (sharing = s))
      .catch(() => (sharing = null));
  });

  $effect(() => {
    if (!household || sharing?.kind !== 'on') return;
    void data.rev;
    const state = sharing;
    void (async () => {
      sharedError = '';
      try {
        const r = repos();
        const mine = await r.days.getByDate(date);
        const local = new Map(versions);
        const h = await loadHouseholdDays(state, date, date, local);
        const known = new Map([...local, ...h.versions]);
        const others = h.people.flatMap((p) => {
          const d = latestByDate(p.days).get(date);
          return d ? [{ id: p.id, name: p.name, entries: d.entries }] : [];
        });
        const missingMine = recipeVersionIds(mine?.entries ?? []).filter((id) => !known.has(id));
        const all = new Map([...known, ...(await r.recipes.getVersions(missingMine))]);
        const people: PersonEntries[] = [{ id: 'moi', name: 'Moi', entries: mine?.entries ?? [] }, ...others];
        shared = sharedSheet(people, all);
      } catch (e) {
        sharedError = errorText(e);
        shared = null;
      }
    })();
  });

  function setScope(foyer: boolean) {
    replace(foyer ? `/feuille/${date}?pour=foyer` : `/feuille/${date}`);
  }

  /** Recettes et aliments seuls (SPEC v1.15) du jour, dans l'ordre de la journée. */
  const items = $derived(
    (day?.entries ?? []).flatMap((e) => {
      const item: DayItem | undefined = entryItem(e, versions);
      if (!item) return [];
      const name = isFoodEntry(e) ? e.food.food_snapshot.name : recipeName(versions.get(e.recipe_version_id)!.recipe_id);
      return [{ key: entryKey(e), meal: e.meal, kcal: itemKcal(item), tuned: !isFoodEntry(e) && !!e.macros, item, portion: itemPortion(item), name }];
    }),
  );

  function recipeName(id: string): string {
    return recipes.get(id)?.name ?? 'Recette supprimée';
  }

  const groups = $derived(groupByMeal(items, (i) => i.meal));
  const showMealHeads = $derived(items.some((i) => i.meal !== undefined));

  const agg = $derived(aggregate(items.map((i) => i.item)));
  const sharedHeads = $derived(shared ? shared.groups.some((g) => g.meal !== undefined) : false);
</script>

<header class="spread">
  <a class="btn ghost" href={href(`/jour?date=${date}`)}>‹ Jour</a>
  {#if wake.supported}
    <button class="ghost small" onclick={toggleWake} aria-pressed={awake}>
      {awake ? 'Écran maintenu allumé' : 'Garder l’écran allumé'}
    </button>
  {/if}
</header>
<h1 class="title">Feuille du {formatDateFr(date)}</h1>

{#if sharing?.kind === 'on' && sharing.others > 0}
  <div class="scope" role="radiogroup" aria-label="Pour qui">
    <button type="button" role="radio" aria-checked={!household} class={{ on: !household }} onclick={() => setScope(false)}>Moi</button>
    <button type="button" role="radio" aria-checked={household} class={{ on: household }} onclick={() => setScope(true)}>Foyer</button>
  </div>
{/if}

{#if household}
  {#if sharedError}
    <p class="banner" role="alert">{sharedError}</p>
  {:else if !shared}
    <p class="muted">Chargement…</p>
  {:else if shared.groups.length === 0}
    <p>Rien au menu du foyer ce jour-là.</p>
  {:else}
    {#if shared.missing > 0}
      <p class="small muted">{shared.missing} recette{shared.missing > 1 ? 's' : ''} introuvable{shared.missing > 1 ? 's' : ''}, non comptée{shared.missing > 1 ? 's' : ''}.</p>
    {/if}
    {#each shared.groups as g (g.meal ?? '')}
      {#if sharedHeads}
        <h2 class="meal-head"><span aria-hidden="true">{g.emoji}</span> {g.label}</h2>
      {/if}
      {#each g.recipes as r (r.key)}
        <section class="card">
          <div class="spread">
            <h2>{r.ref.kind === 'food' ? r.ref.name : recipeName(r.ref.recipe_id)}</h2>
            <span class="badge num">{fmtInt(r.kcal)} kcal</span>
          </div>
          <p class="small muted">{r.ref.kind === 'food' ? 'Pour' : 'À cuisiner pour'} {r.parts.length} personne{r.parts.length > 1 ? 's' : ''}</p>
          <table class="data big">
            <tbody>
              {#each r.total as a (a.food_id)}
                {const hint = $derived(hintFor(a.parts, a.snapshot))}
                <tr>
                  <td>{a.name}</td>
                  <td class="r num">
                    <strong>{formatParts(a.parts, a.snapshot)}</strong>
                    {#if hint}<span class="muted small">({hint})</span>{/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
          {#each r.parts as p (p.personId)}
            <details class="part">
              <summary class="num">
                <strong>{p.personName}</strong> · {fmtInt(p.kcal)} kcal{#if p.portion.cooking} · 🍳 {p.portion.cooking.name}{/if}
              </summary>
              <PortionTable lines={p.portion.lines} fixed={p.portion.fixed} compact />
            </details>
          {/each}
        </section>
      {/each}
    {/each}

    <section class="card">
      <h2>Total par aliment</h2>
      <table class="data big">
        <tbody>
          {#each shared.total as a (a.food_id)}
            {const hint = $derived(hintFor(a.parts, a.snapshot))}
            <tr>
              <td>{a.name}</td>
              <td class="r num">
                <strong>{formatParts(a.parts, a.snapshot)}</strong>
                {#if hint}<span class="muted small">({hint})</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}
{:else if !loaded}
  <p class="muted">Chargement…</p>
{:else if items.length === 0}
  <p>Rien au menu ce jour-là.</p>
{:else}
  {#each groups as g (g.meal ?? '')}
    {#if showMealHeads}
      <h2 class="meal-head"><span aria-hidden="true">{g.emoji}</span> {g.label}</h2>
    {/if}
    {#each g.items as i (i.key)}
      {const p = $derived(i.portion)}
      <section class="card">
        <div class="spread">
          <h2>{i.name}</h2>
          <span class="badge num">{fmtInt(i.kcal)} kcal</span>
        </div>
        {#if p.cooking}<p class="small muted">🍳 {p.cooking.name}</p>{/if}
        {#if p.manual}
          <p class="small muted num">Quantités saisies : <Macros values={p.macros} /></p>
        {:else if i.tuned}
          <p class="small muted num">Macros réglées : <Macros values={p.macros} /></p>
        {/if}
        {#each p.warnings as w (w)}<p class="small warn-text">{w}</p>{/each}
        <PortionTable lines={p.lines} fixed={p.fixed} big />
        {#if Math.round(p.delta_kcal) !== 0}
          <p class="small muted">{p.manual ? 'Écart avec les kcal comptées' : "Écart d'arrondi"} : {fmtSigned(p.delta_kcal)} kcal</p>
        {/if}
      </section>
    {/each}
  {/each}

  <section class="card">
    <h2>Total par aliment</h2>
    <!-- Somme des quantités arrondies de chaque recette, par unité (SPEC v1.1 §5.4). -->
    <table class="data big">
      <tbody>
        {#each agg as a (a.food_id)}
          {const hint = $derived(hintFor(a.parts, a.snapshot))}
          <tr>
            <td>{a.name}</td>
            <td class="r num">
              <strong>{formatParts(a.parts, a.snapshot)}</strong>
              {#if hint}<span class="muted small">({hint})</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}

<style>
  .title {
    text-transform: none;
    margin: 0.5rem 0 1rem;
  }
  .scope {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.4rem;
    margin: 0 0 1rem;
  }
  .scope button {
    background: var(--surface-2);
    border-color: transparent;
  }
  .scope button.on {
    background: var(--accent);
    color: var(--accent-text);
  }
  .meal-head {
    margin: 1.25rem 0.25rem 0.5rem;
    font-size: 0.85rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .part {
    margin-top: 0.6rem;
    border-top: 1px solid var(--border);
    padding-top: 0.5rem;
  }
  .part summary {
    cursor: pointer;
    min-height: 40px;
    display: flex;
    align-items: center;
  }
  .big td {
    font-size: 1.2rem;
    padding: 0.55rem 0.3rem;
  }
  .big strong {
    font-size: 1.45rem;
  }
</style>

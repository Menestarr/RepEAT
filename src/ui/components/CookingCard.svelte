<script lang="ts">
  /**
   * Réglages, carte « 🍳 Cuisine » (SPEC v1.14 §6) : modes de cuisson (partagés par le foyer), réglage personnel
   * par mode, groupes d'aliments interchangeables (partagés).
   */
  import { repos } from '../../data';
  import type { CiqualFood } from '../../ciqual/format';
  import { searchCiqual } from '../../ciqual/load';
  import { formatAmount } from '../../domain/amountFormat';
  import { COOKING_PRESETS, cookingContext, groupUsage, overrideState } from '../../domain/cooking';
  import { parseNumber } from '../../domain/format';
  import { normalizeSpoons } from '../../domain/rounding';
  import type { CookingMode, CookingOverride, Food, FoodGroup, Recipe, Unit } from '../../domain/types';
  import { availableUnits, defaultUnit, unitOptionLabel } from '../../domain/units';
  import { confirmAction } from '../confirm.svelte';
  import { data } from '../store.svelte';
  import { attempt, notify } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import FoodPicker from './FoodPicker.svelte';

  let modes = $state<CookingMode[]>([]);
  let overrides = $state<CookingOverride[]>([]);
  let groups = $state<FoodGroup[]>([]);
  let usage = $state(new Map<string, number>());
  let foods = $state(new Map<string, Food>());
  let showArchived = $state(false);

  $effect(() => {
    void data.rev;
    const r = repos();
    void Promise.all([r.cooking.allModes(), r.cooking.overrides(), r.cooking.groups({ includeArchived: true }), r.recipes.currents()]).then(
      async ([m, o, g, c]) => {
        modes = m;
        overrides = o;
        groups = g;
        usage = groupUsage(c.values());
        const all = await r.foods.getMany([...new Set(g.flatMap((x) => x.food_ids))]);
        foods = new Map([...all].flatMap(([k, f]) => (f ? [[k, f] as [string, Food]] : [])));
      },
    );
  });

  const sorted = <T extends { name: string; archived: boolean }>(xs: T[]) =>
    xs.filter((x) => showArchived || !x.archived).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const visibleModes = $derived(sorted(modes));
  const visibleGroups = $derived(sorted(groups));
  const liveModes = $derived(modes.filter((m) => !m.archived));
  const ctx = $derived(cookingContext(overrides, modes));

  // ----- Réglage personnel -----

  /** Valeur du sélecteur « Pour moi » : '' = ce mode, '__none' = aucune cuisson, sinon l'id du remplacement. */
  function overrideValue(m: CookingMode): string {
    const o = ctx.overrides.get(m.id);
    if (!o) return '';
    return o.replacement_id === null ? '__none' : o.replacement_id;
  }

  async function setOverride(m: CookingMode, value: string) {
    const replacement = value === '' ? undefined : value === '__none' ? null : value;
    if (await attempt(() => repos().cooking.setOverride(m.id, replacement))) {
      notify('Réglage enregistré. Les journées déjà composées ne changent pas.');
    }
  }

  function lineText(l: CookingMode['lines'][number]): string {
    return `${formatAmount(normalizeSpoons({ unit: l.unit, value: l.quantity }), l.food_snapshot)} ${l.food_snapshot.name}`;
  }

  // ----- Éditeur de mode -----

  type EditLine = { key: number; food: Food | null; ciqual?: CiqualFood; quantity: string; unit: Unit };
  let modeEditor = $state<{ id?: string; name: string; lines: EditLine[]; archived: boolean } | null>(null);
  let presetsOpen = $state(false);
  let keySeq = 0;
  let savingMode = $state(false);
  /** Après modification d'un mode : recettes qui en gardent l'ancien contenu (§2.1). */
  let outdated = $state<{ mode: CookingMode; recipes: Recipe[]; selected: string[] } | null>(null);

  /** Préréglage : formulaire pré-rempli, aucune entité créée d'office. Poêle : 1 c. à soupe d'huile d'olive. */
  async function startPreset(name: string, oil: boolean) {
    presetsOpen = false;
    const lines: EditLine[] = [];
    if (oil) {
      const local = (await repos().foods.list()).find((f) => /huile/i.test(f.name) && /olive/i.test(f.name));
      if (local) lines.push({ key: ++keySeq, food: local, quantity: '1', unit: 'cas' });
      else {
        const c = (await searchCiqual("huile d'olive vierge extra", 1).catch(() => []))[0];
        if (c) lines.push({ key: ++keySeq, food: null, ciqual: c, quantity: '1', unit: 'cas' });
      }
    }
    modeEditor = { name, lines, archived: false };
  }

  function editMode(m: CookingMode) {
    modeEditor = {
      id: m.id,
      name: m.name,
      archived: m.archived,
      lines: m.lines.map((l) => ({
        key: ++keySeq,
        food: { ...l.food_snapshot, id: l.food_id } as Food,
        quantity: String(l.quantity).replace('.', ','),
        unit: l.unit,
      })),
    };
  }

  function addModeLine(f: Food) {
    modeEditor?.lines.push({ key: ++keySeq, food: f, quantity: '', unit: defaultUnit(f) });
  }

  async function saveMode(e: SubmitEvent) {
    e.preventDefault();
    const ed = modeEditor;
    if (!ed) return;
    savingMode = true;
    try {
      const lines: { food_id: string; quantity: number; unit: Unit }[] = [];
      for (const l of ed.lines) {
        let food = l.food;
        if (!food && l.ciqual) food = (await attempt(() => repos().foods.fromCiqual(l.ciqual!))) ?? null;
        if (!food) return;
        lines.push({ food_id: food.id, quantity: parseNumber(l.quantity) ?? NaN, unit: l.unit });
      }
      const id = ed.id;
      const saved = await attempt(() =>
        id === undefined ? repos().cooking.createMode({ name: ed.name, lines }) : repos().cooking.updateMode(id, { name: ed.name, lines }),
      );
      if (!saved) return;
      modeEditor = null;
      notify(id === undefined ? 'Mode créé.' : 'Mode enregistré.');
      if (id !== undefined) {
        const recipes = await repos().cooking.outdatedRecipes(id);
        if (recipes.length > 0) outdated = { mode: saved, recipes, selected: recipes.map((r) => r.id) };
      }
    } finally {
      savingMode = false;
    }
  }

  async function toggleModeArchive(m: CookingMode) {
    await attempt(() => repos().cooking.updateMode(m.id, { archived: !m.archived }), m.archived ? 'Mode désarchivé.' : 'Mode archivé.');
    modeEditor = null;
  }

  async function updateRecipes() {
    if (!outdated) return;
    const o = outdated;
    const n = await attempt(() => repos().recipes.refreshMode(o.selected, o.mode.id));
    if (n !== undefined) notify(`${n} recette${n > 1 ? 's' : ''} mise${n > 1 ? 's' : ''} à jour.`);
    outdated = null;
  }

  // ----- Groupes -----

  /** `hidden` : aliments archivés ou supprimés du groupe, masqués mais gardés dans food_ids (§2.1). */
  let groupEditor = $state<{ id?: string; name: string; foods: Food[]; hidden: string[]; archived: boolean } | null>(null);

  const visibleFood = (f: Food | undefined): f is Food => !!f && !f.archived && !f.deleted_at;

  function editGroup(g?: FoodGroup) {
    groupEditor = g
      ? {
          id: g.id,
          name: g.name,
          archived: g.archived,
          foods: g.food_ids.map((id) => foods.get(id)).filter(visibleFood),
          hidden: g.food_ids.filter((id) => !visibleFood(foods.get(id))),
        }
      : { name: '', foods: [], hidden: [], archived: false };
  }

  async function removeFromGroup(f: Food) {
    if (!groupEditor) return;
    const ok = await confirmAction({
      title: `Retirer ${f.name} du groupe ?`,
      message: 'Le groupe est partagé. Les journées déjà composées gardent leur choix.',
      confirmLabel: 'Retirer',
    });
    if (ok) groupEditor.foods = groupEditor.foods.filter((x) => x.id !== f.id);
  }

  async function saveGroup(e: SubmitEvent) {
    e.preventDefault();
    const ed = groupEditor;
    if (!ed) return;
    // Aliments archivés ou supprimés : gardés dans le groupe, seulement masqués (§2.1).
    const food_ids = [...ed.foods.map((f) => f.id), ...ed.hidden.filter((h) => !ed.foods.some((f) => f.id === h))];
    const id = ed.id;
    const ok = await attempt(() =>
      id === undefined
        ? repos().cooking.createGroup({ name: ed.name, food_ids })
        : repos().cooking.updateGroup(id, { name: ed.name, food_ids }),
    );
    if (ok) {
      groupEditor = null;
      notify(id === undefined ? 'Groupe créé.' : 'Groupe enregistré.');
    }
  }

  async function toggleGroupArchive(id: string, archived: boolean) {
    await attempt(() => repos().cooking.updateGroup(id, { archived: !archived }), archived ? 'Groupe désarchivé.' : 'Groupe archivé.');
    groupEditor = null;
  }
</script>

<section class="card">
  <h2><span aria-hidden="true">🍳</span> Cuisine</h2>

  <h3>Modes de cuisson</h3>
  <p class="small muted">Partagés avec le foyer. Quantités fixes par portion, comptées dans les kcal et les macros.</p>
  {#if visibleModes.length > 0}
    <ul class="list">
      {#each visibleModes as m (m.id)}
        {const st = $derived(overrideState(m.id, ctx.overrides, ctx.modes))}
        <li class="mode">
          <div class="grow">
            <button class="ghost item-btn" onclick={() => editMode(m)}>
              <strong>{m.name}</strong>
              {#if m.archived}<span class="badge">archivé</span>{/if}
            </button>
            <p class="small muted">{m.lines.length === 0 ? 'N’ajoute rien.' : m.lines.map(lineText).join(', ')}</p>
            {#if !m.archived}
              <div class="row for-me">
                <label class="small muted" for="ov-{m.id}">Pour moi</label>
                <select id="ov-{m.id}" class="small" value={overrideValue(m)} onchange={(e) => setOverride(m, e.currentTarget.value)}>
                  <option value="">{m.name}</option>
                  {#each liveModes.filter((x) => x.id !== m.id) as x (x.id)}
                    <option value={x.id}>{x.name}</option>
                  {/each}
                  {#if st.kind === 'invalid'}
                    <option value={st.replacement_id}>Mode archivé ou supprimé</option>
                  {/if}
                  <option value="__none">Aucune cuisson</option>
                </select>
              </div>
              {#if st.kind === 'invalid'}
                <p class="small warn-text">Réglage ignoré : le mode de remplacement est archivé ou supprimé.</p>
              {/if}
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="small muted">Aucun mode pour l'instant.</p>
  {/if}
  <button onclick={() => (presetsOpen = true)}>+ Nouveau mode</button>

  <h3>Groupes interchangeables</h3>
  <p class="small muted">Partagés avec le foyer. Une ligne de recette liée à un groupe se change dans la journée.</p>
  {#if visibleGroups.length > 0}
    <ul class="list">
      {#each visibleGroups as g (g.id)}
        {const n = $derived(usage.get(g.id) ?? 0)}
        <li>
          <button class="ghost item-btn grow" onclick={() => editGroup(g)}>
            <span class="grow">
              <strong>{g.name}</strong>
              {#if g.archived}<span class="badge">archivé</span>{/if}
              <span class="small muted">· {g.food_ids.filter((id) => visibleFood(foods.get(id))).length} aliment(s) · {n} recette{n > 1 ? 's' : ''}</span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="small muted">Aucun groupe pour l'instant.</p>
  {/if}
  <button onclick={() => editGroup()}>+ Nouveau groupe</button>

  {#if modes.some((m) => m.archived) || groups.some((g) => g.archived)}
    <label class="check"><input type="checkbox" bind:checked={showArchived} /> Afficher les archivés</label>
  {/if}
</section>

<BottomSheet open={presetsOpen} title="Nouveau mode" onclose={() => (presetsOpen = false)}>
  <p class="small muted">Un point de départ, modifiable avant l'enregistrement.</p>
  <ul class="list card">
    {#each COOKING_PRESETS as p (p.name)}
      <li><button class="ghost item-btn" onclick={() => startPreset(p.name, p.oil)}>{p.name}<span class="small muted">{p.oil ? ' · 1 c. à soupe d’huile d’olive' : ' · rien'}</span></button></li>
    {/each}
    <li><button class="ghost item-btn" onclick={() => startPreset('', false)}>Autre</button></li>
  </ul>
</BottomSheet>

<BottomSheet open={modeEditor !== null} title={modeEditor?.id ? 'Mode de cuisson' : 'Nouveau mode'} onclose={() => (modeEditor = null)}>
  {#if modeEditor}
    <form onsubmit={saveMode}>
      <div class="field">
        <label for="mode-name">Nom</label>
        <input id="mode-name" bind:value={modeEditor.name} required autocomplete="off" />
      </div>
      <p class="small muted">Quantités par portion, non pesées. Sans ligne : le mode n'ajoute rien.</p>
      {#each modeEditor.lines as l (l.key)}
        {const f = $derived(l.food ?? null)}
        <div class="row mode-line">
          <span class="grow">{f?.name ?? l.ciqual?.name}</span>
          <label class="sr-only" for="ml-q{l.key}">Quantité</label>
          <input id="ml-q{l.key}" class="qty" inputmode="decimal" bind:value={l.quantity} autocomplete="off" />
          <label class="sr-only" for="ml-u{l.key}">Unité</label>
          <select id="ml-u{l.key}" class="unit" bind:value={l.unit}>
            {#each availableUnits(f ?? {}) as u (u)}
              <option value={u}>{unitOptionLabel(u, f ?? {})}</option>
            {/each}
          </select>
          <button type="button" class="ghost" aria-label="Retirer" onclick={() => (modeEditor!.lines = modeEditor!.lines.filter((x) => x.key !== l.key))}>✕</button>
        </div>
      {/each}
      <FoodPicker id="mode-food-q" label="Ajouter un aliment" onpick={addModeLine} exclude={modeEditor.lines.flatMap((l) => (l.food ? [l.food.id] : []))} />
      <div class="row wrap actions">
        <button class="primary" type="submit" disabled={savingMode || !modeEditor.name.trim()}>Enregistrer</button>
        {#if modeEditor.id}
          {const m = $derived(modes.find((x) => x.id === modeEditor!.id))}
          {#if m}<button type="button" onclick={() => toggleModeArchive(m)}>{m.archived ? 'Désarchiver' : 'Archiver'}</button>{/if}
        {/if}
      </div>
    </form>
  {/if}
</BottomSheet>

<BottomSheet open={outdated !== null} title="Recettes concernées" onclose={() => (outdated = null)}>
  {#if outdated}
    <p class="small">
      Ces recettes utilisent « {outdated.mode.name} » avec son ancien contenu. Les mettre à jour ? Les journées déjà
      composées ne changent pas.
    </p>
    <ul class="list">
      {#each outdated.recipes as r (r.id)}
        <li>
          <label class="check">
            <input
              type="checkbox"
              checked={outdated.selected.includes(r.id)}
              onchange={(e) =>
                (outdated!.selected = e.currentTarget.checked ? [...outdated!.selected, r.id] : outdated!.selected.filter((x) => x !== r.id))}
            />
            {r.name}
          </label>
        </li>
      {/each}
    </ul>
    <div class="row wrap actions">
      <button onclick={() => (outdated = null)}>Plus tard</button>
      <button class="primary" disabled={outdated.selected.length === 0} onclick={updateRecipes}>Mettre à jour les recettes</button>
    </div>
  {/if}
</BottomSheet>

<BottomSheet open={groupEditor !== null} title={groupEditor?.id ? 'Groupe' : 'Nouveau groupe'} onclose={() => (groupEditor = null)}>
  {#if groupEditor}
    <form onsubmit={saveGroup}>
      <div class="field">
        <label for="group-name">Nom</label>
        <input id="group-name" bind:value={groupEditor.name} required autocomplete="off" placeholder="Mes protéines" />
      </div>
      <ul class="list">
        {#each groupEditor.foods as f (f.id)}
          <li>
            <span class="grow">{f.name}</span>
            <button type="button" class="ghost" aria-label="Retirer {f.name}" onclick={() => removeFromGroup(f)}>✕</button>
          </li>
        {/each}
      </ul>
      <FoodPicker
        id="group-edit-food-q"
        label="Ajouter un aliment"
        onpick={(f) => {
          if (groupEditor && !groupEditor.foods.some((x) => x.id === f.id)) groupEditor.foods = [...groupEditor.foods, f];
          foods = new Map([...foods, [f.id, f]]);
        }}
        exclude={groupEditor.foods.map((f) => f.id)}
      />
      <div class="row wrap actions">
        <button class="primary" type="submit" disabled={!groupEditor.name.trim()}>Enregistrer</button>
        {#if groupEditor.id}
          {const gid = $derived(groupEditor.id)}
          {const archived = $derived(groupEditor.archived)}
          <button type="button" onclick={() => toggleGroupArchive(gid, archived)}>{archived ? 'Désarchiver' : 'Archiver'}</button>
        {/if}
      </div>
    </form>
  {/if}
</BottomSheet>

<style>
  h3 {
    margin: 1rem 0 0.25rem;
    font-size: 0.95rem;
  }
  .mode p {
    margin: 0.1rem 0;
  }
  .item-btn {
    justify-content: flex-start;
    text-align: left;
    gap: 0.4rem;
    padding: 0.25rem 0;
    min-height: 0;
    font-weight: 400;
  }
  .for-me {
    align-items: center;
    margin-top: 0.2rem;
  }
  .for-me select {
    width: auto;
    min-height: 36px;
  }
  .mode-line {
    align-items: center;
    margin-bottom: 0.4rem;
  }
  .qty {
    width: 5rem;
  }
  .unit {
    width: 7.5rem;
  }
  .actions {
    margin-top: 1rem;
  }
</style>

<script lang="ts">
  /**
   * Liste de courses (SPEC v1.11 §2, v1.27 §2 et §3) : journées en brouillon d'une période, pour moi ou pour le foyer,
   * en quantités à acheter, placard déduit ; envoi à Claude.
   */
  import { adminState, checkAdmin } from '../../admin/status.svelte';
  import { cloudEnabled } from '../../cloud/config';
  import { loadHouseholdDays, sharingState, type SharingState } from '../../cloud/householdDays';
  import { account, syncView } from '../../cloud/session.svelte';
  import { repos } from '../../data';
  import { formatAmount, formatParts } from '../../domain/amountFormat';
  import { addDays, formatAgoFr, formatDateFr, isIsoDate, todayLocal } from '../../domain/dates';
  import { recipeVersionIds } from '../../domain/foodEntries';
  import { numberText, parseNumber } from '../../domain/format';
  import { buyText, claudeMessage, purchaseLine, purchaseText, stockUnit, type PurchaseLine } from '../../domain/purchase';
  import { shoppingList, validatePeriod, type PersonDays, type ShoppingList } from '../../domain/shopping';
  import type { Food, PantryItem, RecipeVersion, Stock } from '../../domain/types';
  import { unitOptionLabel } from '../../domain/units';
  import { mondayOf } from '../../domain/weekPlan';
  import { shareOrCopyText } from '../../platform';
  import { reelImportBuilt } from '../../reel/enabled';
  import { href, replace, route } from '../router.svelte';
  import { data } from '../store.svelte';
  import BottomSheet from '../components/BottomSheet.svelte';
  import CarrefourSheet from '../components/CarrefourSheet.svelte';
  import InfoTip from '../components/InfoTip.svelte';
  import { attempt, errorText, notify } from '../toast.svelte';

  type Scope = 'moi' | 'foyer';

  const from = $derived.by(() => {
    const q = route.query.get('du');
    return q && isIsoDate(q) ? q : todayLocal();
  });
  const to = $derived.by(() => {
    const q = route.query.get('au');
    return q && isIsoDate(q) ? q : addDays(from, 6);
  });
  const scope = $derived<Scope>(route.query.get('pour') === 'foyer' && cloudEnabled ? 'foyer' : 'moi');
  const periodError = $derived(validatePeriod(from, to));

  let list = $state<ShoppingList | null>(null);
  let sharing = $state<SharingState | null>(null);
  let householdError = $state('');
  let loading = $state(true);
  let foods = $state(new Map<string, Food | undefined>());
  let pantry = $state(new Map<string, PantryItem>());
  /** Coches de la liste « Moi » d'un membre d'un foyer : locales, le placard étant partagé. */
  let localChecked = $state(new Set<string>());
  let inHousehold = $state(false);
  /** Coches synchronisées, sauf liste personnelle dans un foyer (elle cocherait les articles des autres). */
  const synced = $derived(scope === 'foyer' || !inHousehold);

  const storageKey = $derived(`repeat-courses:${scope}:${from}:${to}`);

  function setQuery(next: { du?: string; au?: string; pour?: Scope }) {
    const foyer = (next.pour ?? scope) === 'foyer';
    const q = new URLSearchParams({ du: next.du ?? from, au: next.au ?? to, ...(foyer ? { pour: 'foyer' } : {}) });
    replace(`/courses?${q.toString()}`);
  }

  const checked = $derived(
    synced ? new Set([...pantry.values()].filter((p) => p.bought?.from === from && p.bought.to === to).map((p) => p.id)) : localChecked,
  );

  $effect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      localChecked = new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      localChecked = new Set();
    }
  });

  async function setChecked(ids: string[], on: boolean) {
    if (synced) {
      await attempt(() => repos().pantry.setBought(ids, on ? { from, to } : null));
      return;
    }
    const kept = [...localChecked].filter((x) => !ids.includes(x));
    const next = new Set(on ? [...kept, ...ids] : kept);
    localChecked = next;
    try {
      if (next.size === 0) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      // Stockage inaccessible : la coche reste le temps de la page.
    }
  }

  $effect(() => {
    void data.rev;
    void load(from, to, scope);
  });

  async function load(f: string, t: string, s: Scope) {
    loading = true;
    householdError = '';
    if (validatePeriod(f, t)) {
      list = null;
      loading = false;
      return;
    }
    const r = repos();
    const myDays = await r.days.list();
    let versions = new Map<string, RecipeVersion>(
      await r.recipes.getVersions([...new Set(myDays.flatMap((d) => recipeVersionIds(d.entries)))]),
    );
    const people: PersonDays[] = [{ id: 'moi', name: 'Moi', days: myDays }];
    if (s === 'foyer') {
      try {
        sharing = await sharingState();
        if (sharing.kind === 'on') {
          const h = await loadHouseholdDays(sharing, f, t, versions);
          versions = new Map([...versions, ...h.versions]);
          people.push(...h.people);
          if (h.invalid > 0) householdError = `${h.invalid} journée${h.invalid > 1 ? 's' : ''} reçue${h.invalid > 1 ? 's' : ''} invalide${h.invalid > 1 ? 's' : ''}, ignorée${h.invalid > 1 ? 's' : ''}.`;
        }
      } catch (e) {
        householdError = errorText(e);
      }
    }
    const next = shoppingList(people, versions, f, t);
    const [fs, items, status, settings] = await Promise.all([
      r.foods.getMany(next.lines.map((l) => l.food_id)),
      r.pantry.list(),
      r.sync.status(),
      r.settings.get(),
    ]);
    if (f !== from || t !== to || s !== scope) return;
    foods = fs;
    pantry = items;
    inHousehold = status.householdId !== null;
    if (!claudeOpen) {
      postalCode = settings.claude_postal_code ?? '';
      notes = settings.claude_notes ?? '';
    }
    list = next;
    loading = false;
  }

  const lines = $derived((list?.lines ?? []).map((l) => purchaseLine(l, foods.get(l.food_id), pantry.get(l.food_id))));
  const toBuy = $derived(lines.filter((l) => l.buy.length > 0));
  const covered = $derived(lines.filter((l) => l.buy.length === 0));
  const remaining = $derived(toBuy.filter((l) => !checked.has(l.food_id)).length);

  async function share() {
    const text = `Courses du ${formatDateFr(from)} au ${formatDateFr(to)}\n${purchaseText(lines, checked)}`;
    const res = await shareOrCopyText(text);
    if (res === 'copied') notify('Liste copiée.');
    else if (res === 'failed') notify('Partage impossible sur cet appareil.', 'error');
  }

  // ---------- Panier Carrefour (SPEC v1.28), administrateurs ----------

  let carrefourOpen = $state(false);
  const isAdmin = $derived(cloudEnabled && reelImportBuilt && adminState.admin && adminState.userId === account.userId);

  $effect(() => {
    const uid = account.userId;
    if (!cloudEnabled || !reelImportBuilt || !uid) return;
    void import('../../cloud/client').then(({ supabase }) => checkAdmin(uid, supabase()));
  });

  // ---------- Envoi à Claude (SPEC v1.27 §3) ----------

  let claudeOpen = $state(false);
  let postalCode = $state('');
  let notes = $state('');

  async function sendToClaude(e: SubmitEvent) {
    e.preventDefault();
    // Partage d'abord : iOS l'exige dans la foulée de l'appui.
    const res = await shareOrCopyText(claudeMessage(purchaseText(lines, checked), { from, to, postalCode, notes }));
    if (res === 'failed') return void notify('Partage impossible sur cet appareil.', 'error');
    await attempt(() => repos().settings.set({ claude_postal_code: postalCode.trim(), claude_notes: notes.trim() }));
    if (res === 'cancelled') return;
    claudeOpen = false;
    if (res === 'copied') notify('Message copié : colle-le dans Claude.');
  }

  // ---------- Placard (SPEC v1.27 §2) ----------

  let stockEdit = $state<{ line: PurchaseLine; unit: Stock['unit']; text: string } | null>(null);
  let stockOpen = $state(false);

  function openStock(l: PurchaseLine) {
    stockEdit = { line: l, unit: l.stock?.unit ?? stockUnit(l), text: l.stock ? numberText(l.stock.quantity) : '' };
    stockOpen = true;
  }

  async function saveStock(quantity: number | null) {
    if (!stockEdit) return;
    const { line, unit } = stockEdit;
    const ok = await attempt(async () => {
      await repos().pantry.setStock(line.food_id, quantity === null ? null : { quantity, unit });
      return true;
    });
    if (ok) stockOpen = false;
  }

  function submitStock(e: SubmitEvent) {
    e.preventDefault();
    const q = stockEdit ? parseNumber(stockEdit.text) : null;
    if (q === null || q < 0) return void notify('Quantité invalide.');
    void saveStock(q);
  }

  const stockText = (l: PurchaseLine) => (l.stock ? formatAmount({ unit: l.stock.unit, value: l.stock.quantity }, l.snapshot) : '');
  const thisMonday = $derived(mondayOf(todayLocal()));
</script>

<header class="spread">
  <a class="btn ghost" href={href('/jour')}>‹ Jour</a>
</header>
<h1>Liste de courses</h1>

<section class="card">
  <div class="period">
    <div class="field">
      <label for="du">Du</label>
      <input id="du" type="date" value={from} onchange={(e) => e.currentTarget.value && setQuery({ du: e.currentTarget.value })} />
    </div>
    <div class="field">
      <label for="au">Au</label>
      <input id="au" type="date" value={to} onchange={(e) => e.currentTarget.value && setQuery({ au: e.currentTarget.value })} />
    </div>
  </div>
  <div class="weeks">
    {#each [{ label: 'Cette semaine', monday: thisMonday }, { label: 'Semaine prochaine', monday: addDays(thisMonday, 7) }] as w (w.monday)}
      {const on = $derived(from === w.monday && to === addDays(w.monday, 6))}
      <button type="button" class={{ on }} aria-pressed={on} onclick={() => setQuery({ du: w.monday, au: addDays(w.monday, 6) })}>{w.label}</button>
    {/each}
  </div>
  {#if periodError}<p class="small error-text">{periodError}</p>{/if}
  {#if cloudEnabled}
    <div class="scope" role="radiogroup" aria-label="Pour qui">
      <button type="button" role="radio" aria-checked={scope === 'moi'} class={{ on: scope === 'moi' }} onclick={() => setQuery({ pour: 'moi' })}>Moi</button>
      <button type="button" role="radio" aria-checked={scope === 'foyer'} class={{ on: scope === 'foyer' }} onclick={() => setQuery({ pour: 'foyer' })}>Foyer</button>
    </div>
  {/if}
  <div class="small muted">
    Journées prévues de la période
    <InfoTip title="Liste de courses">
      <p>Seules les journées en brouillon (prévues) comptent. Les journées validées sont déjà mangées.</p>
      <p>Les quantités sont à acheter : pièces entières, peau et os compris si la part comestible est renseignée dans la fiche de l'aliment.</p>
      <p>« Placard » déduit ce qu'il te reste. À mettre à jour après chaque semaine.</p>
    </InfoTip>
  </div>
</section>

{#if scope === 'foyer'}
  {#if !syncView.online}
    <p class="banner">Disponible en ligne seulement : seules tes journées sont comptées.</p>
  {:else if sharing?.kind === 'none'}
    <p class="banner">Tu ne fais partie d'aucun foyer : seules tes journées sont comptées.</p>
  {:else if sharing?.kind === 'off'}
    <p class="banner">
      Pour voir les journées du foyer, partage d'abord les tiennes : <a href={href('/reglages')}>Réglages, Foyer</a>.
    </p>
  {:else if sharing?.kind === 'on' && sharing.others === 0}
    <p class="banner">Aucun autre membre ne partage ses journées pour l'instant.</p>
  {/if}
  {#if householdError}<p class="banner" role="alert">{householdError}</p>{/if}
{/if}

{#if loading && !list}
  <p class="muted">Chargement…</p>
{:else if list}
  <p class="small muted summary">
    {#each list.counted as c, i (c.id)}{i > 0 ? ' · ' : ''}{c.name} : {c.days} journée{c.days > 1 ? 's' : ''}{/each}
    {#if list.validatedSkipped > 0}
      · {list.validatedSkipped} validée{list.validatedSkipped > 1 ? 's' : ''} non comptée{list.validatedSkipped > 1 ? 's' : ''}{/if}
    {#if list.missing > 0}
      · {list.missing} recette{list.missing > 1 ? 's' : ''} introuvable{list.missing > 1 ? 's' : ''}, non comptée{list.missing > 1 ? 's' : ''}{/if}
  </p>

  {#if list.lines.length === 0}
    <section class="card empty">
      <p>Rien de prévu sur cette période.</p>
      <a class="btn" href={href(`/jour?date=${from}`)}>Prévoir une journée</a>
    </section>
  {:else}
    <section class="card">
      <div class="spread">
        <h2>{remaining} article{remaining > 1 ? 's' : ''}</h2>
        <span class="row">
          {#if checked.size > 0}<button class="ghost small" onclick={() => setChecked([...checked], false)}>Tout décocher</button>{/if}
          <button class="small" disabled={remaining === 0} onclick={share}>Partager</button>
        </span>
      </div>
      {#if isAdmin}
        <button class="primary wide" disabled={remaining === 0} onclick={() => (carrefourOpen = true)}>Préparer mon panier Carrefour</button>
      {/if}
      <button class={['wide', { primary: !isAdmin }]} disabled={remaining === 0} onclick={() => (claudeOpen = true)}>Envoyer à Claude pour Carrefour</button>
      <ul class="items">
        {#each toBuy as l (l.food_id)}
          {const done = $derived(checked.has(l.food_id))}
          <li>
            <label class={{ done }}>
              <input type="checkbox" checked={done} onchange={() => setChecked([l.food_id], !done)} />
              <span class="grow">
                <span class="name">{l.name}</span>
                <span class="small muted">
                  {l.days} journée{l.days > 1 ? 's' : ''}{#if l.adjusted}&nbsp;· prévu : {formatParts(l.parts, l.snapshot)}{/if}
                </span>
              </span>
              <strong class="r num">{buyText(l)}</strong>
            </label>
            {@render stockButton(l)}
          </li>
        {/each}
      </ul>
    </section>
    {#if covered.length > 0}
      <section class="card">
        <h2>Déjà au placard</h2>
        <ul class="items">
          {#each covered as l (l.food_id)}
            <li>
              <span class="covered">
                <span class="grow"><span class="name">{l.name}</span><span class="small muted">prévu : {formatParts(l.parts, l.snapshot)}</span></span>
              </span>
              {@render stockButton(l)}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/if}
{/if}

{#snippet stockButton(l: PurchaseLine)}
  <button class="ghost small stock" aria-label="Placard, {l.name}{l.stock ? ` : ${stockText(l)}` : ''}" onclick={() => openStock(l)}>
    {#if l.stock}<span>{stockText(l)}</span><span class="muted">{formatAgoFr(l.stock.at)}</span>{:else}Placard{/if}
  </button>
{/snippet}

<BottomSheet open={stockOpen} title={stockEdit?.line.name ?? 'Placard'} onclose={() => (stockOpen = false)}>
  {#if stockEdit}
    <form onsubmit={submitStock} novalidate>
      <div class="field">
        <label for="stock">Il me reste ({unitOptionLabel(stockEdit.unit, stockEdit.line.snapshot)})</label>
        <input id="stock" inputmode="decimal" bind:value={stockEdit.text} autocomplete="off" />
        <span class="small muted">Tel qu'acheté, non cuit. Prévu sur la période : {formatParts(stockEdit.line.parts, stockEdit.line.snapshot)}.</span>
      </div>
      <div class="row">
        <button class="primary" type="submit">Enregistrer</button>
        {#if stockEdit.line.stock}<button type="button" onclick={() => saveStock(null)}>Plus rien</button>{/if}
      </div>
    </form>
  {/if}
</BottomSheet>

{#if isAdmin}
  <CarrefourSheet
    open={carrefourOpen}
    lines={toBuy.filter((l) => !checked.has(l.food_id))}
    {foods}
    {pantry}
    onclose={() => (carrefourOpen = false)}
    onbought={(ids) => void setChecked(ids, true)}
  />
{/if}

<BottomSheet open={claudeOpen} title="Envoyer à Claude" onclose={() => (claudeOpen = false)}>
  <form onsubmit={sendToClaude} novalidate>
    <p class="small muted">
      Claude prépare le panier, tu choisis le créneau et tu paies sur Carrefour.fr. Active d'abord le connecteur Carrefour dans les réglages de Claude.
    </p>
    <div class="field">
      <label for="cp">Code postal de livraison</label>
      <input id="cp" inputmode="numeric" autocomplete="postal-code" bind:value={postalCode} />
    </div>
    <div class="field">
      <label for="notes">Mes préférences</label>
      <textarea id="notes" rows="3" maxlength="500" placeholder="Marque Carrefour par défaut, œufs plein air…" bind:value={notes}></textarea>
    </div>
    <p class="small muted">{remaining} article{remaining > 1 ? 's' : ''}, sans les articles cochés. Le message contient ta liste, ce code postal et ces préférences.</p>
    <button class="primary wide" type="submit">Envoyer</button>
  </form>
</BottomSheet>

<style>
  .weeks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.4rem;
    margin-top: 0.6rem;
  }
  .weeks button {
    background: var(--surface-2);
    border-color: transparent;
  }
  .weeks button.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .wide {
    width: 100%;
    margin-top: 0.5rem;
  }
  .items li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .covered {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 54px;
    align-items: center;
  }
  .stock {
    flex: none;
    flex-direction: column;
    gap: 0;
    min-width: 76px;
    padding: 0.25rem 0.4rem;
    font-size: 0.78rem;
  }
  .period {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
  }
  .period input {
    min-width: 0;
    width: 100%;
  }
  .scope {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.4rem;
    margin: 0.75rem 0 0.25rem;
  }
  .scope button {
    background: var(--surface-2);
    border-color: transparent;
  }
  .scope button.on {
    background: var(--accent);
    color: var(--accent-text);
  }
  .summary {
    margin: 0.25rem 0.25rem 0.75rem;
  }
  .empty {
    text-align: center;
  }
  .items {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
  }
  .items li + li {
    border-top: 1px solid var(--border);
  }
  .items label {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 0.7rem;
    min-height: 54px;
    padding: 0.35rem 0;
    cursor: pointer;
  }
  .items input {
    width: 22px;
    height: 22px;
    flex: none;
  }
  .items .grow {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .name {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .r {
    text-align: right;
    max-width: 45%;
  }
  .done .name,
  .done .r {
    text-decoration: line-through;
    color: var(--muted);
  }
  .error-text {
    color: var(--danger);
  }
</style>

<script lang="ts">
  /** Liste de courses (SPEC v1.11 §2) : journées en brouillon d'une période, pour moi ou pour le foyer. */
  import { cloudEnabled } from '../../cloud/config';
  import { loadHouseholdDays, sharingState, type SharingState } from '../../cloud/householdDays';
  import { syncView } from '../../cloud/session.svelte';
  import { repos } from '../../data';
  import { formatParts, hintFor } from '../../domain/amountFormat';
  import { addDays, formatDateFr, isIsoDate, todayLocal } from '../../domain/dates';
  import { recipeVersionIds } from '../../domain/foodEntries';
  import { shoppingList, shoppingText, validatePeriod, type PersonDays, type ShoppingList } from '../../domain/shopping';
  import type { RecipeVersion } from '../../domain/types';
  import { shareOrCopyText } from '../../platform';
  import { href, replace, route } from '../router.svelte';
  import { data } from '../store.svelte';
  import InfoTip from '../components/InfoTip.svelte';
  import { errorText, notify } from '../toast.svelte';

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
  let checked = $state(new Set<string>());

  const storageKey = $derived(`repeat-courses:${scope}:${from}:${to}`);

  function setQuery(next: { du?: string; au?: string; pour?: Scope }) {
    const foyer = (next.pour ?? scope) === 'foyer';
    const q = new URLSearchParams({ du: next.du ?? from, au: next.au ?? to, ...(foyer ? { pour: 'foyer' } : {}) });
    replace(`/courses?${q.toString()}`);
  }

  $effect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      checked = new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      checked = new Set();
    }
  });

  function toggle(id: string) {
    checked = checked.has(id) ? new Set([...checked].filter((x) => x !== id)) : new Set([...checked, id]);
    saveChecked();
  }

  function uncheckAll() {
    checked = new Set();
    saveChecked();
  }

  function saveChecked() {
    try {
      if (checked.size === 0) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify([...checked]));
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
    if (f !== from || t !== to || s !== scope) return;
    list = shoppingList(people, versions, f, t);
    loading = false;
  }

  async function share() {
    if (!list) return;
    const text = `Courses du ${formatDateFr(from)} au ${formatDateFr(to)}\n${shoppingText(list.lines, checked)}`;
    const res = await shareOrCopyText(text);
    if (res === 'copied') notify('Liste copiée.');
    else if (res === 'failed') notify('Partage impossible sur cet appareil.', 'error');
  }

  const remaining = $derived(list ? list.lines.filter((l) => !checked.has(l.food_id)).length : 0);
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
          {#if checked.size > 0}<button class="ghost small" onclick={uncheckAll}>Tout décocher</button>{/if}
          <button class="small" onclick={share}>Partager</button>
        </span>
      </div>
      <ul class="items">
        {#each list.lines as l (l.food_id)}
          {const hint = $derived(hintFor(l.parts, l.snapshot))}
          {const done = $derived(checked.has(l.food_id))}
          <li>
            <label class={{ done }}>
              <input type="checkbox" checked={done} onchange={() => toggle(l.food_id)} />
              <span class="grow">
                <span class="name">{l.name}</span>
                <span class="small muted">{l.days} journée{l.days > 1 ? 's' : ''}</span>
              </span>
              <span class="r num">
                <strong>{formatParts(l.parts, l.snapshot)}</strong>
                {#if hint}<span class="muted small">({hint})</span>{/if}
              </span>
            </label>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/if}

<style>
  .period {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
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
    display: flex;
    flex-direction: column;
  }
  .done .name,
  .done strong {
    text-decoration: line-through;
    color: var(--muted);
  }
  .error-text {
    color: var(--danger);
  }
</style>

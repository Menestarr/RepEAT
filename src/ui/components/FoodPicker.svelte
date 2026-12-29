<script lang="ts">
  /**
   * Recherche d'un aliment : mes aliments, puis produits scannés de la base commune (SPEC v1.7 §3.4, avec un compte
   * et en ligne), puis aliments génériques et Ciqual.
   */
  import { repos } from '../../data';
  import type { CiqualFood } from '../../ciqual/format';
  import { searchCiqual } from '../../ciqual/load';
  import { buildNamedIndex, queryTokens, search } from '../../ciqual/search';
  import { searchGeneric, type GenericFood } from '../../generic/foods';
  import { fmtInt } from '../../domain/format';
  import type { Food } from '../../domain/types';
  import { isSignedIn } from '../../cloud/session.svelte';
  import type { CommunityResult } from '../../off/community';
  import { attempt, errorText, notify } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import Icon from './Icon.svelte';
  import OffReview from './OffReview.svelte';
  import ScanSheet from './ScanSheet.svelte';

  let {
    onpick,
    label = 'Ajouter un aliment',
    exclude = [],
    oncreate,
    scan = false,
    id = 'food-q',
  }: {
    onpick: (food: Food) => void;
    /** Identifiant du champ (plusieurs sélecteurs dans une page). */
    id?: string;
    label?: string;
    exclude?: string[];
    /**
     * Si fourni, affiche « Créer un aliment personnalisé » (l'appelant gère la navigation et le retour).
     * `barcode` : création après un scan sans résultat (SPEC v1.5 §4.3).
     */
    oncreate?: (barcode?: string) => void;
    /** Bouton « Scanner » (avec un compte connecté). */
    scan?: boolean;
  } = $props();

  let scanning = $state(false);

  let query = $state('');
  let local = $state<Food[]>([]);
  let ciqual = $state<CiqualFood[]>([]);
  let generic = $state<GenericFood[]>([]);
  let ciqualError = $state('');
  let community = $state.raw<CommunityResult[]>([]);
  /** Produit de la base commune en cours de vérification avant ajout. */
  let reviewing = $state.raw<CommunityResult | null>(null);
  let seq = 0;

  /** Base commune : silencieuse en cas d'échec (hors ligne, serveur), les autres résultats suffisent. */
  async function searchCommunity(q: string, known: Set<string>): Promise<CommunityResult[]> {
    if (!isSignedIn() || !navigator.onLine) return [];
    try {
      const [{ searchProducts }, { supabase }] = await Promise.all([import('../../off/community'), import('../../cloud/client')]);
      const client = supabase();
      if (!client) return [];
      return (await searchProducts(q, client)).filter((r) => !known.has(r.product.barcode));
    } catch (e) {
      console.warn('Base commune :', errorText(e));
      return [];
    }
  }

  $effect(() => {
    const q = query;
    const n = ++seq;
    if (queryTokens(q).join('').length < 2) {
      local = [];
      ciqual = [];
      generic = [];
      community = [];
      return;
    }
    const t = setTimeout(async () => {
      const foods = await repos().foods.list();
      const l = search(
        buildNamedIndex(
          foods.filter((f) => !exclude.includes(f.id)),
          (f) => f.name,
        ),
        q,
        15,
      );
      const barcodes = new Set(foods.map((f) => f.barcode).filter((b): b is string => !!b));
      // Réseau : n'attend pas, les résultats locaux s'affichent d'abord.
      void searchCommunity(q, barcodes).then((c) => {
        if (n === seq) community = c;
      });
      const codes = new Set(foods.map((f) => f.ciqual_code).filter(Boolean));
      const genericCodes = new Set(foods.map((f) => f.generic_code).filter(Boolean));
      const g = searchGeneric(q).filter((x) => !genericCodes.has(x.code));
      let c: CiqualFood[] = [];
      try {
        c = (await searchCiqual(q, 25)).filter((x) => !codes.has(x.code));
        ciqualError = '';
      } catch (e) {
        ciqualError = errorText(e);
      }
      if (n !== seq) return;
      local = l;
      generic = g;
      ciqual = c;
    }, 150);
    return () => clearTimeout(t);
  });

  /** Valeurs non confirmées par une deuxième source et suspectes, ou contestées. */
  function needsCheck({ community, status }: CommunityResult): boolean {
    if (!status) return community?.status === 'proposed';
    return status.disputed || status.trust === 'proposed' || status.trust === 'suspect';
  }

  function pick(f: Food) {
    query = '';
    onpick(f);
  }

  async function pickCiqual(c: CiqualFood) {
    const f = await attempt(() => repos().foods.fromCiqual(c));
    if (f) pick(f);
  }

  async function pickGeneric(g: GenericFood) {
    const f = await attempt(() => repos().foods.fromGeneric(g));
    if (f) pick(f);
  }
</script>

<div class="picker">
  <label for={id}>{label}</label>
  <div class="row">
    <input {id} class="grow" type="search" placeholder={isSignedIn() ? 'Mes aliments, produits scannés, Ciqual' : 'Mes aliments et Ciqual'} bind:value={query} autocomplete="off" autocorrect="off" spellcheck="false" />
    {#if scan && isSignedIn()}
      <button type="button" onclick={() => (scanning = true)}><Icon name="scan" size={20} /> Scanner</button>
    {/if}
  </div>
  {#if local.length > 0 || community.length > 0 || generic.length > 0 || ciqual.length > 0 || ciqualError}
    <ul class="list results card">
      {#each local as f (f.id)}
        <li>
          <button type="button" class="ghost item" onclick={() => pick(f)}>
            <span class="grow">{f.name}</span>
            {#if f.kcal_100g === null}
              <span class="badge danger">kcal manquant</span>
            {:else}
              <span class="small muted num">{fmtInt(f.kcal_100g)} kcal</span>
            {/if}
          </button>
        </li>
      {/each}
      {#each community as c (c.product.barcode)}
        <li>
          <button type="button" class="ghost item" onclick={() => (reviewing = c)}>
            <span class="grow">
              {c.product.name ?? c.product.brand}
              {#if c.product.brand && c.product.name}<span class="small muted">{c.product.brand}</span>{/if}
              <span class="badge">Produit</span>
              {#if needsCheck(c)}<span class="badge warn">À vérifier</span>{/if}
            </span>
            {#if c.product.kcal_100g === null}
              <span class="badge danger">kcal manquant</span>
            {:else}
              <span class="small muted num">{fmtInt(c.product.kcal_100g)} kcal{c.product.per === '100ml' ? '/100 ml' : ''}</span>
            {/if}
          </button>
        </li>
      {/each}
      {#each generic as g (g.code)}
        <li>
          <button type="button" class="ghost item" onclick={() => pickGeneric(g)}>
            <span class="grow">{g.name} <span class="badge">Indicatif</span></span>
            <span class="small muted num">{fmtInt(g.kcal)} kcal</span>
          </button>
        </li>
      {/each}
      {#each ciqual as c (c.code)}
        <li>
          <button type="button" class="ghost item" onclick={() => pickCiqual(c)}>
            <span class="grow">{c.name} <span class="badge">Ciqual</span></span>
            {#if c.kcal === null}
              <span class="badge danger">kcal manquant</span>
            {:else}
              <span class="small muted num">{fmtInt(c.kcal)} kcal</span>
            {/if}
          </button>
        </li>
      {/each}
      {#if ciqualError}<li class="small muted">{ciqualError}</li>{/if}
    </ul>
  {/if}
  {#if oncreate}
    <button type="button" class="ghost small create" onclick={() => oncreate()}>+ Créer un aliment personnalisé</button>
  {/if}
</div>

<BottomSheet open={reviewing !== null} title="Vérifier le produit" onclose={() => (reviewing = null)}>
  {#if reviewing}
    {#key reviewing.product.barcode}
      <OffReview
        product={reviewing.product}
        community={reviewing.community}
        status={reviewing.status}
        fromSearch
        cancelLabel="Annuler"
        oncancel={() => (reviewing = null)}
        onsave={(f) => {
          reviewing = null;
          if (exclude.includes(f.id)) notify(`« ${f.name} » est déjà dans la liste.`);
          else pick(f);
        }}
      />
    {/key}
  {/if}
</BottomSheet>

{#if scan}
  <ScanSheet
    open={scanning}
    onclose={() => (scanning = false)}
    onfood={(f) => {
      scanning = false;
      if (exclude.includes(f.id)) notify(`« ${f.name} » est déjà dans la liste.`);
      else pick(f);
    }}
    oncreate={(code) => {
      scanning = false;
      oncreate?.(code);
    }}
  />
{/if}

<style>
  .results {
    max-height: 50vh;
    overflow-y: auto;
    padding: 0 0.5rem;
    margin-top: 0.4rem;
  }
  .create {
    margin-top: 0.4rem;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .item {
    width: 100%;
    justify-content: space-between;
    text-align: left;
    padding: 0.3rem 0.25rem;
  }
</style>

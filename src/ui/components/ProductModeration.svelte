<script lang="ts">
  /**
   * Produits de la base commune à trancher (SPEC v1.26 §6), dans l'écran Administration : contestés, proposés par un seul
   * compte, douteux et déjà scannés. Choisir une source remplit le formulaire ; valider fixe les valeurs pour tous.
   */
  import type { AdminProduct, AdminValues } from '../../../supabase/functions/reel-admin/admin';
  import { AdminError, decideProduct, listProducts, unlockProduct } from '../../admin/api';
  import { canonicalBarcode } from '../../domain/barcode';
  import { fmt1, numberText, parseNumber } from '../../domain/format';
  import { macroIssue } from '../../domain/macroCheck';
  import { notify } from '../toast.svelte';
  import NutrientFields, { type NutrientTexts } from './NutrientFields.svelte';

  const STATUS: Record<string, string> = {
    verified: 'Vérifié',
    confirmed: 'Confirmé',
    imported: 'Open Food Facts',
    suspect: 'Douteux',
    proposed: 'Proposé',
  };

  let products = $state.raw<AdminProduct[] | null>(null);
  let error = $state('');
  let busy = $state(false);
  let code = $state('');
  /** Code-barres affiché seul ; null : file d'attente. */
  let searched = $state<string | null>(null);

  let editing = $state<string | null>(null);
  let name = $state('');
  let brand = $state('');
  let per = $state<'100g' | '100ml'>('100g');
  let texts = $state<NutrientTexts>({ kcal: '', prot: '', carb: '', fat: '' });

  const client = async () => (await import('../../cloud/client')).supabase();
  const message = (e: unknown) => (e instanceof AdminError ? e.message : 'Action impossible pour le moment, réessayez plus tard.');

  const numbers = $derived({
    kcal: parseNumber(texts.kcal),
    prot: parseNumber(texts.prot),
    carb: parseNumber(texts.carb),
    fat: parseNumber(texts.fat),
  });
  const issue = $derived(macroIssue(numbers, per));

  async function load(barcode: string | null = searched) {
    error = '';
    busy = true;
    try {
      products = await listProducts(await client(), barcode ?? undefined);
      searched = barcode;
      editing = null;
    } catch (e) {
      error = message(e);
    } finally {
      busy = false;
    }
  }
  void load();

  function search(e: SubmitEvent) {
    e.preventDefault();
    if (code.trim() === '') return void load(null);
    const c = canonicalBarcode(code);
    if (c) void load(c);
    else error = 'Code-barres invalide.';
  }

  function fill(v: AdminValues) {
    const str = (n: number | null) => (n === null ? '' : numberText(n));
    texts = { kcal: str(v.kcal), prot: str(v.prot), carb: str(v.carb), fat: str(v.fat) };
    per = v.per;
  }

  function edit(p: AdminProduct) {
    editing = p.barcode;
    name = p.name;
    brand = p.brand ?? '';
    fill(p.values);
  }

  async function act(action: () => Promise<void>, done: string) {
    busy = true;
    try {
      await action();
      notify(done);
      await load();
    } catch (e) {
      notify(message(e), 'error');
    } finally {
      busy = false;
    }
  }

  function decide(e: SubmitEvent, barcode: string) {
    e.preventDefault();
    const { kcal, prot, carb, fat } = numbers;
    if (kcal === null || prot === null || carb === null || fat === null) return;
    void act(
      async () => decideProduct(await client(), { barcode, name: name.trim(), brand: brand.trim() || null, kcal, prot, carb, fat, per }),
      'Produit vérifié.',
    );
  }

  const unlock = (barcode: string) => act(async () => unlockProduct(await client(), barcode), 'Produit déverrouillé.');
</script>

{#snippet line(label: string, v: AdminValues)}
  <button type="button" class="ghost source" onclick={() => fill(v)}>
    <span>{label}</span>
    <span class="small num">
      {v.kcal === null ? '?' : fmt1(v.kcal)} kcal · P {v.prot === null ? '?' : fmt1(v.prot)} · G {v.carb === null ? '?' : fmt1(v.carb)} · L
      {v.fat === null ? '?' : fmt1(v.fat)}{v.per === '100ml' ? ' /100 ml' : ''}
    </span>
  </button>
{/snippet}

<section class="card">
  <h2>Produits à trancher{products && searched === null ? ` (${products.length}${products.length === 50 ? ' ou plus' : ''})` : ''}</h2>
  <p class="small muted">
    Produits contestés, saisis par un seul compte, ou douteux et déjà scannés. Vos valeurs s'appliquent à tous et ne
    changent plus, sauf déverrouillage.
  </p>
  <form class="field" onsubmit={search} novalidate>
    <label for="mod-code">Corriger un produit par son code-barres</label>
    <div class="row">
      <input id="mod-code" class="grow" inputmode="numeric" autocomplete="off" bind:value={code} placeholder="Vide : produits à trancher" />
      <button type="submit" disabled={busy}>Afficher</button>
    </div>
  </form>
  {#if error}
    <p class="small warn-text" role="alert">{error}</p>
    <button type="button" onclick={() => load()}>Réessayer</button>
  {:else if products === null}
    <p class="muted">Chargement…</p>
  {:else if products.length === 0}
    <p class="muted">{searched ? 'Produit absent de la base commune : scannez-le d’abord.' : 'Rien à trancher.'}</p>
  {:else}
    <ul class="list">
      {#each products as p (p.barcode)}
        <li class="product">
          <div class="row wrap">
            <span class="grow">
              {p.name}
              {#if p.brand}<span class="small muted">· {p.brand}</span>{/if}
              <span class={['badge', p.status !== 'verified' && p.status !== 'confirmed' && 'warn']}>{STATUS[p.status] ?? p.status}</span>
              {#if p.disputed}<span class="badge danger">Contesté</span>{/if}
              <span class="small muted">{p.barcode} · {p.scans} scan{p.scans > 1 ? 's' : ''}</span>
            </span>
            {#if editing !== p.barcode}
              <button type="button" disabled={busy} aria-label="Examiner {p.name}" onclick={() => edit(p)}>Examiner</button>
            {/if}
          </div>
          {#if editing === p.barcode}
            <p class="small muted">Toucher une ligne pour reprendre ses valeurs :</p>
            {@render line('Affiché', p.values)}
            {#if p.off}{@render line('Open Food Facts', p.off)}{/if}
            {#each p.proposals as v, i (i)}
              {@render line(`${v.count} compte${v.count > 1 ? 's' : ''}`, v)}
            {/each}
            <form onsubmit={(e) => decide(e, p.barcode)} novalidate>
              <div class="field"><label for="mod-name">Nom</label><input id="mod-name" maxlength="120" autocomplete="off" bind:value={name} /></div>
              <div class="field"><label for="mod-brand">Marque</label><input id="mod-brand" maxlength="80" autocomplete="off" bind:value={brand} /></div>
              <div class="field">
                <label for="mod-per">Valeurs pour</label>
                <select id="mod-per" bind:value={per}><option value="100g">100 g</option><option value="100ml">100 ml</option></select>
              </div>
              <NutrientFields bind:values={texts} idPrefix="mod-" />
              {#if issue === 'incomplete'}
                <p class="small warn-text">Toutes les valeurs sont obligatoires.</p>
              {:else if issue === 'impossible'}
                <p class="small warn-text">Les macros dépassent 100 g pour 100 g.</p>
              {:else if issue === 'energy'}
                <p class="small warn-text">Les kcal ne correspondent pas aux macros : vérifiez avant de valider.</p>
              {/if}
              <div class="row wrap">
                <button class="primary" type="submit" disabled={busy || !name.trim() || issue === 'incomplete' || issue === 'impossible'}>Valider pour tous</button>
                {#if p.status === 'verified'}<button type="button" disabled={busy} onclick={() => unlock(p.barcode)}>Déverrouiller</button>{/if}
                <button type="button" class="ghost" onclick={() => (editing = null)}>Fermer</button>
              </div>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .grow {
    flex: 1;
    min-width: 0;
  }
  .product {
    display: block;
    padding: 0.6rem 0;
  }
  .source {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
    width: 100%;
    text-align: left;
  }
  .warn-text {
    color: var(--warn);
  }
</style>

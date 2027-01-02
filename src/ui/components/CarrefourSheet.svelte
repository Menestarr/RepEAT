<script lang="ts">
  /**
   * Panier Carrefour (SPEC v1.28), administrateurs seulement : magasin ou livraison, produit associé à chaque aliment,
   * nombre de paquets, puis lien du panier. Le créneau et le paiement restent sur Carrefour.fr.
   */
  import { findStores, prepareCart } from '../../admin/carrefour';
  import { AdminError } from '../../admin/api';
  import { MAX_ADDRESS, MAX_ITEMS, MAX_QUANTITY, type CarrefourCart, type CarrefourStore, type ServiceType } from '../../../supabase/functions/carrefour-cart/carrefour';
  import { repos } from '../../data';
  import { numberText, parseNumber } from '../../domain/format';
  import { buyText, stockUnit, type PurchaseLine } from '../../domain/purchase';
  import { isCooked, packagingDiffers, packsFor, productCode } from '../../domain/storeProduct';
  import type { Food, PantryItem, Stock, StoreProduct } from '../../domain/types';
  import { hasUnitWeight, unitOptionLabel } from '../../domain/units';
  import { attempt, notify } from '../toast.svelte';
  import BarcodeCamera from './BarcodeCamera.svelte';
  import BottomSheet from './BottomSheet.svelte';

  let {
    open,
    lines,
    foods,
    pantry,
    onclose,
    onbought,
  }: {
    open: boolean;
    /** Articles à acheter, non cochés. */
    lines: PurchaseLine[];
    foods: ReadonlyMap<string, Food | undefined>;
    pantry: ReadonlyMap<string, PantryItem>;
    onclose: () => void;
    /** Coche les aliments mis au panier. */
    onbought: (foodIds: string[]) => void;
  } = $props();

  const client = async () => (await import('../../cloud/client')).supabase();
  const message = (e: unknown) => (e instanceof AdminError ? e.message : 'Action impossible pour le moment, réessayez plus tard.');
  const price = (n: number) => `${n.toFixed(2).replace('.', ',')}\u00a0€`;

  let busy = $state<'stores' | 'cart' | null>(null);
  let error = $state('');

  // ---------- Magasin ----------

  let store = $state.raw<CarrefourStore | null>(null);
  let query = $state('');
  let service = $state<ServiceType>('LAD');
  let stores = $state.raw<CarrefourStore[]>([]);
  let changing = $state(false);

  $effect(() => {
    if (!open) return;
    error = '';
    cart = null;
    void repos()
      .settings.get()
      .then((s) => {
        store = s.carrefour_store ?? null;
        query = s.carrefour_query ?? '';
        service = store?.service_type ?? 'LAD';
        changing = !store;
      });
  });

  async function searchStores(e: SubmitEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    busy = 'stores';
    error = '';
    stores = [];
    try {
      const found = await findStores(await client(), service, query);
      if (service === 'LAD') await chooseStore(found[0]!);
      else stores = found;
    } catch (err) {
      error = message(err);
    } finally {
      busy = null;
    }
  }

  async function chooseStore(s: CarrefourStore) {
    await attempt(() => repos().settings.set({ carrefour_store: { ...s }, carrefour_query: query.trim() }));
    store = s;
    stores = [];
    changing = false;
  }

  // ---------- Produits associés ----------

  /** Nombre de paquets corrigé à la main ; 0 : article retiré de ce panier. */
  let adjusted = $state<Record<string, number>>({});

  const rows = $derived(
    lines.map((l) => {
      const product = pantry.get(l.food_id)?.product;
      const computed = product ? packsFor(l, product) : null;
      return { line: l, product, packs: computed === null ? null : Math.min(MAX_QUANTITY, adjusted[l.food_id] ?? computed) };
    }),
  );
  const ready = $derived(rows.filter((r) => r.product && r.packs !== null));
  const missing = $derived(rows.filter((r) => !r.product || r.packs === null));
  const wanted = $derived(ready.filter((r) => r.packs! > 0));

  const setPacks = (id: string, n: number) => (adjusted[id] = Math.max(0, Math.min(MAX_QUANTITY, n)));

  let edit = $state<{ line: PurchaseLine; code: string; quantity: string; unit: Stock['unit']; product?: StoreProduct } | null>(null);
  let scanning = $state(false);
  let editError = $state('');

  function openEdit(l: PurchaseLine, p?: StoreProduct) {
    edit = {
      line: l,
      code: p?.gtin ?? foods.get(l.food_id)?.barcode ?? '',
      quantity: p ? numberText(p.quantity) : '',
      unit: p?.unit ?? stockUnit(l),
      ...(p ? { product: p } : {}),
    };
    scanning = false;
    editError = '';
  }

  async function saveEdit(e: SubmitEvent) {
    e.preventDefault();
    if (!edit) return;
    const gtin = productCode(edit.code);
    if (!gtin) return void (editError = 'Code-barres invalide : vérifie les chiffres, ou colle le lien du produit sur Carrefour.fr.');
    const quantity = parseNumber(edit.quantity);
    if (quantity === null || quantity <= 0) return void (editError = 'Indique le contenu du paquet.');
    const { line, unit, product } = edit;
    const same = product?.gtin === gtin ? { name: product.name, packaging: product.packaging } : {};
    const next: StoreProduct = { gtin, quantity, unit, ...(same.name ? { name: same.name } : {}), ...(same.packaging ? { packaging: same.packaging } : {}) };
    if (packsFor(line, next) === null) return void (editError = 'Cette unité ne se compare pas à la quantité prévue.');
    const ok = await attempt(async () => {
      await repos().pantry.setProduct(line.food_id, next);
      return true;
    });
    if (!ok) return;
    delete adjusted[line.food_id];
    edit = null;
  }

  async function removeProduct() {
    if (!edit) return;
    const id = edit.line.food_id;
    await attempt(() => repos().pantry.setProduct(id, null));
    edit = null;
  }

  // ---------- Panier ----------

  let cart = $state.raw<CarrefourCart | null>(null);
  let sent = $state.raw<{ food_id: string; name: string; gtin: string; product: StoreProduct }[]>([]);
  const refused = $derived(cart ? sent.filter((s) => cart!.rejected.includes(s.gtin)) : []);
  const asked = (gtin: string) => items.reduce((t, i) => t + (i.gtin === gtin ? i.quantity : 0), 0);
  const reduced = $derived(cart ? cart.lines.filter((l) => l.quantity !== asked(l.gtin)) : []);
  let items = $state.raw<{ gtin: string; quantity: number }[]>([]);

  async function prepare() {
    if (!store || wanted.length === 0 || busy) return;
    busy = 'cart';
    error = '';
    sent = wanted.map((r) => ({ food_id: r.line.food_id, name: r.line.name, gtin: r.product!.gtin, product: r.product! }));
    items = wanted.map((r) => ({ gtin: r.product!.gtin, quantity: r.packs! }));
    try {
      const c = await prepareCart(await client(), store, items);
      cart = c;
      // Nom et format donnés par Carrefour : gardés pour reconnaître le produit la prochaine fois.
      for (const s of sent) {
        const l = c.lines.find((x) => x.gtin === s.gtin);
        if (!l || (l.name === s.product.name && l.packaging === (s.product.packaging ?? ''))) continue;
        await attempt(() => repos().pantry.setProduct(s.food_id, { ...s.product, name: l.name, ...(l.packaging ? { packaging: l.packaging } : {}) }));
      }
    } catch (e) {
      error = message(e);
    } finally {
      busy = null;
    }
  }

  function markBought() {
    if (!cart) return;
    onbought(sent.filter((s) => !cart!.rejected.includes(s.gtin)).map((s) => s.food_id));
    notify('Articles cochés.');
    onclose();
  }
</script>

<BottomSheet {open} title={edit ? edit.line.name : 'Panier Carrefour'} {onclose}>
  {#if edit}
    <form onsubmit={saveEdit} novalidate>
      {#if scanning}
        <BarcodeCamera
          ondetect={(code) => {
            if (edit) edit.code = code;
            scanning = false;
          }}
          onerror={() => {
            scanning = false;
            editError = 'Caméra indisponible : saisis le code.';
          }}
        />
      {/if}
      <div class="field">
        <label for="cf-code">Code-barres, ou lien du produit sur Carrefour.fr</label>
        <div class="row">
          <input id="cf-code" class="grow" autocomplete="off" bind:value={edit.code} />
          <button type="button" onclick={() => (scanning = !scanning)}>{scanning ? 'Fermer' : 'Scanner'}</button>
        </div>
      </div>
      <div class="field">
        <label for="cf-quantity">Contenu d'un paquet</label>
        <div class="row">
          <input id="cf-quantity" class="grow" inputmode="decimal" autocomplete="off" bind:value={edit.quantity} />
          <select aria-label="Unité" bind:value={edit.unit}>
            {#each (hasUnitWeight(edit.line.snapshot) ? ['u', 'g', 'ml'] : ['g', 'ml']) as u (u)}
              <option value={u}>{unitOptionLabel(u as Stock['unit'], edit.line.snapshot)}</option>
            {/each}
          </select>
        </div>
        <span class="small muted">
          À acheter : {buyText(edit.line)}.
          {#if isCooked(edit.line.name)}Cette quantité est un poids cuit : indique ce que donne le paquet une fois cuit.{/if}
        </span>
      </div>
      {#if editError}<p class="small error-text" role="alert">{editError}</p>{/if}
      <div class="row">
        <button class="primary" type="submit">Enregistrer</button>
        <button type="button" onclick={() => (edit = null)}>Annuler</button>
        {#if edit.product}<button type="button" class="ghost danger" onclick={removeProduct}>Dissocier</button>{/if}
      </div>
    </form>
  {:else if cart}
    <p>
      <strong>{cart.lines.length} produit{cart.lines.length > 1 ? 's' : ''}{#if cart.total !== null}, {price(cart.total)}{/if}</strong>
      {#if cart.deliveryFee}<span class="small muted">+ {price(cart.deliveryFee)} de livraison</span>{/if}
    </p>
    {#if store?.minOrder && cart.total !== null && cart.total < store.minOrder}
      <p class="banner">Minimum de commande : {price(store.minOrder)}.</p>
    {/if}
    {#if refused.length > 0}
      <p class="banner" role="alert">Non vendu ici ou en rupture : {refused.map((r) => r.name).join(', ')}.</p>
    {/if}
    {#if reduced.length > 0}
      <p class="banner" role="alert">Quantité limitée par Carrefour : {reduced.map((l) => `${l.name} (${l.quantity})`).join(', ')}.</p>
    {/if}
    <ul class="items">
      {#each cart.lines as l (l.gtin)}
        <li>
          <span class="grow"><span class="name">{l.name}</span><span class="small muted">{l.quantity} × {l.packaging || 'article'}</span></span>
          {#if l.price !== null}<span class="num">{price(l.price)}</span>{/if}
        </li>
      {/each}
    </ul>
    {#if cart.lines.length > 0}
      <a class="btn primary wide" href={cart.link} target="_blank" rel="noopener noreferrer">Ouvrir mon panier Carrefour</a>
      <p class="small muted">Connecte-toi sur Carrefour.fr : les articles s'ajoutent à ton panier. Tu choisis le créneau et tu paies là-bas.</p>
      <button class="wide" onclick={markBought}>Cocher ces articles dans ma liste</button>
    {:else}
      <button class="wide" onclick={() => (cart = null)}>Retour</button>
    {/if}
  {:else}
    {#if changing}
      <form onsubmit={searchStores} novalidate>
        <div class="two" role="radiogroup" aria-label="Mode">
          {#each [{ v: 'LAD', t: 'Livraison' }, { v: 'DRIVE', t: 'Drive' }] as m (m.v)}
            <button type="button" role="radio" aria-checked={service === m.v} class={{ on: service === m.v }} onclick={() => { service = m.v as ServiceType; stores = []; }}>{m.t}</button>
          {/each}
        </div>
        <div class="field">
          <label for="cf-query">{service === 'LAD' ? 'Adresse de livraison complète' : 'Ville ou code postal'}</label>
          <input id="cf-query" maxlength={MAX_ADDRESS} autocomplete={service === 'LAD' ? 'street-address' : 'postal-code'} bind:value={query} />
          <span class="small muted">Gardée sur cet appareil, envoyée à Carrefour par Claude pour trouver le magasin.</span>
        </div>
        <button class="primary wide" type="submit" disabled={busy !== null || !query.trim()}>{busy === 'stores' ? 'Recherche…' : 'Rechercher'}</button>
        {#if store}<button type="button" class="ghost wide" onclick={() => (changing = false)}>Garder {store.name}</button>{/if}
      </form>
      {#if stores.length > 0}
        <ul class="items">
          {#each stores as s (s.facility_service_id)}
            <li><button class="wide" onclick={() => chooseStore(s)}>{s.name}{s.city ? `, ${s.city}` : ''}</button></li>
          {/each}
        </ul>
      {/if}
    {:else if store}
      <div class="spread">
        <span><strong>{store.service_type === 'LAD' ? 'Livraison' : 'Drive'}</strong> <span class="small muted">{store.name}</span></span>
        <button class="ghost small" disabled={busy !== null} onclick={() => (changing = true)}>Changer</button>
      </div>
      {#if missing.length > 0}
        <h3>À associer une fois ({missing.length})</h3>
        <ul class="items">
          {#each missing as r (r.line.food_id)}
            <li>
              <span class="grow"><span class="name">{r.line.name}</span><span class="small muted">{buyText(r.line)}</span></span>
              <button class="small" disabled={busy !== null} onclick={() => openEdit(r.line, r.product)}>Associer</button>
            </li>
          {/each}
        </ul>
      {/if}
      {#if ready.length > 0}
        <h3>Prêts ({wanted.length})</h3>
        <ul class="items">
          {#each ready as r (r.line.food_id)}
            <li>
              <button class="ghost product" disabled={busy !== null} onclick={() => openEdit(r.line, r.product)}>
                <span class="name">{r.line.name}</span>
                <span class="small muted">{r.product!.name ?? `Code ${r.product!.gtin}`} · {buyText(r.line)}</span>
                {#if packagingDiffers(r.product!)}<span class="small error-text">Carrefour annonce {r.product!.packaging} : vérifie le contenu.</span>{/if}
              </button>
              <span class="stepper">
                <button class="small" aria-label="Moins de {r.line.name}" disabled={busy !== null || r.packs === 0} onclick={() => setPacks(r.line.food_id, r.packs! - 1)}>−</button>
                <span class="num" aria-label="{r.packs} paquets">{r.packs}</span>
                <button class="small" aria-label="Plus de {r.line.name}" disabled={busy !== null || r.packs === MAX_QUANTITY} onclick={() => setPacks(r.line.food_id, r.packs! + 1)}>+</button>
              </span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if missing.length > 0 && wanted.length > 0}<p class="small muted">Les articles non associés ne seront pas dans le panier.</p>{/if}
      {#if wanted.length > MAX_ITEMS}<p class="small error-text">{MAX_ITEMS} articles au plus par panier.</p>{/if}
      <button class="primary wide" disabled={busy !== null || wanted.length === 0 || wanted.length > MAX_ITEMS} onclick={prepare}>
        {busy === 'cart' ? 'Préparation… (jusqu’à 2 minutes)' : 'Préparer mon panier'}
      </button>
    {/if}
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
  {/if}
</BottomSheet>

<style>
  .wide {
    width: 100%;
    margin-top: 0.5rem;
  }
  h3 {
    margin: 1rem 0 0;
    font-size: 0.95rem;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.4rem;
    margin-bottom: 0.75rem;
  }
  .two button {
    background: var(--surface-2);
    border-color: transparent;
  }
  .two button.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .items {
    list-style: none;
    margin: 0.25rem 0 0;
    padding: 0;
  }
  .items li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 52px;
  }
  .items li + li {
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .row select {
    flex: none;
    width: auto;
    max-width: 50%;
  }
  .items .grow,
  .product {
    display: flex;
    flex-direction: column;
  }
  .product {
    flex: 1;
    min-width: 0;
    align-items: flex-start;
    gap: 0;
    padding: 0.35rem 0;
    text-align: left;
    white-space: normal;
  }
  .name {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .stepper {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.4rem;
  }
  .stepper .num {
    min-width: 1.5rem;
    text-align: center;
  }
  .error-text {
    color: var(--danger);
  }
</style>

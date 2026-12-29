<script lang="ts">
  /**
   * Vérification d'un produit avant enregistrement (SPEC v1.5 §4.3) : valeurs préremplies, corrigées ou complétées
   * par l'utilisateur. Produit Open Food Facts, ou produit de la base commune saisi par des utilisateurs (v1.7 §3) :
   * des valeurs corrigées, ou déclarées lues sur l'emballage, comptent comme une proposition (v1.26 §4). Un ajout sans
   * vérification n'est pas une voix : il confirmerait des valeurs que personne n'a lues.
   */
  import { untrack } from 'svelte';
  import { repos } from '../../data';
  import { fmt1, fmtInt, parseNumber } from '../../domain/format';
  import { atwaterKcal, macroIssue } from '../../domain/macroCheck';
  import type { Food, MacroKey } from '../../domain/types';
  import { validateFood, type FoodDraft } from '../../domain/validation';
  import { OFF_ATTRIBUTION } from '../../off/attribution';
  import { offFoodName, type CommunityInfo, type OffProduct, type ProductStatus } from '../../off/product';
  import { noteCommunityUse, shareWithCommunity } from '../communityShare';
  import { attempt } from '../toast.svelte';
  import NutrientFields, { type NutrientTexts } from './NutrientFields.svelte';

  let {
    product,
    community,
    status,
    fromSearch = false,
    cancelLabel = 'Scanner un autre code',
    onsave,
    oncancel,
  }: {
    product: OffProduct;
    /** Produit saisi par des utilisateurs (absent : Open Food Facts). */
    community?: CommunityInfo;
    /** Confiance dans les valeurs (absente : serveur antérieur). */
    status?: ProductStatus;
    /** Choisi dans la recherche par nom, pas scanné : utilisation notée pour le classement. */
    fromSearch?: boolean;
    cancelLabel?: string;
    onsave: (food: Food) => void;
    oncancel: () => void;
  } = $props();

  const str = (n: number | null) => (n === null ? '' : fmt1(n).replace(/\s/g, ''));
  const liquid = $derived(product.per === '100ml');

  // Formulaire initialisé une fois depuis le produit (la feuille en recrée un par produit).
  const initial = untrack(() => product);
  let name = $state(offFoodName(initial));
  let values = $state<NutrientTexts>({
    kcal: str(initial.kcal_100g),
    prot: str(initial.prot_100g),
    carb: str(initial.carb_100g),
    fat: str(initial.fat_100g),
  });
  let density = $state(initial.per === '100ml' ? '1' : '');
  const initialValues = JSON.stringify(untrack(() => values));
  /** « J'ai vérifié sur l'emballage ». */
  let checked = $state(false);
  let tried = $state(false);
  let saving = $state(false);

  const KEYS = { kcal: 'kcal_100g', prot: 'prot_100g', carb: 'carb_100g', fat: 'fat_100g' } as const;

  /** Valeurs de l'emballage (pour 100 g ou 100 ml, comme le produit), sans la marque ajoutée au nom. */
  function proposal() {
    const kcal = parseNumber(values.kcal);
    if (kcal === null) return null;
    const suffix = product.brand ? ` (${product.brand})` : '';
    const trimmed = name.trim();
    return {
      barcode: product.barcode,
      name: suffix && trimmed.endsWith(suffix) ? trimmed.slice(0, -suffix.length) : trimmed,
      brand: product.brand,
      kcal,
      prot: parseNumber(values.prot),
      carb: parseNumber(values.carb),
      fat: parseNumber(values.fat),
      per: product.per,
    };
  }
  const flagged = (k: MacroKey) => product[KEYS[k]] === null;

  /** Liquide : saisie pour 100 ml, comme l'emballage ; enregistrée pour 100 g (÷ densité). */
  const draft = $derived.by((): FoodDraft => {
    const d = liquid ? parseNumber(density) : null;
    const per100g = (text: string) => {
      const v = parseNumber(text);
      return v === null || d === null || !(d > 0) ? v : Math.round((v / d) * 10) / 10;
    };
    return {
      name,
      kcal_100g: per100g(values.kcal),
      prot_100g: per100g(values.prot),
      carb_100g: per100g(values.carb),
      fat_100g: per100g(values.fat),
      density_g_ml: d ?? undefined,
    };
  });
  const numbers = $derived({
    kcal: parseNumber(values.kcal),
    prot: parseNumber(values.prot),
    carb: parseNumber(values.carb),
    fat: parseNumber(values.fat),
  });
  const issue = $derived(macroIssue(numbers, product.per));
  const expected = $derived(fmtInt(atwaterKcal({ prot: numbers.prot ?? 0, carb: numbers.carb ?? 0, fat: numbers.fat ?? 0 })));
  const corrected = $derived(JSON.stringify(values) !== initialValues);
  const badNumber = $derived([...Object.values(values), density].some((v) => v.trim() !== '' && parseNumber(v) === null));
  const errors = $derived([
    ...validateFood(draft),
    ...(badNumber ? ['Une valeur numérique est invalide.'] : []),
    ...(issue === 'impossible' ? ['Protéines, glucides et lipides dépassent 100 g pour 100 g de produit.'] : []),
  ]);

  async function save(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (errors.length) return;
    saving = true;
    try {
      const food = await attempt(() => repos().foods.fromOff(product, draft, community ? 'custom' : 'off'), 'Aliment ajouté.');
      if (!food) return;
      onsave(food);
      if (checked || corrected) void shareWithCommunity(proposal());
      else if (community || fromSearch) void noteCommunityUse(product.barcode);
    } finally {
      saving = false;
    }
  }
</script>

<form onsubmit={save} novalidate>
  {#if status?.disputed}
    <p class="small notice warn" role="status">
      Un utilisateur a lu d'autres valeurs sur l'emballage : vérifiez-les. Les vôtres aideront à trancher.
    </p>
  {:else if status?.trust === 'verified'}
    <p class="small notice" role="status">Valeurs vérifiées par un administrateur.</p>
  {:else if status?.trust === 'confirmed' || community?.status === 'confirmed'}
    <p class="small notice" role="status">Valeurs confirmées par deux sources indépendantes.</p>
  {:else if community}
    <p class="small notice warn" role="status">
      Valeurs saisies par un seul utilisateur, pas encore confirmées : vérifiez-les sur l'emballage.
    </p>
  {/if}
  <p class="small muted">
    Code-barres {product.barcode}{#if product.quantity}, contenance {product.quantity}{/if}.
  </p>
  <div class="field">
    <label for="oname">Nom</label>
    <input id="oname" bind:value={name} required autocomplete="off" />
  </div>
  <p class="small muted">Valeurs pour {liquid ? '100 ml' : '100 g'}.</p>
  <NutrientFields bind:values {flagged} idPrefix="o" />
  {#if Object.keys(KEYS).some((k) => flagged(k as MacroKey))}
    <p class="small muted">« source » : valeur absente {community ? 'du produit' : "d'Open Food Facts"}, à compléter si besoin.</p>
  {/if}
  {#if issue === 'energy'}
    <p class="small notice warn" role="status">
      Valeurs douteuses : ces macros donnent environ {expected} kcal, pas {values.kcal}. Vérifiez-les sur l'emballage
      (écart normal avec beaucoup de fibres, des polyols ou de l'alcool).
    </p>
  {/if}
  {#if liquid}
    <p class="small warn-text">Valeurs pour 100 ml, densité supposée 1. Corrigez-la si besoin (huile ≈ 0,92) : les valeurs seront converties pour 100 g.</p>
    <div class="field">
      <label for="odens">Densité (g/ml)</label>
      <input id="odens" inputmode="decimal" bind:value={density} />
    </div>
  {/if}
  <label class="check"><input type="checkbox" bind:checked /> J'ai lu ces valeurs sur l'emballage</label>
  <p class="small muted">
    Facultatif : votre lecture confirme ou corrige le produit pour tous, sans lien avec votre compte. Une valeur modifiée
    est proposée d'office.
  </p>
  {#if tried && errors.length}
    <ul class="errors">
      {#each errors as e (e)}<li>{e}</li>{/each}
    </ul>
  {/if}
  <div class="row wrap">
    <button class="primary" type="submit" disabled={saving}>Ajouter l'aliment</button>
    <button type="button" onclick={oncancel}>{cancelLabel}</button>
  </div>
  <p class="small muted">{community ? `Base commune des produits RepEAT. ${OFF_ATTRIBUTION}.` : `${OFF_ATTRIBUTION}.`}</p>
</form>

<style>
  .notice {
    padding: 0.6rem 0.8rem;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
  }
  .notice.warn {
    background: var(--warn-soft);
  }
  .warn-text {
    color: var(--warn);
  }
</style>

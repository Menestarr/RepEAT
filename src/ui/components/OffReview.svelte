<script lang="ts">
  /**
   * Vérification d'un produit Open Food Facts avant enregistrement (SPEC v1.5 §4.3) :
   * valeurs préremplies, corrigées ou complétées par l'utilisateur.
   */
  import { untrack } from 'svelte';
  import { repos } from '../../data';
  import { fmt1, parseNumber } from '../../domain/format';
  import type { Food, MacroKey } from '../../domain/types';
  import { validateFood, type FoodDraft } from '../../domain/validation';
  import { OFF_ATTRIBUTION } from '../../off/attribution';
  import { offFoodName, type OffProduct } from '../../off/product';
  import { attempt } from '../toast.svelte';
  import NutrientFields, { type NutrientTexts } from './NutrientFields.svelte';

  let { product, onsave, oncancel }: { product: OffProduct; onsave: (food: Food) => void; oncancel: () => void } = $props();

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
  let tried = $state(false);
  let saving = $state(false);

  const KEYS = { kcal: 'kcal_100g', prot: 'prot_100g', carb: 'carb_100g', fat: 'fat_100g' } as const;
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
  const badNumber = $derived([...Object.values(values), density].some((v) => v.trim() !== '' && parseNumber(v) === null));
  const errors = $derived([...validateFood(draft), ...(badNumber ? ['Une valeur numérique est invalide.'] : [])]);

  async function save(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (errors.length) return;
    saving = true;
    try {
      const food = await attempt(() => repos().foods.fromOff(product, draft), 'Aliment ajouté.');
      if (food) onsave(food);
    } finally {
      saving = false;
    }
  }
</script>

<form onsubmit={save} novalidate>
  <p class="small muted">
    Code-barres {product.barcode}{#if product.quantity}, contenance {product.quantity}{/if}. Vérifiez les valeurs sur l'emballage.
  </p>
  <div class="field">
    <label for="oname">Nom</label>
    <input id="oname" bind:value={name} required autocomplete="off" />
  </div>
  <p class="small muted">Valeurs pour {liquid ? '100 ml' : '100 g'}.</p>
  <NutrientFields bind:values {flagged} idPrefix="o" />
  {#if Object.keys(KEYS).some((k) => flagged(k as MacroKey))}
    <p class="small muted">« source » : valeur absente d'Open Food Facts, à compléter si besoin.</p>
  {/if}
  {#if liquid}
    <p class="small warn-text">Valeurs pour 100 ml, densité supposée 1. Corrigez-la si besoin (huile ≈ 0,92) : les valeurs seront converties pour 100 g.</p>
    <div class="field">
      <label for="odens">Densité (g/ml)</label>
      <input id="odens" inputmode="decimal" bind:value={density} />
    </div>
  {/if}
  {#if tried && errors.length}
    <ul class="errors">
      {#each errors as e (e)}<li>{e}</li>{/each}
    </ul>
  {/if}
  <div class="row wrap">
    <button class="primary" type="submit" disabled={saving}>Ajouter l'aliment</button>
    <button type="button" onclick={oncancel}>Scanner un autre code</button>
  </div>
  <p class="small muted">{OFF_ATTRIBUTION}.</p>
</form>

<style>
  .warn-text {
    color: var(--warn);
  }
</style>

<script lang="ts">
  /**
   * Quantité d'un aliment seul dans la journée (SPEC v1.15 §3) : quantité et unité saisies, kcal et macros en direct,
   * raccourci « Compléter le reste », moment du repas. La quantité est ramenée au pas de son unité à l'envoi.
   * kcal affichées : kcal comptées (arrondies à 50 kcal, v1.18.1), kcal exactes en rappel si elles diffèrent.
   */
  import { foodKcal, foodPortion } from '../../domain/entry';
  import { foodQuantityForKcal, roundFoodQuantity } from '../../domain/foodEntries';
  import { formatAmount } from '../../domain/amountFormat';
  import { fmtInt, parseNumber } from '../../domain/format';
  import { normalizeSpoons } from '../../domain/rounding';
  import type { FoodSnapshot, Meal, Unit } from '../../domain/types';
  import { availableUnits, toGrams, unitOptionLabel } from '../../domain/units';
  import { notify } from '../toast.svelte';
  import Macros from './Macros.svelte';
  import MealPicker from './MealPicker.svelte';

  let {
    foodId,
    snapshot,
    quantity,
    unit: initialUnit,
    meal: initialMeal,
    availableKcal,
    submitLabel,
    disabled = false,
    oncomplete,
    onsubmit,
  }: {
    foodId: string;
    snapshot: FoodSnapshot;
    /** Quantité actuelle ; absente à l'ajout. */
    quantity?: number;
    unit: Unit;
    meal: Meal | undefined;
    /** kcal disponibles pour cet aliment : reste du jour, plus les kcal actuelles de l'entrée modifiée. */
    availableKcal: number;
    submitLabel: string;
    disabled?: boolean;
    /** kcal manquant : ouvrir l'aliment pour compléter ses valeurs. */
    oncomplete: () => void;
    onsubmit: (v: { quantity: number; unit: Unit; meal: Meal | undefined }) => void;
  } = $props();

  // Valeurs initiales seulement : le parent recrée le formulaire ({#key}) pour une autre entrée.
  // svelte-ignore state_referenced_locally
  let text = $state(quantity !== undefined ? String(quantity).replace('.', ',') : '');
  // svelte-ignore state_referenced_locally
  let unit = $state<Unit>(initialUnit);
  // svelte-ignore state_referenced_locally
  let meal = $state<Meal | undefined>(initialMeal);
  let tried = $state(false);

  const units = $derived(availableUnits(snapshot));
  const noKcal = $derived(snapshot.kcal_100g === null);
  const parsed = $derived(parseNumber(text));
  const valid = $derived(parsed !== null && parsed > 0);
  const line = $derived(valid ? { food_id: foodId, food_snapshot: snapshot, quantity: parsed!, unit } : null);
  const preview = $derived(line ? foodPortion(line) : null);
  const counted = $derived(line ? foodKcal(line) : null);
  const fill = $derived(availableKcal > 0 ? foodQuantityForKcal(snapshot, unit, availableKcal) : null);
  /** Rappel en grammes hors g (« = 52 g »). */
  const gramsHint = $derived(valid && unit !== 'g' ? Math.round(toGrams({ unit, value: parsed! }, snapshot)) : null);

  function fillRemaining() {
    if (fill !== null) text = String(fill).replace('.', ',');
  }

  function submit(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (!valid || noKcal) return;
    const q = roundFoodQuantity(parsed!, unit, snapshot);
    if (Math.abs(q - parsed!) > 1e-9) notify(`Arrondi à ${formatAmount(normalizeSpoons({ unit, value: q }), snapshot)}.`);
    onsubmit({ quantity: q, unit, meal });
  }
</script>

<form onsubmit={submit} novalidate>
  {#if noKcal}
    <p class="banner" role="alert">
      « {snapshot.name} » n'a pas de valeur kcal.
      <button type="button" class="link" onclick={oncomplete}>Compléter l'aliment</button>
    </p>
  {/if}

  <div class="row amount">
    <label class="sr-only" for="food-qty">Quantité de {snapshot.name}</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input id="food-qty" class="qty" inputmode="decimal" placeholder="Quantité" bind:value={text} autocomplete="off" autofocus={quantity === undefined} {disabled} />
    <label class="sr-only" for="food-unit">Unité</label>
    <select id="food-unit" class="unit" bind:value={unit} {disabled}>
      {#each units as u (u)}
        <option value={u}>{unitOptionLabel(u, snapshot)}</option>
      {/each}
    </select>
  </div>
  {#if tried && !valid}
    <p class="small error-text" role="alert">Saisis une quantité strictement positive.</p>
  {/if}

  <p class="preview num" aria-live="polite">
    {#if preview && counted !== null}
      <strong>{fmtInt(counted)} kcal</strong>
      {#if Math.round(preview.macros.kcal) !== counted}<span class="muted small">({fmtInt(preview.macros.kcal)} exactes)</span>{/if}
      {#if gramsHint !== null}<span class="muted small">(= {fmtInt(gramsHint)} g)</span>{/if}
      <span class="small muted"><Macros values={{ prot: preview.macros.prot, carb: preview.macros.carb, fat: preview.macros.fat }} /></span>
    {:else}
      <span class="muted">— kcal</span>
    {/if}
  </p>

  {#if fill !== null && fill !== parsed}
    <button type="button" class="fill" {disabled} onclick={fillRemaining}>
      Compléter le reste → {formatAmount(normalizeSpoons({ unit, value: fill }), snapshot)}
    </button>
  {/if}

  <h3 class="sub-title">Moment</h3>
  <MealPicker value={meal} {disabled} onchange={(m) => (meal = m)} />

  <button class="primary submit" type="submit" disabled={disabled || noKcal}>{submitLabel}</button>
</form>

<style>
  .amount {
    margin-top: 0.25rem;
  }
  .qty {
    flex: 1;
    font-size: 1.2rem;
  }
  .unit {
    width: 8.5rem;
  }
  .preview {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.6rem;
    margin: 0.75rem 0;
    font-size: 1.1rem;
  }
  .fill {
    width: 100%;
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
  }
  .sub-title {
    margin: 1.25rem 0 0.5rem;
    font-size: 0.8rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .submit {
    width: 100%;
    margin-top: 1.25rem;
    min-height: 52px;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    min-height: 0;
    color: inherit;
    text-decoration: underline;
    font-weight: 700;
  }
  .error-text {
    color: var(--danger);
    margin: 0.3rem 0 0;
  }
</style>

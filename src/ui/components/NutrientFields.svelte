<script lang="ts" module>
  import type { MacroKey } from '../../domain/types';

  /** Saisie brute des valeurs pour 100 g (virgule acceptée). */
  export type NutrientTexts = Record<MacroKey, string>;
</script>

<script lang="ts">
  /** Valeurs pour 100 g d'un aliment : fiche aliment et vérification d'un produit scanné. */

  let {
    values = $bindable(),
    flagged = () => false,
    idPrefix = 'f',
  }: {
    values: NutrientTexts;
    /** Valeur absente de la source (Ciqual, Open Food Facts) : badge « source ». */
    flagged?: (k: MacroKey) => boolean;
    idPrefix?: string;
  } = $props();

  const FIELDS: { key: MacroKey; label: string }[] = [
    { key: 'kcal', label: 'kcal' },
    { key: 'prot', label: 'Protéines (g)' },
    { key: 'carb', label: 'Glucides (g)' },
    { key: 'fat', label: 'Lipides (g)' },
  ];
</script>

<div class="grid2">
  {#each FIELDS as { key, label } (key)}
    <div class="field">
      <label for="{idPrefix}{key}">
        {label}
        {#if flagged(key)}<span class="badge warn">{key === 'kcal' ? 'absent de la source' : 'source'}</span>{/if}
      </label>
      <input id="{idPrefix}{key}" inputmode="decimal" bind:value={values[key]} class={{ missing: key === 'kcal' && values.kcal.trim() === '' }} />
    </div>
  {/each}
</div>

<style>
  .missing {
    border-color: var(--danger);
    background: var(--danger-soft);
  }
</style>

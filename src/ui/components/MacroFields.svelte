<script lang="ts">
  /**
   * Mode macros d'une recette du jour (SPEC v1.2 §7) : on fixe P et L en grammes,
   * les glucides sont déduits pour tenir les kcal de l'entrée.
   * Hors mode macros : macros de la portion et bouton d'activation.
   */
  import type { Macros } from '../../domain/calc';
  import { fmtInt, parseNumber } from '../../domain/format';
  import { parseGrams } from '../../domain/macroTarget';
  import type { MacroTarget } from '../../domain/types';

  let {
    name,
    target,
    natural,
    achieved,
    exact,
    adjustable,
    readOnly = false,
    disabled = false,
    oncommit,
  }: {
    name: string;
    /** Cible enregistrée ; absente = proportions de la recette. */
    target?: MacroTarget;
    /** Cible proposée à l'activation : P et L de la recette à ses proportions. */
    natural: MacroTarget;
    /** Macros obtenues pour la portion. */
    achieved: Macros;
    /** Cible atteinte (sans objet hors mode macros). */
    exact: boolean;
    /** Au moins deux rôles réglables dans la recette. */
    adjustable: boolean;
    readOnly?: boolean;
    disabled?: boolean;
    /** undefined : retour aux proportions de la recette. */
    oncommit: (t: MacroTarget | undefined) => void;
  } = $props();

  let protText = $state('');
  let fatText = $state('');
  let editing = $state(false);

  $effect(() => {
    if (!editing && target) {
      protText = fmtInt(target.prot);
      fatText = fmtInt(target.fat);
    }
  });

  function onfocus(e: FocusEvent) {
    editing = true;
    (e.currentTarget as HTMLInputElement).select();
  }

  function onkeydown(e: KeyboardEvent) {
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    } else if (e.key === 'Escape') {
      editing = false;
      if (target) {
        protText = fmtInt(target.prot);
        fatText = fmtInt(target.fat);
      }
      input.blur();
    }
  }

  function onblur() {
    if (!editing || !target) return;
    editing = false;
    const prot = parseGrams(parseNumber(protText));
    const fat = parseGrams(parseNumber(fatText));
    // Valeur invalide : on revient à la valeur enregistrée.
    if (prot === null || fat === null) {
      protText = fmtInt(target.prot);
      fatText = fmtInt(target.fat);
      return;
    }
    if (prot !== target.prot || fat !== target.fat) oncommit({ prot, fat });
  }
</script>

{#if target && !readOnly}
  <div class="macro-edit">
    <label class="m">
      <span>P</span>
      <input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="Protéines (g) de {name}" {disabled} bind:value={protText} {onfocus} {onkeydown} {onblur} />
      <span class="muted">g</span>
    </label>
    <label class="m">
      <span>L</span>
      <input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="Lipides (g) de {name}" {disabled} bind:value={fatText} {onfocus} {onkeydown} {onblur} />
      <span class="muted">g</span>
    </label>
    <span class="num">G {fmtInt(achieved.carb)} g</span>
    <button type="button" class="ghost small" {disabled} onclick={() => oncommit(undefined)} aria-label="Revenir aux proportions de {name}">Auto</button>
  </div>
  {#if !exact}
    <p class="small warn-text num">
      Cible inatteignable à ces kcal : P {fmtInt(achieved.prot)} g, L {fmtInt(achieved.fat)} g.
    </p>
  {/if}
{:else}
  <div class="small muted num summary">
    <span>P {fmtInt(achieved.prot)} · G {fmtInt(achieved.carb)} · L {fmtInt(achieved.fat)} g</span>
    {#if !readOnly && adjustable}
      <button type="button" class="ghost small" {disabled} onclick={() => oncommit(natural)} aria-label="Régler les macros de {name}">Macros</button>
    {/if}
  </div>
{/if}

<style>
  .macro-edit {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.5rem;
    margin-top: 0.3rem;
    font-size: 0.9rem;
  }
  .m {
    display: flex;
    align-items: baseline;
    gap: 0.2rem;
    margin: 0;
  }
  .m input {
    width: 2.7rem;
    min-height: 36px;
    text-align: center;
    padding-left: 0.2rem;
    padding-right: 0.2rem;
    font-variant-numeric: tabular-nums;
  }
  .summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .summary button,
  .macro-edit button {
    min-height: 32px;
  }
  .warn-text {
    color: var(--warn);
    margin: 0.2rem 0 0;
  }
</style>

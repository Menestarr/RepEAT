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

<div class="macros">
  <ul class="chips num">
    <li><i style="background: var(--c-prot)"></i><b>{fmtInt(achieved.prot)} g</b> protéines</li>
    <li><i style="background: var(--c-carb)"></i><b>{fmtInt(achieved.carb)} g</b> glucides</li>
    <li><i style="background: var(--c-fat)"></i><b>{fmtInt(achieved.fat)} g</b> lipides</li>
  </ul>

  {#if target && !readOnly}
    <p class="small muted intro">Quantités ajustées pour viser ces macros ; les glucides complètent les kcal.</p>
    <div class="fields">
      <label class="m">
        <span>Protéines</span>
        <span class="input">
          <input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="Protéines (g) de {name}" {disabled} bind:value={protText} {onfocus} {onkeydown} {onblur} />
          <span class="muted">g</span>
        </span>
      </label>
      <label class="m">
        <span>Lipides</span>
        <span class="input">
          <input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="Lipides (g) de {name}" {disabled} bind:value={fatText} {onfocus} {onkeydown} {onblur} />
          <span class="muted">g</span>
        </span>
      </label>
    </div>
    {#if !exact}
      <p class="small warn-text num">
        Impossible d'atteindre cette cible avec ces kcal. Au plus proche : {fmtInt(achieved.prot)} g de protéines, {fmtInt(achieved.fat)} g de lipides.
      </p>
    {/if}
    <button type="button" class="ghost small reset" {disabled} onclick={() => oncommit(undefined)}>Revenir aux proportions de la recette</button>
  {:else if !readOnly && adjustable}
    <button type="button" class="tune" {disabled} onclick={() => oncommit(natural)} aria-label="Régler les macros de {name}">
      Régler protéines et lipides
    </button>
  {/if}
</div>

<style>
  .chips {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .chips li {
    background: var(--surface-2);
    border-radius: 999px;
    padding: 0.2rem 0.65rem;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .chips b {
    color: var(--text);
  }
  .chips i {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    margin-right: 0.35rem;
    vertical-align: 1px;
  }
  .intro {
    margin: 0.75rem 0 0.5rem;
  }
  .fields {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.75rem;
  }
  .m {
    margin: 0;
  }
  .input {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin-top: 0.2rem;
  }
  .input input {
    text-align: center;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .tune {
    margin-top: 0.75rem;
    width: 100%;
  }
  .reset {
    margin-top: 0.5rem;
    padding: 0;
    color: var(--accent);
  }
  .warn-text {
    color: var(--warn);
    margin: 0.5rem 0 0;
  }
</style>

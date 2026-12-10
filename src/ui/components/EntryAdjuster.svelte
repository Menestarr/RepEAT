<script lang="ts">
  /**
   * Ajustement d'une recette du jour (SPEC v1.14 §2) : brouillon des kcal, des protéines et lipides, et des
   * quantités de chaque aliment. Chaque saisie met les autres à jour ; rien n'est enregistré avant « Appliquer ».
   * Quantités : domain/amountEdit.ts (arrondi à 50 kcal) ; P et L : mode macros (SPEC v1.2 §7).
   */
  import { untrack } from 'svelte';
  import { formatAmount, pluralize } from '../../domain/amountFormat';
  import { naturalTarget, portion, type PortionLine } from '../../domain/calc';
  import { editLineGrams, isAdjustableLine, linkedLines, type EntryDraft } from '../../domain/amountEdit';
  import type { KcalInput } from '../../domain/dayInput';
  import { fmtInt, parseNumber } from '../../domain/format';
  import type { MacroTarget, RecipeVersion } from '../../domain/types';
  import { toGrams, unitLabelOf, type Amount } from '../../domain/units';
  import KcalField from './KcalField.svelte';
  import MacroFields from './MacroFields.svelte';

  let {
    name,
    version,
    blocks,
    macros,
    adjustable,
    disabled = false,
    onapply,
    oncancel,
  }: {
    name: string;
    version: RecipeVersion;
    /** Entrée enregistrée : point de départ du brouillon. */
    blocks: number;
    macros?: MacroTarget;
    /** Au moins deux rôles réglables (champs P et L). */
    adjustable: boolean;
    disabled?: boolean;
    onapply: (blocks: number, macros: MacroTarget | undefined) => void;
    oncancel: () => void;
  } = $props();

  let draft = $state<EntryDraft>(untrack(() => ({ blocks, macros: macros ? { ...macros } : undefined, pinned: {} })));
  /** Message de la dernière saisie (arrondi, refus). */
  let note = $state('');

  const p = $derived(portion(version, draft.blocks, draft.macros));
  const changed = $derived(
    draft.blocks !== blocks || draft.macros?.prot !== macros?.prot || draft.macros?.fat !== macros?.fat,
  );

  /** Quantité affichée dans un champ : au gramme (g, ml), au dixième sinon. Pas l'arrondi de pesée (5 g). */
  function editValue(a: Amount): number {
    return a.unit === 'g' || a.unit === 'ml' ? Math.round(a.value) : Math.round(a.value * 10) / 10;
  }

  function editText(a: Amount): string {
    return String(editValue(a)).replace('.', ',');
  }

  function unitSuffix(l: PortionLine): string {
    const a = l.exact;
    switch (a.unit) {
      case 'g':
      case 'ml':
        return a.unit;
      case 'cac':
      case 'cas':
        return 'c. à café';
      case 'u':
        return pluralize(unitLabelOf(l.snapshot), editValue(a));
      case 'pincee':
        return pluralize('pincée', editValue(a));
    }
  }

  function setBlocks(next: number) {
    draft = { blocks: next, macros: draft.macros, pinned: {} };
  }

  function onkcal(r: Exclude<KcalInput, { kind: 'invalid' }>) {
    // 0 ne retire pas la recette ici : « Retirer du menu » le fait, hors ajustement.
    if (r.kind === 'remove') return void (note = 'Au moins 50 kcal. Pour retirer la recette : « Retirer du menu ».');
    note = r.adjusted ? `Arrondi à ${fmtInt(r.blocks * 100)} kcal.` : '';
    setBlocks(r.blocks);
  }

  function step(delta: number) {
    if (draft.blocks + delta < 0.5) return;
    note = '';
    setBlocks(draft.blocks + delta);
  }

  function onmacros(t: MacroTarget | undefined) {
    note = '';
    draft = { blocks: draft.blocks, macros: t, pinned: {} };
  }

  // ---- Champs de quantité ----
  let texts = $state<string[]>([]);
  let editing = $state(-1);

  $effect(() => {
    const next = p.lines.map((l) => editText(l.exact));
    untrack(() => {
      texts = next.map((t, i) => (i === editing ? (texts[i] ?? t) : t));
    });
  });

  function onfocus(i: number, e: FocusEvent) {
    editing = i;
    (e.currentTarget as HTMLInputElement).select();
  }

  function onkeydown(i: number, e: KeyboardEvent) {
    const input = e.currentTarget as HTMLInputElement;
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    } else if (e.key === 'Escape') {
      // Échap annule la saisie, sans fermer la feuille.
      e.preventDefault();
      texts[i] = editText(p.lines[i]!.exact);
      input.blur();
    }
  }

  function onblur(i: number) {
    editing = -1;
    const l = p.lines[i]!;
    const shown = editText(l.exact);
    const raw = texts[i] ?? shown;
    texts[i] = shown;
    if (raw === shown) return;
    const n = parseNumber(raw);
    if (n === null || n < 0) return void (note = 'Quantité invalide.');
    const r = editLineGrams(version, draft, i, toGrams({ unit: l.exact.unit, value: n }, l.snapshot));
    if (!r) return void (note = 'La recette doit garder des kcal. Pour la retirer : « Retirer du menu ».');
    draft = r.draft;
    const kcal = r.draft.blocks * 100;
    note = Math.round(r.raw_kcal) === kcal ? '' : `${fmtInt(r.raw_kcal)} kcal arrondies à ${fmtInt(kcal)} : les autres quantités compensent.`;
  }
</script>

<div class="adjuster">
  <div class="stepper">
    <button class="round step" aria-label="Retirer 50 kcal" disabled={disabled || draft.blocks <= 0.5} onclick={() => step(-0.5)}>−</button>
    <KcalField big blocks={draft.blocks} label="kcal de {name}" {disabled} oncommit={onkcal} />
    <button class="round step" aria-label="Ajouter 50 kcal" {disabled} onclick={() => step(0.5)}>+</button>
  </div>

  <h3 class="sub-title">Quantités</h3>
  <ul class="lines">
    {#each p.lines as l, i (i)}
      {@const line = version.lines[i]!}
      {@const linked = linkedLines(version, i)}
      <li>
        <span class="name">
          {l.name}
          {#if linked.length > 0}<span class="small muted linked">varie avec {linked.join(', ')}</span>{/if}
        </span>
        {#if isAdjustableLine(line)}
          <span class="input">
            <input
              type="text"
              inputmode="decimal"
              enterkeyhint="done"
              autocomplete="off"
              aria-label="Quantité de {l.name} ({unitSuffix(l)})"
              {disabled}
              bind:value={texts[i]}
              onfocus={(e) => onfocus(i, e)}
              onkeydown={(e) => onkeydown(i, e)}
              onblur={() => onblur(i)}
            />
            <span class="muted small unit">{unitSuffix(l)}</span>
          </span>
        {:else}
          <span class="muted num">{formatAmount(l.rounded, l.snapshot)}</span>
        {/if}
      </li>
    {/each}
  </ul>
  {#if note}<p class="small note num" role="status">{note}</p>{/if}

  <h3 class="sub-title">Macros</h3>
  <MacroFields
    {name}
    target={draft.macros}
    natural={naturalTarget(version, draft.blocks)}
    achieved={p.macros}
    exact={p.solution?.exact ?? true}
    {adjustable}
    {disabled}
    oncommit={onmacros}
  />

  <div class="actions">
    <button type="button" disabled={disabled} onclick={oncancel}>Annuler</button>
    <button type="button" class="primary" disabled={disabled || !changed} onclick={() => onapply(draft.blocks, draft.macros ? { ...draft.macros } : undefined)}>
      Appliquer
    </button>
  </div>
</div>

<style>
  .stepper {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    margin: 0.5rem 0 0.75rem;
  }
  .step {
    width: 52px;
    height: 52px;
    border-radius: 999px;
    font-size: 1.6rem;
    background: var(--surface-2);
    border-color: transparent;
  }
  .sub-title {
    margin: 1.25rem 0 0.5rem;
    font-size: 0.8rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .lines {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  .lines li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .name {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .linked {
    line-height: 1.2;
  }
  .input {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-shrink: 0;
  }
  .input input {
    width: 5rem;
    text-align: center;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding-left: 0.25rem;
    padding-right: 0.25rem;
  }
  .unit {
    min-width: 3.5rem;
  }
  .note {
    margin: 0.5rem 0 0;
    color: var(--muted);
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-top: 1.25rem;
  }
</style>

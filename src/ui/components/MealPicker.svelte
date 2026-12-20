<script lang="ts">
  /** Choix du moment de repas d'une entrée (SPEC v1.11 §1) : cinq moments et « Sans moment ». */
  import { MEALS, type Meal } from '../../domain/types';

  let {
    value,
    disabled = false,
    onchange,
  }: { value: Meal | undefined; disabled?: boolean; onchange: (meal: Meal | undefined) => void } = $props();

  const options: { id: Meal | undefined; label: string; emoji: string }[] = [...MEALS, { id: undefined, label: 'Sans moment', emoji: '🍴' }];
</script>

<div class="meals" role="radiogroup" aria-label="Moment du repas">
  {#each options as o (o.id ?? '')}
    <button
      type="button"
      role="radio"
      aria-checked={value === o.id}
      class={{ on: value === o.id }}
      {disabled}
      onclick={() => onchange(o.id)}
    >
      <span aria-hidden="true">{o.emoji}</span>
      {o.label}
    </button>
  {/each}
</div>

<style>
  .meals {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  button {
    min-height: 40px;
    padding: 0.3rem 0.75rem;
    border-radius: 999px;
    background: var(--surface-2);
    border-color: transparent;
    font-size: 0.9rem;
    font-weight: 600;
    gap: 0.3rem;
  }
  button.on {
    background: var(--accent);
    color: var(--accent-text);
  }
</style>

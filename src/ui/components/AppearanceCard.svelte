<script lang="ts">
  /** Apparence (SPEC v1.13 §1) : thème et accent, appliqués tout de suite, propres à l'appareil. */
  import { ACCENTS, THEMES, applyAppearance, readAppearance, saveAppearance, type Appearance } from '../appearance';

  let current = $state<Appearance>(readAppearance());

  function set(next: Partial<Appearance>) {
    current = { ...current, ...next };
    applyAppearance(current);
    saveAppearance(current);
  }
</script>

<section class="card" aria-labelledby="h-apparence">
  <h2 id="h-apparence"><span aria-hidden="true">🎨</span> Apparence</h2>
  <div class="seg" role="group" aria-label="Thème">
    {#each THEMES as t (t.id)}
      <button aria-pressed={current.theme === t.id} class:on={current.theme === t.id} onclick={() => set({ theme: t.id })}>
        <span aria-hidden="true">{t.emoji}</span>
        {t.label}
      </button>
    {/each}
  </div>
  <div class="swatches" role="group" aria-label="Couleur">
    {#each ACCENTS as a (a.id)}
      <button
        aria-pressed={current.accent === a.id}
        aria-label={a.label}
        title={a.label}
        class="swatch"
        class:on={current.accent === a.id}
        style="--sw: {a.swatch}"
        onclick={() => set({ accent: a.id })}
      ></button>
    {/each}
  </div>
</section>

<style>
  .seg {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.35rem;
    padding: 0.3rem;
    border-radius: var(--radius-sm);
    background: var(--surface-2);
  }
  .seg button {
    background: transparent;
    padding: 0 0.4rem;
    color: var(--muted);
  }
  .seg button.on {
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .swatches {
    display: flex;
    gap: 0.75rem;
    margin-top: 0.9rem;
  }
  .swatch {
    padding: 0;
    width: var(--tap);
    border-radius: 999px;
    background: var(--sw);
    border: 3px solid var(--surface);
    box-shadow: 0 0 0 2px transparent;
  }
  .swatch.on {
    box-shadow: 0 0 0 2px var(--text);
  }
</style>

<script lang="ts">
  /**
   * Apparence d'une recette (SPEC v1.25 §1, §3) : emoji (automatique ou choisi) et image du plat (photo ajoutée,
   * remplacée ou retirée). Les changements restent dans le formulaire jusqu'à l'enregistrement de la recette.
   */
  import { EMOJI_CHOICES, firstEmoji, suggestEmoji } from '../../domain/emoji';
  import { imageSrc } from '../../domain/image';
  import type { Category, ImageInput } from '../../domain/types';
  import { CATEGORY_EMOJI, CATEGORY_TINT } from '../categoryStyle';
  import { notify } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';

  let {
    name,
    category,
    emoji = $bindable(),
    image = $bindable(),
    saved,
  }: {
    name: string;
    category: Category;
    /** null : automatique. */
    emoji: string | null;
    /** undefined : image enregistrée (`saved`) ; null : retirée ; objet : nouvelle. */
    image: ImageInput | null | undefined;
    saved: ImageInput | undefined;
  } = $props();

  let picking = $state(false);
  let typed = $state('');
  let busy = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);

  const auto = $derived(suggestEmoji(name) ?? CATEGORY_EMOJI[category]);
  const shown = $derived(emoji ?? auto);
  const current = $derived(image === undefined ? saved : (image ?? undefined));
  const src = $derived(imageSrc(current));

  function choose(e: string | null) {
    emoji = e;
    picking = false;
  }

  function chooseTyped(ev: SubmitEvent) {
    ev.preventDefault();
    const e = firstEmoji(typed);
    if (!e) {
      notify('Saisis un emoji (clavier emoji).', 'error');
      return;
    }
    typed = '';
    choose(e);
  }

  async function onFile(ev: Event & { currentTarget: HTMLInputElement }) {
    const file = ev.currentTarget.files?.[0];
    ev.currentTarget.value = '';
    if (!file) return;
    busy = true;
    try {
      const { makeThumbnail } = await import('../../platform/thumbnail');
      image = await makeThumbnail(file, 'photo');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Image illisible.', 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="look" style="--tint: {CATEGORY_TINT[category]}">
  <button type="button" class="emoji-btn" onclick={() => (picking = true)} aria-label="Emoji de la recette : {shown}, changer">
    <span aria-hidden="true">{shown}</span>
  </button>
  <div class="photo">
    {#if src}
      <img {src} alt="Plat de la recette" width="72" height="72" />
    {:else}
      <span class="placeholder small muted" aria-hidden="true">Pas d’image</span>
    {/if}
  </div>
  <div class="actions">
    <span class="small muted">{emoji === null ? `Emoji automatique` : 'Emoji choisi'}</span>
    <span class="row wrap">
      <button type="button" class="ghost" disabled={busy} onclick={() => fileInput?.click()}>
        {busy ? 'Préparation…' : src ? 'Changer la photo' : 'Ajouter une photo'}
      </button>
      {#if src}<button type="button" class="ghost" disabled={busy} onclick={() => (image = null)}>Retirer</button>{/if}
    </span>
    <input bind:this={fileInput} class="sr-only" type="file" accept="image/*" tabindex="-1" aria-hidden="true" onchange={onFile} />
  </div>
</div>

<BottomSheet open={picking} title="Emoji de la recette" onclose={() => (picking = false)}>
  <button type="button" class={["auto", { on: emoji === null }]} onclick={() => choose(null)}>
    <span class="big" aria-hidden="true">{auto}</span> Automatique <span class="small muted">(d’après le nom ou la catégorie)</span>
  </button>
  <div class="grid" role="group" aria-label="Emojis proposés">
    {#each EMOJI_CHOICES as e (e)}
      <button type="button" class={["cell", { on: emoji === e }]} aria-pressed={emoji === e} onclick={() => choose(e)}>{e}</button>
    {/each}
  </div>
  <form class="row" onsubmit={chooseTyped}>
    <label class="sr-only" for="emoji-typed">Autre emoji</label>
    <input id="emoji-typed" class="grow" bind:value={typed} placeholder="Autre emoji…" autocomplete="off" />
    <button type="submit">Choisir</button>
  </form>
</BottomSheet>

<style>
  .look {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }
  .emoji-btn {
    flex: none;
    width: 56px;
    height: 56px;
    border-radius: 16px;
    border: 0;
    padding: 0;
    font-size: 1.8rem;
    background: color-mix(in srgb, var(--tint) 24%, var(--surface));
  }
  .photo {
    flex: none;
    width: 72px;
    height: 72px;
    border-radius: 16px;
    overflow: hidden;
    background: var(--surface-2);
    display: grid;
    place-items: center;
  }
  .photo img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .placeholder {
    text-align: center;
    padding: 0 0.25rem;
  }
  .actions {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }
  .auto {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    text-align: left;
    margin-bottom: 0.75rem;
  }
  .big {
    font-size: 1.5rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
    gap: 0.35rem;
    margin-bottom: 0.75rem;
  }
  .cell {
    min-height: 44px;
    padding: 0;
    font-size: 1.4rem;
  }
  .on {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
</style>

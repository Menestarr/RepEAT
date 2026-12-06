<script lang="ts">
  /**
   * Feuille du bas (SPEC v1.3 §3) sur <dialog> : focus piégé, Échap et retour natifs.
   * Fermeture : bouton ✕, appui sur le fond, Échap.
   */
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let {
    open,
    title,
    onclose,
    children,
  }: {
    open: boolean;
    title: string;
    onclose: () => void;
    children: Snippet;
  } = $props();

  let dialog = $state<HTMLDialogElement | null>(null);
  let heading = $state<HTMLHeadingElement | null>(null);
  let closeButton = $state<HTMLButtonElement | null>(null);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal() donne le focus au premier élément focusable, la croix : Safari iOS
      // affiche alors son anneau de focus. Le titre le reçoit à la place (annoncé par les
      // lecteurs d'écran), sauf si le contenu a déjà pris le focus (champ autofocus).
      if (document.activeElement === closeButton || document.activeElement === dialog) heading?.focus();
    } else if (!open && dialog.open) dialog.close();
  });

  /** Appui sur le fond (hors du contenu) : la cible est le <dialog> lui-même. */
  function onclick(e: MouseEvent) {
    if (e.target === dialog) onclose();
  }
</script>

<dialog bind:this={dialog} aria-label={title} {onclick} onclose={() => open && onclose()}>
  {#if open}
    <div class="sheet">
      <div class="grip" aria-hidden="true"></div>
      <header>
        <h2 bind:this={heading} tabindex="-1">{title}</h2>
        <button bind:this={closeButton} class="ghost close" aria-label="Fermer" onclick={onclose}><Icon name="close" size={22} /></button>
      </header>
      <div class="content">
        {@render children()}
      </div>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    padding: 0;
    border: 0;
    margin: auto auto 0;
    width: 100%;
    max-width: 640px;
    max-height: 88dvh;
    background: transparent;
    color: var(--text);
    overflow: visible;
  }
  dialog::backdrop {
    background: rgb(30 18 10 / 0.45);
  }
  dialog[open] {
    animation: up 0.22s ease-out;
  }
  dialog[open]::backdrop {
    animation: fade 0.22s ease-out;
  }
  .sheet {
    background: var(--bg);
    border-radius: 24px 24px 0 0;
    box-shadow: var(--shadow-lg);
    max-height: 88dvh;
    display: flex;
    flex-direction: column;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .grip {
    width: 40px;
    height: 5px;
    border-radius: 999px;
    background: var(--border);
    margin: 8px auto 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.4rem 0.75rem 0.25rem 1.25rem;
  }
  h2 {
    font-family: var(--font-display);
    font-weight: 850;
    font-size: 1.3rem;
    margin: 0;
  }
  h2:focus {
    outline: none;
  }
  .close {
    border-radius: 999px;
    color: var(--muted);
  }
  .content {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.5rem 1.25rem 1.5rem;
  }
  @media (min-width: 700px) {
    dialog {
      margin: auto;
    }
    .sheet {
      border-radius: 24px;
    }
  }
  @keyframes up {
    from {
      transform: translateY(40px);
      opacity: 0.4;
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    dialog[open],
    dialog[open]::backdrop {
      animation: none;
    }
  }
</style>

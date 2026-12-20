<script lang="ts" module>
  export type IconName = 'jour' | 'catalogue' | 'aliments' | 'reglages' | 'progres' | 'plus' | 'close' | 'chevron' | 'scan' | 'play' | 'pause' | 'replay';
</script>

<script lang="ts">
  /** Icônes au trait (24 × 24, couleur du texte). Décoratives : toujours accompagnées d'un libellé. */
  let { name, size = 24 }: { name: IconName; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if name === 'jour'}
    <!-- Assiette et couverts -->
    <circle cx="12" cy="12" r="6.5" />
    <circle cx="12" cy="12" r="3.5" />
    <path d="M3 4v5a1.5 1.5 0 0 0 3 0V4M4.5 9v11M21 4c-1.7 0-2.5 2-2.5 4.5S19.3 12 21 12M21 4v16" />
  {:else if name === 'catalogue'}
    <!-- Livre de recettes -->
    <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z" />
    <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6M9 11h4" />
  {:else if name === 'aliments'}
    <!-- Pomme -->
    <path d="M12 7c-2-1.6-6-1.2-6.5 3-.4 3.6 1.8 9 4.5 9 1 0 1.3-.5 2-.5s1 .5 2 .5c2.7 0 4.9-5.4 4.5-9-.5-4.2-4.5-4.6-6.5-3z" />
    <path d="M12 7c0-2 1-3.5 3-4" />
  {:else if name === 'reglages'}
    <!-- Curseurs -->
    <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="8" cy="17" r="2" />
  {:else if name === 'progres'}
    <!-- Trophée -->
    <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5a3.5 3.5 0 0 1-3.5 3.5M12 14v4M8.5 20h7M9.5 18h5" />
  {:else if name === 'plus'}
    <path d="M12 5v14M5 12h14" />
  {:else if name === 'close'}
    <path d="M6 6l12 12M18 6L6 18" />
  {:else if name === 'chevron'}
    <path d="M9 6l6 6-6 6" />
  {:else if name === 'scan'}
    <!-- Code-barres dans un cadre de visée -->
    <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3" />
    <path d="M7 8v8M10 8v8M13 8v8M17 8v8" />
  {:else if name === 'play'}
    <!-- Lecture (tutoriels vidéo) -->
    <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor" />
  {:else if name === 'pause'}
    <rect x="6.5" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" />
    <rect x="13.9" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" />
  {:else if name === 'replay'}
    <!-- Revoir -->
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
    <path d="M4 4.5v4h4" />
  {/if}
</svg>

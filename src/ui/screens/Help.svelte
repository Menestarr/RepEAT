<script lang="ts">
  /**
   * Aide (SPEC v1.23) : tutoriels vidéo par thème. `#/aide/<slug>` ouvre le lecteur plein écran ; le retour le ferme.
   * Les vidéos se regardent en ligne : elles ne sont pas mises en cache par le service worker.
   */
  import { cloudEnabled } from '../../cloud/config';
  import { pushSupported } from '../../cloud/reminder';
  import { account, isSignedIn } from '../../cloud/session.svelte';
  import { checkReelAccess, reelAccess } from '../../reel/access.svelte';
  import { reelImportBuilt } from '../../reel/enabled';
  import Icon from '../components/Icon.svelte';
  import { href, replace, route } from '../router.svelte';
  import { availableGroups, formatDuration, tutorialFile } from '../tutorials';

  // Même règle que le bouton « Depuis un lien » du catalogue (SPEC v1.17 §11).
  $effect(() => {
    const uid = account.userId;
    if (!reelImportBuilt || !cloudEnabled || !uid) return;
    void import('../../cloud/client').then(({ supabase }) => checkReelAccess(uid, supabase()));
  });

  const groups = $derived(
    availableGroups({
      cloud: cloudEnabled,
      reel: reelImportBuilt && cloudEnabled && isSignedIn() && reelAccess.allowed && reelAccess.userId === account.userId,
      reminder: cloudEnabled && pushSupported(),
    }),
  );
  const list = $derived(groups.flatMap((g) => g.items));

  const slug = $derived(route.parts[1] ?? null);
  const index = $derived(slug === null ? -1 : list.findIndex((t) => t.slug === slug));
  const current = $derived(index >= 0 ? list[index] : undefined);
  const prev = $derived(index > 0 ? list[index - 1] : undefined);
  const next = $derived(index >= 0 && index < list.length - 1 ? list[index + 1] : undefined);

  // Tutoriel inconnu ou masqué (lien partagé, fonctionnalité retirée) : retour à la liste.
  $effect(() => {
    if (slug !== null && list.length > 0 && index < 0) replace('/aide');
  });

  /** Lecteur ouvert depuis la liste : fermer revient en arrière (pas de doublon dans l'historique). */
  let fromList = false;

  function close() {
    if (fromList) {
      fromList = false;
      history.back();
    } else replace('/aide');
  }

  let dialog = $state<HTMLDialogElement | null>(null);
  let heading = $state<HTMLHeadingElement | null>(null);
  let video = $state<HTMLVideoElement | null>(null);
  let failed = $state(false);
  let ended = $state(false);
  /** Incrémenté par « Réessayer » : recrée l'élément vidéo. */
  let attempt = $state(0);

  $effect(() => {
    if (!dialog) return;
    if (current && !dialog.open) {
      dialog.showModal();
      heading?.focus();
    } else if (!current && dialog.open) dialog.close();
  });

  // Nouveau tutoriel ou nouvel essai : état remis à zéro.
  $effect(() => {
    void current?.slug;
    void attempt;
    failed = false;
    ended = false;
  });

  // Lecture lancée dès que la vidéo est là : le toucher qui l'a ouverte l'autorise, son compris.
  $effect(() => {
    video?.play().catch(() => {
      // Lecture automatique refusée par le navigateur : les commandes restent affichées.
    });
  });

  /** Position de la liste à l'ouverture du lecteur : le routeur remonte en haut à chaque changement de chemin. */
  let savedScroll: number | null = null;
  $effect(() => {
    if (current) return;
    // Lecteur fermé, quel que soit le moyen (bouton retour du système compris).
    fromList = false;
    if (savedScroll === null) return;
    const y = savedScroll;
    savedScroll = null;
    requestAnimationFrame(() => window.scrollTo(0, y));
  });

  function go(slugTo: string) {
    replace(`/aide/${slugTo}`);
  }
</script>

<h1>Aide</h1>
<p class="muted lead">Une vidéo de moins d’une minute par fonctionnalité. Elles se regardent en ligne.</p>

{#each groups as g (g.id)}
  <section class="card" aria-labelledby="h-aide-{g.id}">
    <h2 id="h-aide-{g.id}"><span aria-hidden="true">{g.emoji}</span> {g.title}</h2>
    <ul class="tutos">
      {#each g.items as t (t.slug)}
        <li>
          <a href={href(`/aide/${t.slug}`)} onclick={() => {
              fromList = true;
              savedScroll = window.scrollY;
            }}>
            <span class="play" aria-hidden="true"><Icon name="play" size={18} /></span>
            <span class="grow text">
              <span class="title">{t.title}</span>
              <span class="small muted">{t.summary}</span>
            </span>
            <span class="small muted num"><span class="sr-only">durée </span>{formatDuration(t.seconds)}</span>
          </a>
        </li>
      {/each}
    </ul>
  </section>
{/each}

<dialog bind:this={dialog} class="player" aria-labelledby="player-title" onclose={() => current && close()}>
  {#if current}
    <div class="frame">
      <header>
        <div class="grow">
          <p class="count num">Tuto {index + 1} sur {list.length}</p>
          <h2 id="player-title" bind:this={heading} tabindex="-1">{current.title}</h2>
        </div>
        <button class="ghost close" aria-label="Fermer" onclick={close}><Icon name="close" size={24} /></button>
      </header>

      <div class="screen">
        {#if failed}
          <div class="failed" role="alert">
            <p>Vidéo indisponible.</p>
            <p class="small">{navigator.onLine ? 'Réessayez dans un instant.' : 'Les tutoriels se regardent en ligne : vérifiez votre connexion.'}</p>
            <button class="tonal" onclick={() => attempt++}>Réessayer</button>
          </div>
        {:else}
          {#key `${current.slug}:${attempt}`}
            <!-- Aucune parole : les explications sont incrustées dans l'image, le résumé est lié par aria-describedby. -->
            <!-- svelte-ignore a11y_media_has_caption -->
            <video
              bind:this={video}
              src={tutorialFile(current.slug, 'mp4')}
              poster={tutorialFile(current.slug, 'jpg')}
              controls
              playsinline
              preload="auto"
              aria-describedby="player-summary"
              onerror={() => (failed = true)}
              onended={() => (ended = true)}
              onplay={() => (ended = false)}
            ></video>
          {/key}
        {/if}
      </div>

      <p id="player-summary" class="summary">{current.summary}</p>

      <nav class="steps" aria-label="Tutoriels">
        <button class="nav-btn" disabled={!prev} onclick={() => prev && go(prev.slug)}>
          <span class="flip" aria-hidden="true"><Icon name="chevron" size={18} /></span> Précédent
        </button>
        {#if next}
          <button class={['nav-btn', { primary: ended }]} onclick={() => go(next.slug)}>
            Suivant <Icon name="chevron" size={18} />
          </button>
        {:else}
          <button class={['nav-btn', { primary: ended }]} onclick={close}>Terminer</button>
        {/if}
      </nav>
    </div>
  {/if}
</dialog>

<style>
  .lead {
    margin-top: -0.25rem;
    margin-bottom: 1rem;
  }
  .tutos {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .tutos li + li {
    border-top: 1px solid var(--border);
  }
  .tutos a {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 60px;
    padding: 0.55rem 0;
    color: inherit;
    text-decoration: none;
  }
  .tutos a:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
    border-radius: var(--radius-sm);
  }
  .play {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  .title {
    font-weight: 750;
  }

  /* Lecteur : toujours sombre, quel que soit le thème (la vidéo est sur fond sombre). */
  .player {
    margin: 0;
    padding: 0;
    border: 0;
    width: 100vw;
    max-width: 100vw;
    height: 100dvh;
    max-height: 100dvh;
    background: #120b07;
    color: #f3e7da;
  }
  .player::backdrop {
    background: #120b07;
  }
  .player[open] {
    animation: fade 0.2s ease-out;
  }
  .frame {
    box-sizing: border-box;
    height: 100%;
    max-width: 560px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    padding: calc(env(safe-area-inset-top, 0px) + 0.5rem) 1rem calc(env(safe-area-inset-bottom, 0px) + 0.75rem);
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
  }
  .count {
    margin: 0.35rem 0 0;
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--accent-d);
  }
  h2 {
    font-family: var(--font-display);
    font-weight: 850;
    font-size: 1.3rem;
    margin: 0.1rem 0 0;
  }
  h2:focus {
    outline: none;
  }
  .close {
    flex: none;
    border-radius: 999px;
    color: inherit;
  }
  .screen {
    flex: 1;
    min-height: 0;
    display: grid;
    place-items: center;
    margin: 0.75rem 0;
  }
  video,
  .failed {
    /* 9:16, aussi grand que l'espace restant le permet. */
    max-width: 100%;
    max-height: 100%;
    aspect-ratio: 9 / 16;
    height: 100%;
    border-radius: 18px;
    background: #000;
  }
  .failed {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    padding: 1.5rem;
    text-align: center;
    background: #221812;
  }
  .failed p {
    margin: 0;
  }
  .failed button {
    margin-top: 0.75rem;
  }
  .summary {
    margin: 0 0 0.75rem;
    text-align: center;
    color: #b8a191;
  }
  .steps {
    display: flex;
    gap: 0.75rem;
  }
  .nav-btn {
    flex: 1;
    background: #2d2019;
    color: inherit;
  }
  .nav-btn.primary {
    background: #e8a66a;
    border-color: var(--accent-d);
    color: #17100c;
  }
  .flip {
    display: inline-flex;
    transform: scaleX(-1);
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .player[open] {
      animation: none;
    }
  }
</style>

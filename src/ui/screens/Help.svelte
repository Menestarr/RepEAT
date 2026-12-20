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
  let paused = $state(true);
  let waiting = $state(false);
  let time = $state(0);
  let duration = $state(0);
  /** Commandes affichées ; masquées pendant la lecture après un temps d'inactivité. */
  let chrome = $state(true);
  /** Incrémenté par « Réessayer » : recrée l'élément vidéo. */
  let attempt = $state(0);

  /** Délai avant de masquer les commandes pendant la lecture. */
  const HIDE_AFTER_MS = 2600;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  /** Affiche les commandes ; pendant la lecture, elles se masquent ensuite d'elles-mêmes. */
  function wake() {
    chrome = true;
    clearTimeout(hideTimer);
    if (!paused && !ended) hideTimer = setTimeout(() => (chrome = false), HIDE_AFTER_MS);
  }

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
    paused = true;
    waiting = false;
    time = 0;
    duration = current?.seconds ?? 0;
    chrome = true;
    clearTimeout(hideTimer);
  });

  // Lecture lancée dès que la vidéo est là : le toucher qui l'a ouverte l'autorise, son compris.
  $effect(() => {
    video?.play().catch(() => {
      // Lecture automatique refusée par le navigateur : le bouton de lecture reste affiché.
    });
  });

  // Progression fluide pendant la lecture (timeupdate ne tombe que quatre fois par seconde).
  $effect(() => {
    const v = video;
    if (!v || paused) return;
    let raf = requestAnimationFrame(function tick() {
      time = v.currentTime;
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  });

  $effect(() => () => clearTimeout(hideTimer));

  function togglePlay() {
    const v = video;
    if (!v) return;
    if (ended) v.currentTime = 0;
    if (v.paused || ended) void v.play().catch(() => undefined);
    else v.pause();
  }

  function seek(to: number) {
    const v = video;
    if (!v) return;
    v.currentTime = Math.min(Math.max(0, to), duration || v.duration || 0);
    time = v.currentTime;
  }

  /** Toucher sur la vidéo : affiche ou masque les commandes (pas de pause involontaire). */
  function onStageTap(e: MouseEvent) {
    if (e.target !== e.currentTarget) return;
    if (chrome && !paused && !ended) {
      clearTimeout(hideTimer);
      chrome = false;
    } else wake();
  }

  function onKeydown(e: KeyboardEvent) {
    if (!current || e.target instanceof HTMLInputElement) return;
    if (e.key === ' ' || e.key === 'k') togglePlay();
    else if (e.key === 'ArrowLeft') seek(time - 5);
    else if (e.key === 'ArrowRight') seek(time + 5);
    else return;
    e.preventDefault();
    wake();
  }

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

<dialog bind:this={dialog} class="player" aria-labelledby="player-title" onclose={() => current && close()} onkeydown={onKeydown}>
  {#if current}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class={['stage', { chrome, playing: !paused && !ended }]} onclick={onStageTap} onpointermove={(e) => e.pointerType === 'mouse' && wake()}>
      <span class="band top-band" aria-hidden="true"></span>
      <span class="band bottom-band" aria-hidden="true"></span>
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
            playsinline
            preload="auto"
            aria-describedby="player-summary"
            onclick={onStageTap}
            onerror={() => (failed = true)}
            onplay={() => {
              paused = false;
              ended = false;
              wake();
            }}
            onpause={() => {
              paused = true;
              wake();
            }}
            onended={() => {
              ended = true;
              paused = true;
              wake();
            }}
            onwaiting={() => (waiting = true)}
            onplaying={() => (waiting = false)}
            onloadedmetadata={(e) => (duration = e.currentTarget.duration)}
            ontimeupdate={(e) => paused && (time = e.currentTarget.currentTime)}
          ></video>
        {/key}

        {#if waiting && !paused}
          <span class="spinner" aria-hidden="true"></span>
        {:else}
          <button class="center" aria-label={ended ? 'Revoir' : paused ? 'Lecture' : 'Pause'} onclick={togglePlay} tabindex={chrome ? 0 : -1}>
            <Icon name={ended ? 'replay' : paused ? 'play' : 'pause'} size={34} />
          </button>
        {/if}
      {/if}

      <header class="top">
        <div class="grow">
          <p class="count num">{index + 1} / {list.length}</p>
          <h2 id="player-title" bind:this={heading} tabindex="-1">{current.title}</h2>
        </div>
        <button class="round" aria-label="Fermer" onclick={close}><Icon name="close" size={22} /></button>
      </header>

      <div class="bottom">
        {#if ended && next}
          <button class="up-next" onclick={() => go(next.slug)}>
            <span class="small">À suivre</span>
            <strong>{next.title}</strong>
            <Icon name="chevron" size={20} />
          </button>
        {:else if ended}
          <button class="up-next" onclick={close}><strong>Terminer</strong></button>
        {/if}

        <div class="seek">
          <input
            type="range"
            min="0"
            max={duration || 1}
            step="0.05"
            value={time}
            disabled={failed}
            aria-label="Position dans la vidéo"
            aria-valuetext="{formatDuration(time)} sur {formatDuration(duration)}"
            style="--p: {duration ? (time / duration) * 100 : 0}%"
            oninput={(e) => {
              seek(Number(e.currentTarget.value));
              wake();
            }}
          />
          <span class="times num">{formatDuration(time)} / {formatDuration(duration)}</span>
        </div>

        <nav class="steps" aria-label="Tutoriels">
          <button class="round" aria-label="Tutoriel précédent" disabled={!prev} onclick={() => prev && go(prev.slug)}>
            <span class="flip"><Icon name="chevron" size={22} /></span>
          </button>
          <p id="player-summary" class="summary">{current.summary}</p>
          <button class="round" aria-label={next ? 'Tutoriel suivant' : 'Terminer'} onclick={() => (next ? go(next.slug) : close())}>
            {#if next}<Icon name="chevron" size={22} />{:else}<Icon name="close" size={20} />{/if}
          </button>
        </nav>
      </div>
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

  /* Lecteur plein écran, toujours sombre. */
  .player {
    margin: 0;
    padding: 0;
    border: 0;
    width: 100vw;
    max-width: 100vw;
    height: 100dvh;
    max-height: 100dvh;
    background: #170c07;
    color: #fff;
    overflow: hidden;
  }
  .player::backdrop {
    background: #170c07;
  }
  .player[open] {
    animation: fade 0.2s ease-out;
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    max-width: 640px;
    margin: 0 auto;
    overflow: hidden;
    -webkit-tap-highlight-color: transparent;
  }
  /*
   * Bandes au-dessus et au-dessous de l'image 9:16 (écrans plus allongés que la vidéo) : elles partent de la couleur
   * mesurée sur le bord de la vidéo (tutos/) et s'assombrissent vers le bord de l'écran, comme le vignettage de l'image.
   */
  .band {
    position: absolute;
    left: 0;
    right: 0;
    height: max(0px, calc((100dvh - min(100vw, 640px) * 16 / 9) / 2 + 1px));
  }
  .top-band {
    top: 0;
    background: linear-gradient(#0d0704, #22110a);
  }
  .bottom-band {
    bottom: 0;
    background:
      linear-gradient(rgb(0 0 0 / 0), rgb(0 0 0 / 0.55)),
      linear-gradient(to right, #35190e, #28140b 28%, #28140b 72%, #35190e);
  }
  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: transparent;
  }

  /* Commandes superposées : fondu, masquées pendant la lecture. */
  .top,
  .bottom,
  .center {
    transition: opacity 0.25s ease;
  }
  .stage:not(.chrome) .top,
  .stage:not(.chrome) .bottom,
  .stage:not(.chrome) .center {
    opacity: 0;
    pointer-events: none;
  }
  .top {
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding: calc(env(safe-area-inset-top, 0px) + 0.75rem) 1rem 2.5rem;
    background: linear-gradient(rgb(0 0 0 / 0.62), rgb(0 0 0 / 0));
  }
  .count {
    margin: 0;
    font-size: 0.78rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: rgb(255 255 255 / 0.72);
  }
  h2 {
    font-family: var(--font-display);
    font-weight: 850;
    font-size: 1.15rem;
    margin: 0.05rem 0 0;
    text-shadow: 0 1px 8px rgb(0 0 0 / 0.4);
  }
  h2:focus {
    outline: none;
  }
  .bottom {
    position: absolute;
    inset: auto 0 0;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 3rem 1rem calc(env(safe-area-inset-bottom, 0px) + 0.9rem);
    background: linear-gradient(rgb(0 0 0 / 0), rgb(0 0 0 / 0.7));
  }

  /* Boutons ronds translucides (fermer, précédent, suivant) et bouton central. */
  .round,
  .center {
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 999px;
    color: #fff;
    background: rgb(255 255 255 / 0.16);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
  }
  .round {
    width: 46px;
    height: 46px;
  }
  .round:disabled {
    opacity: 0.35;
  }
  .center {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 76px;
    height: 76px;
    transform: translate(-50%, -50%);
    background: rgb(0 0 0 / 0.38);
  }
  .round:focus-visible,
  .center:focus-visible,
  .up-next:focus-visible {
    outline: 3px solid #fff;
    outline-offset: 2px;
  }
  .flip {
    display: inline-flex;
    transform: scaleX(-1);
  }
  .steps {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .summary {
    flex: 1;
    margin: 0;
    text-align: center;
    font-size: 0.85rem;
    line-height: 1.3;
    color: rgb(255 255 255 / 0.82);
  }

  /* Barre de progression : piste fine, partie lue à l'accent. */
  .seek {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .times {
    flex: none;
    font-size: 0.75rem;
    color: rgb(255 255 255 / 0.75);
  }
  input[type='range'] {
    flex: 1;
    min-height: 28px;
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    -webkit-appearance: none;
    appearance: none;
    cursor: pointer;
  }
  input[type='range']::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 999px;
    background: linear-gradient(to right, var(--accent-d) var(--p), rgb(255 255 255 / 0.28) var(--p));
  }
  input[type='range']::-moz-range-track {
    height: 4px;
    border-radius: 999px;
    background: linear-gradient(to right, var(--accent-d) var(--p), rgb(255 255 255 / 0.28) var(--p));
  }
  input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 999px;
    background: #fff;
    border: 0;
  }
  input[type='range']::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border-radius: 999px;
    background: #fff;
    border: 0;
  }

  /* Fin de vidéo : tutoriel suivant mis en avant. */
  .up-next {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 54px;
    padding: 0 0.9rem 0 1.1rem;
    border: 0;
    border-radius: 16px;
    background: var(--accent-d);
    color: #17100c;
    text-align: left;
  }
  .up-next strong {
    flex: 1;
  }
  .up-next .small {
    font-weight: 700;
    opacity: 0.75;
  }

  .spinner {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 44px;
    height: 44px;
    margin: -22px 0 0 -22px;
    border-radius: 999px;
    border: 3px solid rgb(255 255 255 / 0.25);
    border-top-color: #fff;
    animation: spin 0.8s linear infinite;
  }
  .failed {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    padding: 1.5rem;
    text-align: center;
  }
  .failed p {
    margin: 0;
  }
  .failed button {
    margin-top: 0.75rem;
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .player[open] {
      animation: none;
    }
    .top,
    .bottom,
    .center {
      transition: none;
    }
  }
</style>

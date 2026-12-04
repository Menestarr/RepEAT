<script lang="ts">
  /**
   * Aperçu de la caméra arrière et lecture du code-barres (SPEC v1.5 §4.2).
   * Caméra coupée à la détection, au démontage et au passage en arrière-plan.
   */
  import { onDestroy, onMount } from 'svelte';
  import type { CameraError, Scan } from '../../off/scanner';

  let { ondetect, onerror }: { ondetect: (code: string) => void; onerror: (kind: CameraError) => void } = $props();

  let video = $state<HTMLVideoElement | null>(null);
  let phase = $state<'starting' | 'live' | 'paused'>('starting');
  let controller: AbortController | null = null;
  let scan: Scan | null = null;

  async function start() {
    if (!video) return;
    stop();
    const c = new AbortController();
    controller = c;
    phase = 'starting';
    try {
      const { startScan } = await import('../../off/scanner');
      if (c.signal.aborted) return;
      scan = await startScan(video, ondetect, c.signal);
      if (!c.signal.aborted) phase = 'live';
    } catch (e) {
      if (c.signal.aborted) return;
      const kind = (e as { kind?: CameraError }).kind;
      onerror(kind ?? 'failed');
    }
  }

  function stop() {
    controller?.abort();
    controller = null;
    scan?.stop();
    scan = null;
  }

  function onvisibility() {
    if (document.visibilityState === 'hidden' && phase !== 'paused') {
      stop();
      phase = 'paused';
    }
  }

  onMount(() => {
    void start();
    document.addEventListener('visibilitychange', onvisibility);
  });
  onDestroy(() => {
    document.removeEventListener('visibilitychange', onvisibility);
    stop();
  });
</script>

<div class="viewer">
  <video bind:this={video} muted playsinline aria-label="Aperçu de la caméra"></video>
  <div class="aim" aria-hidden="true"></div>
  {#if phase === 'starting'}
    <p class="overlay">Ouverture de la caméra…</p>
  {:else if phase === 'paused'}
    <div class="overlay">
      <button type="button" class="primary" onclick={start}>Reprendre le scan</button>
    </div>
  {/if}
</div>
<p class="small muted hint">Placez le code-barres dans le cadre.</p>

<style>
  .viewer {
    position: relative;
    aspect-ratio: 4 / 3;
    border-radius: var(--radius, 16px);
    overflow: hidden;
    background: #1e120a;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .aim {
    position: absolute;
    inset: 30% 12%;
    border: 2px solid rgb(255 255 255 / 0.85);
    border-radius: 12px;
    box-shadow: 0 0 0 999px rgb(0 0 0 / 0.25);
  }
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    margin: 0;
    color: #fff;
  }
  .hint {
    text-align: center;
    margin: 0.4rem 0 0;
  }
</style>

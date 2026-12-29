<script lang="ts">
  /**
   * Ajout d'un aliment par code-barres (SPEC v1.5 §4) : caméra ou saisie du code, aliment
   * déjà présent sans appel réseau, sinon recherche Open Food Facts et vérification.
   */
  import { repos } from '../../data';
  import { canonicalBarcode } from '../../domain/barcode';
  import type { Food } from '../../domain/types';
  import type { CommunityInfo, OffProduct, ProductStatus } from '../../off/product';
  import type { CameraError } from '../../off/scanner';
  import { attempt, errorText, notify } from '../toast.svelte';
  import BarcodeCamera from './BarcodeCamera.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import OffReview from './OffReview.svelte';

  let {
    open,
    onclose,
    onfood,
    oncreate,
  }: {
    open: boolean;
    onclose: () => void;
    /** Aliment existant ou créé : l'appelant l'utilise puis ferme la feuille. */
    onfood: (food: Food) => void;
    /** Produit introuvable : création manuelle avec le code prérempli. */
    oncreate: (barcode: string) => void;
  } = $props();

  type Step =
    | { kind: 'scan' }
    | { kind: 'loading'; code: string }
    | { kind: 'review'; product: OffProduct; community?: CommunityInfo; status?: ProductStatus }
    | { kind: 'notfound'; code: string }
    | { kind: 'error'; code: string; message: string };

  const CAMERA_MESSAGES: Record<CameraError, string> = {
    denied: "Accès à la caméra refusé. Autorisez-le dans les réglages de l'appareil, ou saisissez le code.",
    unavailable: 'Aucune caméra disponible : saisissez le code.',
    failed: 'La caméra ne peut pas être utilisée : saisissez le code.',
  };

  let step = $state.raw<Step>({ kind: 'scan' });
  let cameraError = $state<CameraError | null>(null);
  let manual = $state('');
  let manualError = $state('');
  /** Recherche en cours ; une réponse arrivée après fermeture ou nouveau code est ignorée. */
  let seq = 0;

  // Chaque ouverture repart de la caméra.
  $effect(() => {
    if (!open) return;
    step = { kind: 'scan' };
    cameraError = null;
    manual = '';
    manualError = '';
  });

  function close() {
    seq++;
    onclose();
  }

  async function find(code: string) {
    const n = ++seq;
    const existing = await attempt(() => repos().foods.getByBarcode(code));
    if (n !== seq) return;
    if (existing) {
      const food = existing.archived ? await attempt(() => repos().foods.update(existing.id, { archived: false })) : existing;
      if (food && n === seq) {
        notify('Aliment déjà enregistré.');
        onfood(food);
      }
      return;
    }
    step = { kind: 'loading', code };
    try {
      const [{ lookupBarcode }, { supabase }] = await Promise.all([import('../../off/lookup'), import('../../cloud/client')]);
      const r = await lookupBarcode(code, supabase());
      if (n !== seq) return;
      step = r.found ? { kind: 'review', product: r.product, community: r.community, status: r.status } : { kind: 'notfound', code };
    } catch (e) {
      if (n === seq) step = { kind: 'error', code, message: errorText(e) };
    }
  }

  function submitManual(e: SubmitEvent) {
    e.preventDefault();
    const code = canonicalBarcode(manual);
    if (!code) {
      manualError = /^\d{8}$|^\d{12,14}$/.test(manual.replace(/[\s-]/g, ''))
        ? 'Code invalide : un chiffre est probablement mal saisi.'
        : 'Saisissez les 8, 12 ou 13 chiffres sous le code-barres.';
      return;
    }
    manualError = '';
    void find(code);
  }

  function rescan() {
    seq++;
    manual = '';
    manualError = '';
    step = { kind: 'scan' };
  }

  const title = $derived(step.kind === 'review' ? 'Vérifier le produit' : 'Scanner un code-barres');
</script>

<BottomSheet {open} {title} onclose={close}>
  {#if step.kind === 'scan'}
    {#if cameraError}
      <p class="small warn-text">{CAMERA_MESSAGES[cameraError]}</p>
    {:else}
      <BarcodeCamera ondetect={(code) => void find(code)} onerror={(k) => (cameraError = k)} />
    {/if}
    <form class="manual" onsubmit={submitManual} novalidate>
      <label for="scan-code">{cameraError ? 'Code-barres' : 'Ou saisissez le code'}</label>
      <div class="row">
        <input
          id="scan-code"
          class="grow"
          inputmode="numeric"
          autocomplete="off"
          placeholder="Chiffres sous le code-barres"
          bind:value={manual}
          aria-invalid={manualError !== ''}
          aria-describedby={manualError ? 'scan-code-error' : undefined}
        />
        <button type="submit" class="primary">Rechercher</button>
      </div>
      {#if manualError}<p id="scan-code-error" class="errors small">{manualError}</p>{/if}
    </form>
  {:else if step.kind === 'loading'}
    <p class="muted" role="status">Recherche du code {step.code}…</p>
  {:else if step.kind === 'review'}
    {#key step.product.barcode}
      <OffReview product={step.product} community={step.community} status={step.status} onsave={onfood} oncancel={rescan} />
    {/key}
  {:else if step.kind === 'notfound'}
    <p>Produit introuvable dans Open Food Facts et dans la base commune (code {step.code}).</p>
    <p class="small muted">Créez-le : il sera proposé à la base commune pour les prochains qui le scanneront.</p>
    <div class="row wrap">
      <button type="button" class="primary" onclick={() => step.kind === 'notfound' && oncreate(step.code)}>Créer l'aliment</button>
      <button type="button" onclick={rescan}>Scanner un autre code</button>
    </div>
  {:else if step.kind === 'error'}
    <p class="errors" role="alert">{step.message}</p>
    <div class="row wrap">
      <button type="button" class="primary" onclick={() => step.kind === 'error' && find(step.code)}>Réessayer</button>
      <button type="button" onclick={rescan}>Scanner un autre code</button>
    </div>
  {/if}
</BottomSheet>

<style>
  .manual {
    margin-top: 1rem;
  }
  .manual label {
    display: block;
    margin-bottom: 0.3rem;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .warn-text {
    color: var(--warn);
  }
</style>

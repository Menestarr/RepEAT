<script lang="ts">
  import { onMount } from 'svelte';
  import { useRegisterSW } from 'virtual:pwa-register/svelte';
  import { startCloud } from '../cloud/account';
  import { cloudEnabled } from '../cloud/config';
  import { account, syncView } from '../cloud/session.svelte';
  import { UPDATE_REQUIRED_MESSAGE } from '../cloud/remote';
  import { repos } from '../data';
  import { mustInstallFirst, requestPersistentStorage } from '../platform';
  import { href, replace, route } from './router.svelte';
  import ConfirmDialog from './components/ConfirmDialog.svelte';
  import { progressState } from './progress.svelte';
  import { data, editing } from './store.svelte';
  import { attempt, dismiss, toasts } from './toast.svelte';
  import { todayLocal } from '../domain/dates';
  import Admin from './screens/Admin.svelte';
  import Catalogue from './screens/Catalogue.svelte';
  import Day from './screens/Day.svelte';
  import DeletedRecipes from './screens/DeletedRecipes.svelte';
  import FoodEdit from './screens/FoodEdit.svelte';
  import Help from './screens/Help.svelte';
  import Foods from './screens/Foods.svelte';
  import ConsentScreen from './screens/ConsentScreen.svelte';
  import Cycle from './screens/Cycle.svelte';
  import InstallGate from './screens/InstallGate.svelte';
  import LoginScreen from './screens/LoginScreen.svelte';
  import Icon, { type IconName } from './components/Icon.svelte';
  import Progress from './screens/Progress.svelte';
  import Phases from './screens/Phases.svelte';
  import PrivacyPolicy from './screens/PrivacyPolicy.svelte';
  import RecipeEdit from './screens/RecipeEdit.svelte';
  import ReelImport from './screens/ReelImport.svelte';
  import Settings from './screens/Settings.svelte';
  import Sheet from './screens/Sheet.svelte';
  import Shopping from './screens/Shopping.svelte';
  import WeekPlan from './screens/WeekPlan.svelte';

  const blocked = mustInstallFirst();

  const { needRefresh, updateServiceWorker } = useRegisterSW({ immediate: true });

  /**
   * Mise à jour de l'app. Refus RPE18 (v1.14 §9.2) sans nouvelle version déjà téléchargée : le service worker est
   * relu, puis la page rechargée ; la nouvelle version prend la main au rechargement suivant au plus tard.
   */
  async function update() {
    if ($needRefresh) return updateServiceWorker(true);
    try {
      await (await navigator.serviceWorker?.getRegistration())?.update();
    } catch {
      /* hors ligne : rechargement quand même */
    }
    if (!$needRefresh) location.reload();
  }

  // Compte obligatoire (SPEC v1.7 §1) : session enregistrée lue avant le premier rendu, synchronisation au démarrage.
  // Sans configuration (serveur de dev, tests) : app locale, comme avant la v1.5.
  if (!blocked) startCloud();
  const needsLogin = $derived(cloudEnabled && account.userId === null);
  // Consentement aux données de santé (v1.8) : ni app ni synchronisation avant `ok`.
  const needsConsent = $derived(cloudEnabled && account.userId !== null && account.consent !== 'ok');

  // Semaine type (SPEC v1.27 §1) : journées générées à l'ouverture, au retour au premier plan (changement de jour) et
  // après chaque écriture, synchronisation comprise. Sans changement, rien n'est écrit : pas de boucle.
  let foreground = $state(0);
  $effect(() => {
    void data.rev;
    void foreground;
    if (blocked || needsLogin || needsConsent || syncView.mismatch) return;
    const timer = setTimeout(() => void attempt(() => repos().weekPlan.generate(todayLocal())), 300);
    return () => clearTimeout(timer);
  });

  onMount(async () => {
    if (blocked) return;
    // Brouillons de recette de plus de 30 jours (SPEC v1.1 §6.4) ; un échec n'est pas bloquant.
    void repos().drafts.purge().catch(() => undefined);
    const s = await repos().settings.get();
    if (s.persist_granted === undefined) {
      const granted = await requestPersistentStorage();
      if (granted !== null) await repos().settings.set({ persist_granted: granted });
    }
  });

  const section = $derived(route.parts[0] ?? 'jour');
  // La politique de confidentialité se lit sans compte et avant le consentement.
  const standalonePolicy = $derived(section === 'confidentialite' && (needsLogin || needsConsent));

  // Onglet Historique supprimé (SPEC v1.4 §2) : anciens liens redirigés vers l'écran Jour.
  $effect(() => {
    if (section !== 'historique') return;
    const date = route.parts[1];
    replace(date ? `/jour?date=${encodeURIComponent(date)}` : '/jour');
  });

  const nav: { id: IconName; label: string }[] = [
    { id: 'jour', label: 'Jour' },
    { id: 'catalogue', label: 'Recettes' },
    { id: 'aliments', label: 'Aliments' },
    { id: 'progres', label: 'Progrès' },
    { id: 'reglages', label: 'Réglages' },
  ];

  function activeNav(id: string): boolean {
    if (id === 'jour') return section === 'jour' || section === 'feuille' || section === 'courses' || section === 'semaine-type';
    if (id === 'catalogue') return section === 'catalogue' || section === 'recette' || section === 'import-reel' || section === 'recettes-supprimees';
    if (id === 'aliments') return section === 'aliments' || section === 'aliment';
    if (id === 'reglages') return section === 'reglages' || section === 'cycle' || section === 'confidentialite' || section === 'admin' || section === 'aide';
    if (id === 'progres') return section === 'progres' || section === 'phases';
    return section === id;
  }
</script>

<svelte:document onvisibilitychange={() => document.visibilityState === 'visible' && foreground++} />

{#if blocked}
  <InstallGate />
{:else if cloudEnabled && !account.ready}
  <!-- Lecture de la session enregistrée, synchrone : jamais visible. -->
{:else if standalonePolicy}
  <main class="standalone">
    <PrivacyPolicy />
  </main>
{:else if needsLogin}
  <LoginScreen />
{:else if needsConsent}
  <ConsentScreen />
{:else}
  <main class={{ sheet: section === 'feuille' }}>
    {#if $needRefresh || syncView.updateRequired}
      <div class="banner info" role="status">
        <span>{syncView.updateRequired ? UPDATE_REQUIRED_MESSAGE : 'Nouvelle version disponible.'}</span>
        <span class="row">
          {#if !syncView.updateRequired}<button class="ghost" onclick={() => needRefresh.set(false)}>Plus tard</button>{/if}
          <button class="primary" disabled={editing.dirty} onclick={update}>
            {editing.dirty ? 'Enregistrez d’abord' : 'Mettre à jour'}
          </button>
        </span>
      </div>
    {/if}

    {#if syncView.mismatch && section !== 'reglages'}
      <div class="banner" role="alert">
        <span>Cet appareil contient les données d'un autre compte : synchronisation en pause.</span>
        <a class="btn primary" href={href('/reglages')}>Choisir</a>
      </div>
    {/if}

    {#if section === 'jour'}
      <Day />
    {:else if section === 'feuille'}
      <Sheet date={route.parts[1] ?? ''} />
    {:else if section === 'courses'}
      <Shopping />
    {:else if section === 'semaine-type'}
      <WeekPlan />
    {:else if section === 'catalogue'}
      <Catalogue />
    {:else if section === 'recette'}
      {#key route.parts[1]}
        <RecipeEdit id={route.parts[1] ?? 'new'} />
      {/key}
    {:else if section === 'import-reel'}
      <ReelImport />
    {:else if section === 'admin'}
      <Admin />
    {:else if section === 'recettes-supprimees'}
      <DeletedRecipes />
    {:else if section === 'aliments'}
      <Foods />
    {:else if section === 'aliment'}
      {#key route.parts[1]}
        <FoodEdit id={route.parts[1] ?? 'new'} />
      {/key}
    {:else if section === 'progres'}
      <Progress />
    {:else if section === 'phases'}
      <Phases />
    {:else if section === 'cycle'}
      <Cycle />
    {:else if section === 'reglages'}
      <Settings />
    {:else if section === 'aide'}
      <Help />
    {:else if section === 'confidentialite'}
      <PrivacyPolicy />
    {:else}
      <p>Page introuvable. <a href={href('/jour')}>Retour au jour</a></p>
    {/if}
  </main>

  <nav aria-label="Navigation principale">
    {#each nav as n (n.id)}
      <a href={href('/' + n.id)} class={{ active: activeNav(n.id) }} aria-current={activeNav(n.id) ? 'page' : undefined}>
        <span class="icon">
          <Icon name={n.id} />
          {#if n.id === 'progres' && progressState.unseenIds.length > 0}
            <span class="dot" aria-hidden="true"></span><span class="sr-only">nouveau succès</span>
          {/if}
        </span>
        <span>{n.label}</span>
      </a>
    {/each}
  </nav>
{/if}

<ConfirmDialog />

<div class="toasts" aria-live="polite">
  {#each toasts as t (t.id)}
    <button class={['toast', { error: t.kind === 'error' }]} onclick={() => dismiss(t.id)}>{t.text}</button>
  {/each}
</div>

<style>
  main {
    max-width: 760px;
    margin: 0 auto;
    padding: calc(env(safe-area-inset-top, 0px) + 1rem) 1rem calc(var(--nav-h) + env(safe-area-inset-bottom, 0px) + 1.5rem);
  }
  nav {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    display: flex;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-top: 1px solid var(--border);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    z-index: 10;
  }
  nav a {
    flex: 1;
    min-height: var(--nav-h);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 0.72rem;
    color: var(--muted);
    text-decoration: none;
  }
  nav a .icon {
    display: flex;
    padding: 2px 14px;
    border-radius: 999px;
    transition: background 0.15s;
  }
  nav a .icon {
    position: relative;
  }
  nav a .dot {
    position: absolute;
    top: 0;
    right: 10px;
    width: 9px;
    height: 9px;
    border-radius: 999px;
    background: var(--c-prot);
    border: 2px solid var(--surface);
    box-sizing: content-box;
  }
  nav a.active {
    color: var(--accent);
    font-weight: 800;
  }
  nav a.active .icon {
    background: var(--accent-soft);
  }
  @media (min-width: 900px) {
    nav {
      top: 0;
      bottom: 0;
      right: auto;
      width: 96px;
      flex-direction: column;
      justify-content: flex-start;
      border-top: 0;
      border-right: 1px solid var(--border);
      padding-top: 1rem;
    }
    nav a {
      flex: 0;
      min-height: 72px;
    }
    main {
      padding-bottom: 2rem;
      padding-left: calc(96px + 1.5rem);
      max-width: calc(760px + 96px);
    }
  }
  main.standalone {
    max-width: 760px;
    padding: calc(env(safe-area-inset-top, 0px) + 1rem) 1rem calc(env(safe-area-inset-bottom, 0px) + 2rem);
  }
  .toasts {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(var(--nav-h) + env(safe-area-inset-bottom, 0px) + 0.75rem);
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    width: min(92vw, 520px);
    z-index: 20;
  }
  .toast {
    width: 100%;
    justify-content: flex-start;
    text-align: left;
    padding: 0.6rem 1rem;
    background: var(--text);
    color: var(--bg);
    border: 0;
    border-radius: var(--radius-sm);
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
  }
  .toast.error {
    background: var(--danger);
    color: #fff;
  }
</style>

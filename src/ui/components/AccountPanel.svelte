<script lang="ts">
  /**
   * Section « Compte » de Réglages (SPEC v1.5 §3.2, §3.8, §3.9 ; v1.6 §3.3 : profil, foyer, sécurité).
   * Montée seulement si le compte en ligne est configuré.
   */
  import {
    deleteAccount,
    eraseDeviceAndSync,
    refreshSyncView,
    sendCode,
    signOut,
    signOutOthers,
    syncNow,
    verifyCode,
  } from '../../cloud/account';
  import { account, syncView } from '../../cloud/session.svelte';
  import { formatAgoFr, formatDayFr } from '../../domain/dates';
  import { confirmAction } from '../confirm.svelte';
  import { attempt, errorText, notify } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import HouseholdPanel from './HouseholdPanel.svelte';
  import ProfileForm from './ProfileForm.svelte';

  const DELETE_WORD = 'SUPPRIMER';

  let email = $state('');
  let code = $state('');
  let codeSent = $state(false);
  let busy = $state(false);
  let error = $state('');
  let signOutOpen = $state(false);
  let eraseOnSignOut = $state(true);
  let deleteOpen = $state(false);
  let deleteWord = $state('');
  /** Rafraîchit « il y a x min ». */
  let tick = $state(Date.now());

  $effect(() => {
    void refreshSyncView();
    const t = setInterval(() => (tick = Date.now()), 30_000);
    return () => clearInterval(t);
  });

  const status = $derived.by(() => {
    if (syncView.running) return 'Synchronisation…';
    if (!syncView.online) return syncView.pending > 0 ? `Hors ligne · en attente : ${changes(syncView.pending)}` : 'Hors ligne';
    if (syncView.error) return syncView.error;
    if (syncView.pending > 0) return `En attente : ${changes(syncView.pending)}`;
    if (syncView.lastSuccessAt) return `Synchronisé ${formatAgoFr(syncView.lastSuccessAt, new Date(tick))}`;
    return 'Pas encore synchronisé';
  });

  function changes(n: number): string {
    return n === 1 ? '1 modification' : `${n} modifications`;
  }

  async function run(fn: () => Promise<void>) {
    busy = true;
    error = '';
    try {
      await fn();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  /**
   * Passe à la saisie du code même si la demande échoue : le serveur peut avoir envoyé
   * l'e-mail tout en répondant par une erreur (SMTP lent, délai entre deux demandes).
   */
  function askCode(e: SubmitEvent) {
    e.preventDefault();
    void run(async () => {
      try {
        await sendCode(email);
      } finally {
        codeSent = true;
        code = '';
      }
    });
  }

  function login(e: SubmitEvent) {
    e.preventDefault();
    void run(async () => {
      await verifyCode(email, code);
      codeSent = false;
      code = '';
      notify('Connecté.');
    });
  }

  async function confirmSignOut() {
    signOutOpen = false;
    const erase = eraseOnSignOut;
    await attempt(() => signOut(erase), erase ? 'Déconnecté, données de l’appareil effacées.' : 'Déconnecté.');
  }

  async function confirmDelete() {
    deleteOpen = false;
    deleteWord = '';
    await attempt(deleteAccount, 'Compte supprimé. Les données restent sur cet appareil.');
  }

  async function eraseForThisAccount() {
    const ok = await confirmAction({
      title: 'Effacer les données de cet appareil ?',
      message:
        'Les aliments, recettes, phases, journées et modèles de cet appareil seront effacés, puis remplacés par ceux du compte connecté. Faites un export complet avant si vous voulez les garder.',
      confirmLabel: 'Effacer et continuer',
    });
    if (ok) await attempt(eraseDeviceAndSync);
  }

  async function confirmSignOutOthers() {
    const ok = await confirmAction({
      title: 'Déconnecter les autres appareils ?',
      message:
        'Les autres appareils connectés à ce compte devront se reconnecter avec un code. Leurs données restent sur eux. Cet appareil reste connecté.',
      confirmLabel: 'Déconnecter',
    });
    if (ok) await attempt(signOutOthers, 'Autres appareils déconnectés.');
  }
</script>

<section class="card">
  <h2>Compte</h2>

  {#if account.userId === null}
    <p class="small muted">
      Facultatif : un compte sauvegarde vos données en ligne et les synchronise entre vos appareils. Sans compte, l'app
      fonctionne hors ligne comme avant.
    </p>
    {#if !codeSent}
      <form onsubmit={askCode}>
        <div class="field">
          <label for="account-email">Adresse e-mail</label>
          <input id="account-email" type="email" autocomplete="email" required bind:value={email} />
        </div>
        <div class="row wrap">
          <button class="primary" type="submit" disabled={busy || !email.trim()}>Recevoir un code</button>
          <button type="button" class="ghost" disabled={busy || !email.trim()} onclick={() => ((codeSent = true), (error = ''))}>
            J'ai déjà un code
          </button>
        </div>
      </form>
    {:else}
      <form onsubmit={login}>
        <p class="small">
          {#if error}
            Si un e-mail est arrivé à <strong>{email}</strong> malgré l'erreur, saisissez son code.
          {:else}
            Code envoyé à <strong>{email}</strong>. Il expire au bout de quelques minutes.
          {/if}
        </p>
        <div class="field">
          <label for="account-code">Code à 6 chiffres</label>
          <input
            id="account-code"
            inputmode="numeric"
            autocomplete="one-time-code"
            pattern={'[0-9]{6,10}'}
            maxlength="10"
            required
            bind:value={code}
          />
        </div>
        <div class="row wrap">
          <button class="primary" type="submit" disabled={busy || code.trim().length < 6}>Se connecter</button>
          <button type="button" class="ghost" disabled={busy} onclick={() => (codeSent = false)}>Changer d'adresse</button>
          <button type="button" class="ghost" disabled={busy} onclick={() => run(() => sendCode(email))}>Renvoyer</button>
        </div>
      </form>
    {/if}
    {#if error}<p class="errors" role="alert">{error}</p>{/if}
  {:else}
    <p class="identity">
      <strong>{account.email}</strong>
      {#if account.createdAt}<span class="small muted">Compte créé le {formatDayFr(account.createdAt)}</span>{/if}
    </p>

    {#if syncView.mismatch}
      <div class="mismatch" role="alert">
        <p>
          Cet appareil contient les données d'un autre compte. Elles ne seront jamais mélangées avec celles de ce compte.
        </p>
        <div class="row wrap">
          <button class="danger" onclick={eraseForThisAccount}>Effacer les données de cet appareil et continuer</button>
          <button onclick={() => attempt(() => signOut(false))}>Annuler</button>
        </div>
      </div>
    {:else}
      <p class="small" class:sync-error={!!syncView.error && !syncView.running} aria-live="polite">{status}</p>
      {#if syncView.rejected > 0}
        <p class="small muted">
          {syncView.rejected} élément(s) importé(s) d'un fichier ne peuvent pas être synchronisés (format non pris en charge) ;
          ils restent sur cet appareil.
        </p>
      {/if}
      {#if syncView.invalid > 0}
        <p class="small muted">{syncView.invalid} élément(s) du compte ignoré(s) car invalides.</p>
      {/if}
      <div class="row wrap">
        <button class="primary" disabled={syncView.running} onclick={() => attempt(syncNow)}>Synchroniser maintenant</button>
        <button onclick={() => (signOutOpen = true)}>Se déconnecter</button>
      </div>

      <h3>Profil</h3>
      <ProfileForm />

      <h3>Sécurité</h3>
      <button onclick={confirmSignOutOthers}>Se déconnecter des autres appareils</button>
      <button class="ghost danger-text" onclick={() => (deleteOpen = true)}>Supprimer mon compte</button>
    {/if}
  {/if}

  <details>
    <summary class="small">Données et confidentialité</summary>
    <p class="small muted">
      Avec un compte, sont stockés : votre adresse e-mail et les données de l'app (aliments, recettes, phases, journées,
      modèles) et, si vous le renseignez, votre nom affiché, chez Supabase, dans l'Union européenne. Les membres d'un foyer
      voient son catalogue et les noms affichés, jamais les adresses e-mail ni les données personnelles des autres. Les
      brouillons et les réglages restent sur l'appareil. Vos
      journées alimentaires sont des données de santé : elles ne servent qu'à la synchronisation, ne sont ni analysées ni
      partagées. « Supprimer mon compte » efface immédiatement le compte et toutes ses données en ligne ; l'export complet
      reste disponible à tout moment.
    </p>
  </details>
</section>

{#if account.userId !== null && !syncView.mismatch}
  <HouseholdPanel />
{/if}

<BottomSheet open={signOutOpen} title="Se déconnecter" onclose={() => (signOutOpen = false)}>
  {#if syncView.pending > 0 && eraseOnSignOut}
    <p class="warning" role="alert">
      <span aria-hidden="true">⚠️</span> {changes(syncView.pending)} non envoyée(s) seront perdues.
    </p>
  {/if}
  <label class="check">
    <input type="radio" name="signout" value={true} bind:group={eraseOnSignOut} />
    Effacer les données de cet appareil (appareil partagé)
  </label>
  <label class="check">
    <input type="radio" name="signout" value={false} bind:group={eraseOnSignOut} />
    Garder les données sur cet appareil
  </label>
  {#if !eraseOnSignOut}
    <p class="small muted">Elles restent rattachées à ce compte : une connexion avec un autre compte demandera de les effacer.</p>
  {/if}
  <div class="actions">
    <button onclick={() => (signOutOpen = false)}>Annuler</button>
    <button class="primary" onclick={confirmSignOut}>Se déconnecter</button>
  </div>
</BottomSheet>

<BottomSheet open={deleteOpen} title="Supprimer mon compte" onclose={() => (deleteOpen = false)}>
  <p class="warning" role="alert">
    <span aria-hidden="true">⚠️</span> Le compte et toutes ses données en ligne seront supprimés définitivement. Les données
    de cet appareil restent (pensez à l'export complet), mais ne seront plus synchronisées.
  </p>
  <div class="field">
    <label for="delete-word">Tapez {DELETE_WORD} pour confirmer</label>
    <input id="delete-word" autocomplete="off" autocapitalize="characters" bind:value={deleteWord} />
  </div>
  <div class="actions">
    <button onclick={() => (deleteOpen = false)}>Annuler</button>
    <button class="danger-fill" disabled={deleteWord.trim() !== DELETE_WORD} onclick={confirmDelete}>Supprimer</button>
  </div>
</BottomSheet>

<style>
  form {
    margin-bottom: 0.5rem;
  }
  details {
    margin-top: 1rem;
  }
  h3 {
    margin-top: 1.25rem;
  }
  .identity {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    overflow-wrap: anywhere;
  }
  summary {
    cursor: pointer;
    min-height: var(--tap);
    display: flex;
    align-items: center;
  }
  .mismatch {
    padding: 0.75rem 0.9rem;
    border-radius: var(--radius-sm);
    background: var(--warn-soft);
    margin-bottom: 0.5rem;
  }
  .sync-error {
    color: var(--danger);
  }
  .danger-text {
    color: var(--danger);
    margin-top: 0.5rem;
  }
  .warning {
    margin: 0 0 1rem;
    padding: 0.75rem 0.9rem;
    border-radius: var(--radius-sm);
    background: var(--warn-soft);
    line-height: 1.4;
  }
  label.check input {
    width: 22px;
    height: 22px;
    min-height: 0;
    accent-color: var(--accent);
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin-top: 1rem;
  }
  .actions button {
    min-height: 50px;
  }
  .danger-fill {
    background: var(--danger);
    border-color: var(--danger);
    color: var(--bg);
  }
</style>

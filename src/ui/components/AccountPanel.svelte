<script lang="ts">
  /**
   * Section « Compte » de Réglages (SPEC v1.5 §3.2, §3.8, §3.9 ; v1.6 §3.3 : profil, foyer, sécurité).
   * Montée seulement connecté : sans session, l'app affiche l'écran de connexion (v1.7 §1).
   * Consentement non vérifié (v1.8.1) : mode local, ni synchronisation, ni profil, ni foyer.
   */
  import { checkConsent, deleteAccount, eraseDeviceAndSync, refreshSyncView, signOut, signOutOthers, syncNow } from '../../cloud/account';
  import { account, syncView } from '../../cloud/session.svelte';
  import { formatAgoFr, formatDayFr } from '../../domain/dates';
  import { confirmAction } from '../confirm.svelte';
  import { attempt } from '../toast.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import HouseholdPanel from './HouseholdPanel.svelte';
  import PrivacyNote from './PrivacyNote.svelte';
  import ProfileForm from './ProfileForm.svelte';

  const DELETE_WORD = 'SUPPRIMER';

  let signOutOpen = $state(false);
  let eraseOnSignOut = $state(true);
  let deleteOpen = $state(false);
  let deleteWord = $state('');
  let checking = $state(false);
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

  async function retryConsent() {
    checking = true;
    try {
      await checkConsent();
    } finally {
      checking = false;
    }
  }

  async function confirmSignOut() {
    signOutOpen = false;
    const erase = eraseOnSignOut;
    await attempt(() => signOut(erase), erase ? 'Déconnecté, données de l’appareil effacées.' : 'Déconnecté.');
  }

  async function confirmDelete() {
    deleteOpen = false;
    deleteWord = '';
    await attempt(deleteAccount, 'Compte supprimé.');
  }

  async function eraseForThisAccount() {
    const ok = await confirmAction({
      title: 'Effacer les données de cet appareil ?',
      message:
        'Les aliments, recettes, phases, journées et modèles de cet appareil seront effacés, puis remplacés par ceux du compte connecté. Pour les garder, annulez et reconnectez-vous avec le compte d’origine.',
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

  {#if account.userId !== null}
    <p class="identity">
      <strong>{account.email}</strong>
      {#if account.createdAt}<span class="small muted">Compte créé le {formatDayFr(account.createdAt)}</span>{/if}
    </p>

    {#if account.consent !== 'ok'}
      <div class="notice" role="status">
        <p>
          Mode local : votre consentement n'a pas pu être vérifié. Vos données restent sur cet appareil ; rien n'est
          synchronisé ni sauvegardé en ligne. Nouvel essai automatique.
        </p>
        {#if account.consentError}<p class="small">{account.consentError}</p>{/if}
        <div class="row wrap">
          <button class="primary" disabled={checking} onclick={retryConsent}>{checking ? 'Vérification…' : 'Réessayer'}</button>
          <button onclick={() => (signOutOpen = true)}>Se déconnecter</button>
        </div>
      </div>
      <h3>Sécurité</h3>
      <button class="ghost danger-text" onclick={() => (deleteOpen = true)}>Supprimer mon compte</button>
    {:else if syncView.mismatch}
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
          {syncView.rejected} élément(s) ancien(s) ne peuvent pas être synchronisés (format non pris en charge) ; ils
          restent sur cet appareil.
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

  <PrivacyNote />
</section>

{#if account.userId !== null && account.consent === 'ok' && !syncView.mismatch}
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
    <span aria-hidden="true">⚠️</span> Le compte, toutes ses données en ligne et celles de cet appareil seront supprimés
    définitivement. Si vous êtes seul dans votre foyer, son catalogue est supprimé aussi ; sinon il reste aux autres membres.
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
  h3 {
    margin-top: 1.25rem;
  }
  .identity {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    overflow-wrap: anywhere;
  }
  .mismatch,
  .notice {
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

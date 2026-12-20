<script lang="ts">
  /** Section « Foyer » de Réglages (SPEC v1.6 §3.3) : catalogue partagé entre comptes. */
  import {
    createHousehold,
    createInvite,
    joinHousehold,
    leaveHousehold,
    loadHousehold,
    removeMember,
    renameHousehold,
    type HouseholdSnapshot,
    type Invite,
    type Member,
  } from '../../cloud/household';
  import { account, syncView } from '../../cloud/session.svelte';
  import { setDaySharing, sharingState } from '../../cloud/householdDays';
  import { confirmAction } from '../confirm.svelte';
  import { attempt, errorText, notify } from '../toast.svelte';
  import InviteSheet from './InviteSheet.svelte';
  import JoinSheet from './JoinSheet.svelte';
  import NameSheet from './NameSheet.svelte';

  let snapshot = $state<HouseholdSnapshot | null>(null);
  let loadError = $state('');
  let busy = $state(false);
  let createOpen = $state(false);
  let renameOpen = $state(false);
  let joinOpen = $state(false);
  let invite = $state<Invite | null>(null);
  /** Membres qui partagent leurs journées (SPEC v1.11 §3) ; null : inconnu (serveur sans migration 6, hors ligne). */
  let sharers = $state<string[] | null>(null);
  let sharingError = $state('');
  const iShare = $derived(!!account.userId && !!sharers?.includes(account.userId));

  const household = $derived(snapshot?.household ?? null);
  const isOwner = $derived(household?.role === 'owner');
  /** Rechargée après chaque synchronisation réussie : arrivées, départs et retraits faits ailleurs. */
  const syncedKey = $derived(`${syncView.lastSuccessAt}:${account.household?.id}:${account.household?.name}:${account.household?.role}`);

  $effect(() => {
    void syncedKey;
    void load();
  });

  async function load() {
    try {
      snapshot = await loadHousehold();
      loadError = '';
    } catch (e) {
      loadError = errorText(e);
    }
    await loadSharing();
  }

  async function loadSharing() {
    if (!snapshot?.household) {
      sharers = null;
      return;
    }
    try {
      const s = await sharingState();
      sharers = s.kind === 'none' ? [] : s.sharers;
      sharingError = '';
    } catch (e) {
      sharers = null;
      sharingError = errorText(e);
    }
  }

  async function toggleSharing() {
    if (!household) return;
    if (iShare) {
      const ok = await confirmAction({
        title: 'Arrêter de partager ?',
        message: 'Les autres membres ne verront plus vos journées. Vous ne verrez plus les leurs (le partage est réciproque).',
        confirmLabel: 'Arrêter',
      });
      if (ok) await run(() => setDaySharing(false), 'Vos journées ne sont plus partagées.');
      return;
    }
    const ok = await confirmAction({
      title: 'Partager vos journées ?',
      message:
        `Les membres de « ${household.name} » qui partagent aussi verront vos journées passées et à venir : dates, recettes, moments de ` +
        'repas, quantités et statut. Jamais vos phases, objectifs, modèles ni votre cycle. Ce sont des données de santé : ce partage ' +
        'repose sur votre consentement explicite, que vous pouvez retirer ici à tout moment. Il sert à la liste de courses ' +
        'et à la feuille du foyer.',
      confirmLabel: 'Partager',
    });
    if (ok) await run(() => setDaySharing(true), 'Vos journées sont partagées avec le foyer.');
  }

  async function run(fn: () => Promise<void>, success: string): Promise<boolean> {
    busy = true;
    try {
      const ok = (await attempt(async () => (await fn(), true), success)) === true;
      await load();
      return ok;
    } finally {
      busy = false;
    }
  }

  function memberName(m: Member): string {
    return m.displayName ?? 'Sans nom';
  }

  async function join(code: string) {
    await joinHousehold(code);
    await load();
    notify(household ? `Vous avez rejoint « ${household.name} ».` : 'Vous avez rejoint le foyer.');
  }

  async function newInvite() {
    busy = true;
    try {
      invite = (await attempt(createInvite)) ?? null;
    } finally {
      busy = false;
    }
  }

  async function leave() {
    if (!household || !snapshot) return;
    const last = snapshot.members.length <= 1;
    const ok = await confirmAction({
      title: 'Quitter le foyer ?',
      message:
        `Vous quitterez « ${household.name} ». Les aliments et recettes restent sur cet appareil, y compris ceux des autres ` +
        'membres, et redeviennent personnels. Vos phases, journées et modèles ne changent pas.' +
        (last ? ' Vous êtes le dernier membre : le foyer sera supprimé.' : ''),
      confirmLabel: 'Quitter',
    });
    if (ok) await run(leaveHousehold, 'Vous avez quitté le foyer.');
  }

  async function remove(m: Member) {
    const name = memberName(m);
    const ok = await confirmAction({
      title: `Retirer ${name} ?`,
      message: `${name} n'aura plus accès au catalogue du foyer. Ses appareils gardent une copie de ce qu'il contenait déjà.`,
      confirmLabel: 'Retirer',
    });
    if (ok) await run(() => removeMember(m.userId), `${name} a été retiré du foyer.`);
  }
</script>

<section class="card" aria-labelledby="household-title">
  <h2 id="household-title"><span aria-hidden="true">🏠</span> Foyer</h2>

  {#if snapshot === null}
    {#if loadError}
      <p class="small load-error" role="alert">{loadError}</p>
      <button onclick={load}>Réessayer</button>
    {:else}
      <p class="small muted">Chargement…</p>
    {/if}
  {:else if household === null}
    <p class="small muted">
      Un foyer partage le catalogue entre plusieurs comptes (8 au plus) : aliments et recettes. Les phases, journées et
      modèles restent personnels.
    </p>
    <div class="row wrap">
      <button class="primary" disabled={busy} onclick={() => (createOpen = true)}>Créer un foyer</button>
      <button disabled={busy} onclick={() => (joinOpen = true)}>Rejoindre avec un code</button>
    </div>
  {:else}
    <div class="spread">
      <p class="name">{household.name}</p>
      {#if isOwner}
        <button class="ghost" disabled={busy} onclick={() => (renameOpen = true)}>Renommer</button>
      {/if}
    </div>
    <p class="small muted">Partagé : aliments et recettes. Personnel : phases, journées, modèles.</p>
    <ul class="list" aria-label="Membres">
      {#each snapshot.members as m (m.userId)}
        <li>
          <span class="grow">
            <span class={{ unnamed: m.displayName === null }}>{memberName(m)}</span>
            {#if m.userId === account.userId}<span class="small muted">(vous)</span>{/if}
            {#if m.role === 'owner'}<span class="badge">Propriétaire</span>{/if}
            {#if sharers?.includes(m.userId)}<span class="small muted shares">partage ses journées</span>{/if}
          </span>
          {#if isOwner && m.userId !== account.userId}
            <button class="ghost danger-text" disabled={busy} aria-label="Retirer {memberName(m)}" onclick={() => remove(m)}>
              Retirer
            </button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if loadError}<p class="small load-error" role="alert">{loadError}</p>{/if}
    <div class="sharing">
      <h3>Journées partagées</h3>
      <p class="small muted">
        Pour la liste de courses et la feuille du foyer. Réciproque : vous voyez les journées des membres qui partagent
        seulement si vous partagez les vôtres.
      </p>
      {#if sharers === null}
        <p class="small muted">{sharingError || 'Chargement…'}</p>
      {:else}
        <button class={{ primary: !iShare }} disabled={busy} aria-pressed={iShare} onclick={toggleSharing}>
          {iShare ? 'Arrêter de partager mes journées' : 'Partager mes journées'}
        </button>
      {/if}
    </div>
    <div class="row wrap actions">
      <button class="primary" disabled={busy} onclick={newInvite}>Inviter</button>
      <button disabled={busy} onclick={leave}>Quitter le foyer</button>
    </div>
  {/if}
</section>

<NameSheet
  open={createOpen}
  title="Créer un foyer"
  label="Nom du foyer"
  submitLabel="Créer"
  onsubmit={(name) => run(() => createHousehold(name), 'Foyer créé.')}
  onclose={() => (createOpen = false)}
>
  <p class="small muted">Vos aliments et recettes deviennent le catalogue du foyer. Invitez ensuite les autres membres.</p>
</NameSheet>

<NameSheet
  open={renameOpen}
  title="Renommer le foyer"
  label="Nom du foyer"
  submitLabel="Renommer"
  initial={household?.name ?? ''}
  onsubmit={(name) => run(() => renameHousehold(name), 'Foyer renommé.')}
  onclose={() => (renameOpen = false)}
/>

<JoinSheet open={joinOpen} onjoin={join} onclose={() => (joinOpen = false)} />

<InviteSheet {invite} onclose={() => (invite = null)} />

<style>
  .name {
    font-weight: 700;
    font-size: 1.05rem;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .unnamed {
    font-style: italic;
    color: var(--muted);
  }
  .badge {
    margin-left: 0.25rem;
  }
  .actions {
    margin-top: 0.75rem;
  }
  .shares {
    display: block;
  }
  .sharing {
    margin-top: 0.75rem;
    padding-top: 0.75rem;
    border-top: 1px solid var(--border);
  }
  .sharing h3 {
    margin: 0 0 0.25rem;
    font-size: 1rem;
  }
  .load-error,
  .danger-text {
    color: var(--danger);
  }
</style>

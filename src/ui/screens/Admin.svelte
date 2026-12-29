<script lang="ts">
  /** Administration : produits à trancher (SPEC v1.26 §6), comptes autorisés à importer depuis un lien (v1.21). Route #/admin. */
  import { AdminError, grantAccess, listAllowed, revokeAccess } from '../../admin/api';
  import { adminState, checkAdmin } from '../../admin/status.svelte';
  import { account } from '../../cloud/session.svelte';
  import { formatDayFr } from '../../domain/dates';
  import type { AdminEntry } from '../../../supabase/functions/reel-admin/admin';
  import { MAX_NOTE, normalizeEmail } from '../../../supabase/functions/reel-admin/admin';
  import ProductModeration from '../components/ProductModeration.svelte';
  import { confirmAction } from '../confirm.svelte';
  import { href } from '../router.svelte';
  import { notify } from '../toast.svelte';

  let checked = $state(false);
  let entries = $state<AdminEntry[] | null>(null);
  let loadError = $state('');
  let email = $state('');
  let note = $state('');
  let busy = $state(false);
  let formError = $state('');

  const isAdmin = $derived(adminState.admin && adminState.userId === account.userId);
  const validEmail = $derived(normalizeEmail(email));

  const client = async () => (await import('../../cloud/client')).supabase();
  const message = (e: unknown) => (e instanceof AdminError ? e.message : 'Action impossible pour le moment, réessayez plus tard.');

  async function load() {
    loadError = '';
    try {
      entries = await listAllowed(await client());
    } catch (e) {
      loadError = message(e);
    }
  }

  $effect(() => {
    const uid = account.userId;
    if (!uid) {
      checked = true;
      return;
    }
    checked = false;
    void client()
      .then((c) => checkAdmin(uid, c))
      .then((ok) => (ok ? load() : undefined))
      .finally(() => (checked = true));
  });

  async function grant(e: SubmitEvent) {
    e.preventDefault();
    formError = '';
    if (!validEmail) {
      formError = 'Adresse e-mail invalide.';
      return;
    }
    busy = true;
    try {
      const outcome = await grantAccess(await client(), validEmail, note);
      notify(outcome === 'added' ? `${validEmail} peut importer depuis un lien.` : `${validEmail} est déjà dans la liste.`);
      email = '';
      note = '';
      await load();
    } catch (err) {
      formError = message(err);
    } finally {
      busy = false;
    }
  }

  async function revoke(entry: AdminEntry) {
    const ok = await confirmAction({
      title: 'Retirer l’accès ?',
      message: `${entry.email} ne pourra plus importer de recette depuis un lien.`,
      confirmLabel: 'Retirer',
    });
    if (!ok) return;
    busy = true;
    try {
      const removed = await revokeAccess(await client(), entry.email);
      notify(removed ? `Accès retiré à ${entry.email}.` : `${entry.email} n’était plus dans la liste.`);
      await load();
    } catch (err) {
      notify(message(err), 'error');
    } finally {
      busy = false;
    }
  }
</script>

<p><a href={href('/reglages')}>← Réglages</a></p>
<h1>Administration</h1>

{#if !isAdmin}
  <div class="card">
    <p>{checked ? 'Réservé aux administrateurs.' : 'Vérification de l’accès…'}</p>
  </div>
{:else}
  <ProductModeration />

  <section class="card">
    <h2>Import depuis un lien</h2>
    <p class="small muted">
      Comptes autorisés à importer une recette depuis un lien (vidéo ou page web). La personne doit s’être connectée une
      fois à l’app. Effet immédiat ; le bouton apparaît chez elle à la prochaine ouverture de Recettes.
    </p>
    <form onsubmit={grant} novalidate>
      <div class="field">
        <label for="admin-email">Adresse e-mail</label>
        <input
          id="admin-email"
          type="email"
          inputmode="email"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          bind:value={email}
          aria-invalid={email.trim() !== '' && !validEmail}
        />
      </div>
      <div class="field">
        <label for="admin-note">Note (facultatif, visible ici seulement)</label>
        <input id="admin-note" maxlength={MAX_NOTE} autocomplete="off" bind:value={note} />
      </div>
      {#if formError}<p class="small warn-text" role="alert">{formError}</p>{/if}
      <button class="primary" type="submit" disabled={busy || !validEmail}>Autoriser</button>
    </form>
  </section>

  <section class="card">
    <h2>Comptes autorisés{entries ? ` (${entries.length})` : ''}</h2>
    {#if loadError}
      <p class="small warn-text" role="alert">{loadError}</p>
      <button type="button" onclick={load}>Réessayer</button>
    {:else if entries === null}
      <p class="muted">Chargement…</p>
    {:else if entries.length === 0}
      <p class="muted">Aucun compte : personne ne peut importer depuis un lien.</p>
    {:else}
      <ul class="list">
        {#each entries as entry (entry.email)}
          <li>
            <span class="grow">
              {entry.email}
              <span class="small muted">· {entry.note ? `${entry.note} · ` : ''}depuis le {formatDayFr(entry.added_at)}</span>
            </span>
            <button type="button" class="ghost" disabled={busy} aria-label="Retirer l’accès de {entry.email}" onclick={() => revoke(entry)}>Retirer</button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

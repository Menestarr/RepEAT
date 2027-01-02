<script lang="ts">
  import { adminState, checkAdmin } from '../../admin/status.svelte';
  import { cloudEnabled } from '../../cloud/config';
  import { account } from '../../cloud/session.svelte';
  import { repos } from '../../data';
  import { CIQUAL_ATTRIBUTION, CIQUAL_DOI, CIQUAL_LICENSE } from '../../ciqual/format';
  import { OFF_ATTRIBUTION } from '../../off/attribution';
  import { fmtInt } from '../../domain/format';
  import { templateKcal } from '../../domain/templates';
  import type { Template } from '../../domain/types';
  import { confirmAction } from '../confirm.svelte';
  import { isStoragePersisted, requestPersistentStorage } from '../../platform';
  import AccountPanel from '../components/AccountPanel.svelte';
  import AppearanceCard from '../components/AppearanceCard.svelte';
  import CookingCard from '../components/CookingCard.svelte';
  import ReminderCard from '../components/ReminderCard.svelte';
  import { href } from '../router.svelte';
  import { data } from '../store.svelte';
  import { attempt, notify } from '../toast.svelte';

  let persisted = $state<boolean | null>(null);
  let templates = $state<Template[]>([]);
  let cycleEnabled = $state(false);

  $effect(() => {
    void data.rev;
    void repos()
      .templates.list()
      .then((t) => (templates = t));
    void repos()
      .cycle.settings()
      .then((c) => (cycleEnabled = c !== undefined));
    void isStoragePersisted().then((p) => (persisted = p));
  });

  // Entrée « Administration » : comptes désignés par le serveur seulement (SPEC v1.21).
  $effect(() => {
    const uid = account.userId;
    if (!cloudEnabled || !uid) return;
    void import('../../cloud/client').then(({ supabase }) => checkAdmin(uid, supabase()));
  });
  const isAdmin = $derived(adminState.admin && adminState.userId === account.userId);

  async function askPersist() {
    const p = await requestPersistentStorage();
    persisted = p;
    if (p !== null) await attempt(() => repos().settings.set({ persist_granted: p }));
    if (!p) notify('Le navigateur a refusé le stockage persistant.', 'error');
  }

  async function removeTemplate(t: Template) {
    const ok = await confirmAction({
      title: 'Supprimer le modèle ?',
      message: `Le modèle « ${t.name} » sera supprimé. Les journées déjà faites avec lui ne changent pas.`,
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    const id = t.id;
    await attempt(() => repos().templates.remove(id), 'Modèle supprimé.');
  }
</script>

<h1>Réglages</h1>

<section class="card">
  <h2><span aria-hidden="true">🎬</span> Aide</h2>
  <p class="small muted">Une vidéo courte pour chaque fonctionnalité.</p>
  <a class="btn" href={href('/aide')}>Voir les tutoriels</a>
</section>

{#if cloudEnabled}
  <AccountPanel />
  <ReminderCard />
{/if}

<AppearanceCard />

<CookingCard />

{#if isAdmin}
  <section class="card">
    <h2><span aria-hidden="true">🛠️</span> Administration</h2>
    <p class="small muted">Produits de la base commune à trancher, comptes autorisés à importer depuis un lien.</p>
    <a class="btn" href={href('/admin')}>Gérer</a>
  </section>
{/if}

<section class="card">
  <h2><span aria-hidden="true">🌸</span> Cycle menstruel</h2>
  <p class="small muted">Phase du cycle et aliments conseillés sur l'écran Jour.</p>
  <a class="btn" href={href('/cycle')}>{cycleEnabled ? 'Gérer le cycle' : 'Activer'}</a>
</section>

<section class="card">
  <h2><span aria-hidden="true">📅</span> Semaine type</h2>
  <p class="small muted">Les mêmes menus chaque semaine, et la liste de courses qui va avec.</p>
  <a class="btn" href={href('/semaine-type')}>Ouvrir</a>
</section>

{#if templates.length > 0}
  <section class="card">
    <h2><span aria-hidden="true">📋</span> Modèles de journée</h2>
    <ul class="list">
      {#each templates as t (t.id)}
        <li>
          <span class="grow">
            {t.name}
            <span class="small muted num">· {fmtInt(templateKcal(t))} kcal</span>
          </span>
          <button class="ghost" aria-label="Supprimer le modèle {t.name}" onclick={() => removeTemplate(t)}>✕</button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if persisted === false}
  <section class="card">
    <h2><span aria-hidden="true">💾</span> Stockage</h2>
    <p>
      Stockage persistant : <span class="badge warn">non accordé</span>
    </p>
    <p class="small muted">
      Le navigateur peut effacer les modifications pas encore envoyées sur votre compte.
    </p>
    <button onclick={askPersist}>Demander à nouveau</button>
  </section>
{/if}

<section class="card">
  <h2><span aria-hidden="true">ℹ️</span> À propos</h2>
  <p>RepEAT {__APP_VERSION__}. Fonctionne hors ligne{cloudEnabled ? ' une fois connecté' : ' (version locale de développement, sans compte)'}.</p>
  <p class="small">
    Données nutritionnelles : {CIQUAL_ATTRIBUTION}. <a href={CIQUAL_DOI} target="_blank" rel="noopener">{CIQUAL_DOI}</a>.
    {CIQUAL_LICENSE}.
  </p>
  <p class="small"><a href={href('/confidentialite')}>Politique de confidentialité</a></p>
  {#if cloudEnabled}
    <p class="small">
      {OFF_ATTRIBUTION}.
      <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener">openfoodfacts.org</a>
    </p>
  {/if}
</section>

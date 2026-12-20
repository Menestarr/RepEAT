<script lang="ts">
  import { repos } from '../../data';
  import { filterByQuery } from '../../ciqual/search';
  import { versionTotals } from '../../domain/calc';
  import { formatAgoFr } from '../../domain/dates';
  import { draftLabel, untitledLabels } from '../../domain/drafts';
  import { fmtInt } from '../../domain/format';
  import { conversionCandidates, DEFAULT_PORTION_KCAL } from '../../domain/convert';
  import { recentlyDeleted } from '../../domain/trash';
  import { CATEGORIES, type CookingMode, type Recipe, type RecipeDraft, type RecipeVersion } from '../../domain/types';
  import { CATEGORY_EMOJI } from '../categoryStyle';
  import { cloudEnabled } from '../../cloud/config';
  import { account, isSignedIn } from '../../cloud/session.svelte';
  import { checkReelAccess, reelAccess } from '../../reel/access.svelte';
  import { reelImportBuilt } from '../../reel/enabled';
  import { confirmAction } from '../confirm.svelte';
  import { href } from '../router.svelte';
  import { attempt } from '../toast.svelte';
  import { data } from '../store.svelte';

  let recipes = $state<Recipe[]>([]);
  let currents = $state(new Map<string, RecipeVersion>());
  let drafts = $state<RecipeDraft[]>([]);
  let modes = $state<CookingMode[]>([]);
  let dismissed = $state<string[]>([]);
  let query = $state('');
  /** Recettes supprimées récemment (lien vers la corbeille). */
  let trashed = $state(0);

  // Import d'une vidéo : bouton pour les comptes de la liste seulement (SPEC v1.17 §11).
  $effect(() => {
    const uid = account.userId;
    if (!reelImportBuilt || !cloudEnabled || !uid) return;
    void import('../../cloud/client').then(({ supabase }) => checkReelAccess(uid, supabase()));
  });
  const showReelImport = $derived(reelImportBuilt && cloudEnabled && isSignedIn() && reelAccess.allowed && reelAccess.userId === account.userId);

  function load() {
    const r = repos();
    void Promise.all([r.recipes.list({ includeDeleted: true }), r.recipes.currents(), r.drafts.list(), r.cooking.allModes(), r.settings.get()]).then(
      ([rs, c, d, m, st]) => {
        recipes = rs.filter((x) => !x.deleted_at);
        trashed = recentlyDeleted(rs, new Date()).length;
        currents = c;
        drafts = d;
        modes = m;
        dismissed = st.convert_dismissed ?? [];
      },
    );
  }

  $effect(() => {
    void data.rev;
    load();
  });

  /** Brouillons : écritures silencieuses (pas de data.rev), d'où le rechargement explicite. */
  async function removeDraft(d: RecipeDraft) {
    const ok = await confirmAction({
      title: 'Supprimer le brouillon ?',
      message: `« ${draftLabel(d, untitled)} » sera supprimé.`,
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    const done = await attempt(async () => {
      await repos().drafts.remove(d.id);
      return true;
    });
    if (done) drafts = drafts.filter((x) => x.id !== d.id);
  }

  /** Recettes existantes ayant un brouillon : badge « brouillon ». */
  const drafted = $derived(new Set(drafts.flatMap((d) => (d.recipe_id ? [d.recipe_id] : []))));
  /** Nouvelles recettes non enregistrées, plus récentes d'abord (SPEC v1.1 §6.3). */
  const newDrafts = $derived(drafts.filter((d) => !d.recipe_id).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)));
  const untitled = $derived(untitledLabels(drafts));

  /** Recettes candidates à la conversion (v1.14 §7), tant que non converties ni écartées. */
  const toConvert = $derived(
    new Set(
      recipes
        .filter((r) => !dismissed.includes(r.id))
        .filter((r) => {
          const v = currents.get(r.id);
          if (!v) return false;
          const c = conversionCandidates(v, modes, DEFAULT_PORTION_KCAL);
          return c.oilOnly || c.candidates.length > 0;
        })
        .map((r) => r.id),
    ),
  );

  const groups = $derived.by(() => {
    const visible = filterByQuery(recipes, (r) => r.name, query);
    return CATEGORIES.map((c) => ({ ...c, recipes: visible.filter((r) => r.category === c.id) })).filter((g) => g.recipes.length);
  });
</script>

<div class="spread">
  <h1>Recettes</h1>
  <span class="row">
    {#if showReelImport}<a class="btn" href={href('/import-reel')}>Depuis un lien</a>{/if}
    <a class="btn primary" href={href('/recette/new')}>+ Nouvelle</a>
  </span>
</div>

<div class="field">
  <label for="rq">Rechercher</label>
  <input id="rq" type="search" bind:value={query} autocomplete="off" autocorrect="off" spellcheck="false" />
</div>

{#if newDrafts.length > 0}
  <h2 class="cat"><span aria-hidden="true">📝</span> Brouillons</h2>
  <ul class="list card">
    {#each newDrafts as d (d.id)}
      <li>
        <a class="item" href={href(`/recette/new?brouillon=${d.id}`)}>
          <span>{draftLabel(d, untitled)} <span class="badge warn">brouillon</span></span>
          <span class="small muted">{formatAgoFr(d.updated_at)}</span>
        </a>
        <button class="ghost" aria-label="Supprimer le brouillon {draftLabel(d, untitled)}" onclick={() => removeDraft(d)}>✕</button>
      </li>
    {/each}
  </ul>
{/if}

{#if groups.length === 0}
  <div class="card empty-state">
    <div class="emoji" aria-hidden="true">📖</div>
    <p>{query.trim() ? 'Aucune recette ne correspond.' : 'Aucune recette pour l’instant.'}</p>
    {#if !query.trim()}<a class="btn primary" href={href('/recette/new')}>Créer une recette</a>{/if}
  </div>
{/if}
{#each groups as g (g.id)}
  <h2 class="cat"><span aria-hidden="true">{CATEGORY_EMOJI[g.id]}</span> {g.label}</h2>
  <ul class="list card">
    {#each g.recipes as r (r.id)}
      {const v = $derived(currents.get(r.id))}
      {const t = $derived(v ? versionTotals(v) : null)}
      <li>
        <a class="item" href={href(`/recette/${r.id}`)}>
          <span>
            {r.name}
            {#if drafted.has(r.id)}<span class="badge warn">brouillon</span>{/if}
            {#if toConvert.has(r.id)}<span class="badge accent">à convertir</span>{/if}
          </span>
          {#if t}
            <span class="small muted num">{fmtInt(t.kcal)} kcal</span>
          {/if}
        </a>
      </li>
    {/each}
  </ul>
{/each}

{#if trashed > 0}
  <p class="trash"><a href={href('/recettes-supprimees')}>🗑️ Supprimées récemment ({trashed})</a></p>
{/if}

<style>
  .trash {
    margin-top: 1.5rem;
    text-align: center;
  }
  .cat {
    margin-top: 1rem;
    font-size: 0.85rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  ul.card {
    padding: 0 1rem;
  }
</style>

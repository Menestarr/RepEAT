<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { repos } from '../../data';
  import { filterByQuery } from '../../ciqual/search';
  import { formatLine } from '../../domain/amountFormat';
  import { imageSrc } from '../../domain/image';
  import { versionTotals } from '../../domain/calc';
  import { formatAgoFr, todayLocal } from '../../domain/dates';
  import { draftLabel, untitledLabels } from '../../domain/drafts';
  import { fmt1, fmtInt } from '../../domain/format';
  import { conversionCandidates, DEFAULT_PORTION_KCAL } from '../../domain/convert';
  import { recentlyDeleted } from '../../domain/trash';
  import { recipeUsage, usageVersionIds, USAGE_WINDOW_DAYS } from '../../domain/usage';
  import { CATEGORIES, type CookingMode, type Recipe, type RecipeDraft, type RecipeImage, type RecipeVersion } from '../../domain/types';
  import { CATEGORY_EMOJI, CATEGORY_TINT, recipeEmoji } from '../categoryStyle';
  import Macros from '../components/Macros.svelte';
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
  /** Images du plat par recette (v1.25). */
  let images = $state(new Map<string, RecipeImage>());
  let drafts = $state<RecipeDraft[]>([]);
  let modes = $state<CookingMode[]>([]);
  let dismissed = $state<string[]>([]);
  let query = $state('');
  /** Recettes supprimées récemment (lien vers la corbeille). */
  let trashed = $state(0);
  /** Entrées du jour par recette sur USAGE_WINDOW_DAYS jours (SPEC v1.24 §2). */
  let usage = $state(new Map<string, number>());
  /** Cartes dépliées (« Lire plus »), non conservées d'une visite à l'autre. */
  const expanded = new SvelteSet<string>();

  // Import d'une vidéo : bouton pour les comptes de la liste seulement (SPEC v1.17 §11).
  $effect(() => {
    const uid = account.userId;
    if (!reelImportBuilt || !cloudEnabled || !uid) return;
    void import('../../cloud/client').then(({ supabase }) => checkReelAccess(uid, supabase()));
  });
  const showReelImport = $derived(reelImportBuilt && cloudEnabled && isSignedIn() && reelAccess.allowed && reelAccess.userId === account.userId);

  function load() {
    const r = repos();
    void Promise.all([r.recipes.list({ includeDeleted: true }), r.recipes.currents(), r.drafts.list(), r.cooking.allModes(), r.settings.get(), r.recipes.images()]).then(
      ([rs, c, d, m, st, im]) => {
        images = im;
        recipes = rs.filter((x) => !x.deleted_at);
        trashed = recentlyDeleted(rs, new Date()).length;
        currents = c;
        drafts = d;
        modes = m;
        dismissed = st.convert_dismissed ?? [];
      },
    );
    void loadUsage();
  }

  /** Fréquence : journées de la fenêtre, puis leurs versions (anciennes comprises) pour retrouver la recette. */
  async function loadUsage() {
    const r = repos();
    const today = todayLocal();
    const days = await r.days.list();
    const versions = await r.recipes.getVersions(usageVersionIds(days, today));
    usage = recipeUsage(days, (id) => versions.get(id)?.recipe_id, today);
  }

  function toggle(id: string) {
    if (!expanded.delete(id)) expanded.add(id);
  }

  function usageLabel(n: number): string {
    return n === 0 ? `Pas mangée ces ${USAGE_WINDOW_DAYS} derniers jours` : `Mangée ${n} fois ces ${USAGE_WINDOW_DAYS} derniers jours`;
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
  <ul class="cards">
    {#each g.recipes as r (r.id)}
      {const v = $derived(currents.get(r.id))}
      {const t = $derived(v ? versionTotals(v) : null)}
      {const n = $derived(usage.get(r.id) ?? 0)}
      {const open = $derived(expanded.has(r.id))}
      {const src = $derived(imageSrc(images.get(r.id)))}
      <li class="rcard" style="--tint: {CATEGORY_TINT[r.category]}">
        <a class="body" href={href(`/recette/${r.id}`)}>
          <span class="top">
            {#if src}
              <span class="thumb">
                <img {src} alt="" width="56" height="56" loading="lazy" decoding="async" />
                <span class="badge-emoji" aria-hidden="true">{recipeEmoji(r)}</span>
              </span>
            {:else}
              <span class="pastille" aria-hidden="true">{recipeEmoji(r)}</span>
            {/if}
            <span class={["freq num", { zero: n === 0 }]}>
              <span aria-hidden="true">🔁 {n}× <span class="window">· {USAGE_WINDOW_DAYS} j</span></span>
              <span class="sr-only">{usageLabel(n)}</span>
            </span>
          </span>
          <span class="name">
            {r.name}
            {#if drafted.has(r.id)}<span class="badge warn">brouillon</span>{/if}
            {#if toConvert.has(r.id)}<span class="badge accent">à convertir</span>{/if}
          </span>
          {#if t}
            <span class="nutri small">
              <span class="kcal num"><strong>{fmtInt(t.kcal)}</strong> kcal</span>
              <span class="muted"><Macros values={t} fmt={fmt1} /></span>
            </span>
          {/if}
          {#if v && v.lines.length > 0 && !open}
            <span class="excerpt small muted">{v.lines.map(formatLine).join(' · ')}</span>
          {/if}
        </a>
        {#if v && open}
          <div class="detail small" id="detail-{r.id}">
            <ul>
              {#each v.lines as l, j (j)}
                <li>{formatLine(l)}{#if l.group_id}<span class="muted"> · interchangeable</span>{/if}</li>
              {/each}
              {#if v.cooking}<li>🍳 {v.cooking.name}</li>{/if}
              {#each v.extras ?? [] as x, j (j)}<li>🧂 {formatLine(x)}</li>{/each}
            </ul>
          </div>
        {/if}
        {#if v && v.lines.length > 0}
          <button class="more" aria-expanded={open} aria-controls={open ? `detail-${r.id}` : undefined} onclick={() => toggle(r.id)}>
            {open ? 'Réduire' : 'Lire plus'}<span class="sr-only"> : {r.name}</span>
          </button>
        {/if}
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
  /* Cartes de recette (SPEC v1.24 §1) : pastille de catégorie, fréquence, nom, kcal, début des ingrédients. */
  .cards {
    list-style: none;
    margin: 0 0 1rem;
    padding: 0;
    display: grid;
    gap: 0.75rem;
  }
  .rcard {
    background: linear-gradient(160deg, color-mix(in srgb, var(--tint) 12%, var(--surface)) 0%, var(--surface) 55%);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.85rem 1rem 0.25rem;
    color: inherit;
    text-decoration: none;
  }
  .top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    margin-bottom: 0.2rem;
  }
  .pastille {
    width: 40px;
    height: 40px;
    border-radius: 13px;
    background: color-mix(in srgb, var(--tint) 24%, var(--surface));
    display: grid;
    place-items: center;
    font-size: 1.3rem;
  }
  .thumb {
    position: relative;
    width: 56px;
    height: 56px;
  }
  .thumb img {
    width: 56px;
    height: 56px;
    border-radius: 16px;
    object-fit: cover;
    display: block;
    background: var(--surface-2);
  }
  .badge-emoji {
    position: absolute;
    right: -6px;
    bottom: -6px;
    width: 26px;
    height: 26px;
    border-radius: 9px;
    display: grid;
    place-items: center;
    font-size: 0.9rem;
    background: color-mix(in srgb, var(--tint) 30%, var(--surface));
    box-shadow: 0 0 0 2px var(--surface);
  }
  .freq {
    font-size: 0.8rem;
    font-weight: 700;
    padding: 0.2rem 0.6rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--tint) 22%, var(--surface));
    color: var(--text);
  }
  .freq.zero {
    background: var(--surface-2);
    color: var(--muted);
    font-weight: 600;
  }
  .freq .window {
    font-weight: 500;
    color: var(--muted);
  }
  .name {
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.1rem;
    line-height: 1.25;
  }
  .nutri {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.75rem;
  }
  .kcal {
    color: var(--muted);
    font-size: 1rem;
  }
  .kcal strong {
    color: var(--text);
  }
  .excerpt {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  .detail {
    padding: 0 1rem;
  }
  .detail ul {
    margin: 0;
    padding-left: 1.1rem;
  }
  .more {
    display: block;
    width: 100%;
    min-height: var(--tap);
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--accent);
    font-weight: 700;
    text-align: left;
    padding: 0 1rem;
  }
</style>

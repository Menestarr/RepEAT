<script lang="ts">
  /**
   * Import d'une recette depuis un reel Instagram (SPEC v1.17 §5), une vidéo TikTok (v1.18) ou une page web (v1.20) : lien
   * collé, récupération de la publication ou de la page, images de la vidéo extraites sur l'appareil, analyse,
   * vérification des aliments proposés, puis brouillon de l'écran Recette (quantités, cuisson et enregistrement s'y font
   * comme pour toute recette).
   */
  import { repos } from '../../data';
  import { cloudEnabled } from '../../cloud/config';
  import { account, isSignedIn } from '../../cloud/session.svelte';
  import { checkReelAccess, reelAccess } from '../../reel/access.svelte';
  import { reelImportBuilt } from '../../reel/enabled';
  import { nowIso } from '../../domain/dates';
  import { fmtInt } from '../../domain/format';
  import { CATEGORIES, type Category, type Food } from '../../domain/types';
  import { UNIT_DEFS } from '../../domain/units';
  import {
    PLATFORM_LABEL,
    type ReelKind,
    type ReelLine,
    type ReelRecipe,
    type ReelSourceInfo,
  } from '../../../supabase/functions/reel-recipe/reel';
  import { parseImportLink } from '../../../supabase/functions/reel-recipe/web';
  import { buildDraft, catalogueIndex, findCandidates, mine, quantityFor, type Candidate, type ReviewedLine } from '../../reel/review';
  import BottomSheet from '../components/BottomSheet.svelte';
  import FoodPicker from '../components/FoodPicker.svelte';
  import { importedDraftPath } from '../paths';
  import { go, href, route } from '../router.svelte';
  import { errorText, notify } from '../toast.svelte';

  type Stage = 'idle' | 'source' | 'video' | 'frames' | 'analyze' | 'matching' | 'review' | 'creating';
  type Row = { key: number; line: ReelLine; include: boolean; kind: ReelKind; candidates: Candidate[]; choice: string };

  const OTHER = '__autre';

  let text = $state(route.query.get('lien') ?? '');
  const link = $derived(parseImportLink(text));
  /** Import en cours ou affiché : page web (pas de vidéo, contenu de la page analysé). */
  let web = $state(false);
  let stage = $state<Stage>('idle');
  let error = $state('');
  let framesProgress = $state('');
  /** Vidéo non analysée (erreur ou aucune image utile) : l'analyse s'est faite sans elle. */
  let videoNote = $state('');
  let source = $state.raw<ReelSourceInfo | null>(null);
  /**
   * Lien de la publication importée : canonique, renvoyé par le serveur (lien court TikTok résolu), sinon celui du lien
   * collé ; indépendant du champ, qui peut changer ensuite.
   */
  let importedUrl = $state('');
  let recipe = $state.raw<ReelRecipe | null>(null);
  let rows = $state<Row[]>([]);
  let title = $state('');
  let category = $state<Category>('plat');
  let servingsText = $state('');
  /** Images du plat proposées (v1.25) : couverture ou image de la page, puis images de la vidéo. */
  type Pick = { key: string; type: string; data: string; label: string };
  let picks = $state.raw<Pick[]>([]);
  /** Image retenue ('' : aucune). */
  let picked = $state('');
  /** Ligne dont on choisit un autre aliment (feuille « Autre aliment »). */
  let pickingFor = $state<number | null>(null);

  const available = $derived(cloudEnabled && isSignedIn());
  let accessChecked = $state(false);
  $effect(() => {
    const uid = account.userId;
    if (!reelImportBuilt || !available || !uid) return;
    accessChecked = false;
    void import('../../cloud/client')
      .then(({ supabase }) => checkReelAccess(uid, supabase()))
      .finally(() => (accessChecked = true));
  });
  const allowed = $derived(reelAccess.allowed && reelAccess.userId === account.userId);
  const busy = $derived(stage !== 'idle' && stage !== 'review');
  const servings = $derived.by(() => {
    const n = Number(servingsText.replace(',', '.'));
    return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
  });
  const included = $derived(rows.filter((r) => r.include));
  const missingChoice = $derived(included.filter((r) => !r.choice || r.choice === OTHER));

  const STAGE_LABEL: Record<Stage, string> = $derived({
    idle: '',
    source: web ? 'Lecture de la page…' : 'Récupération de la publication…',
    video: 'Téléchargement de la vidéo…',
    frames: 'Extraction des images…',
    analyze: 'Analyse de la recette (jusqu’à 2 minutes)…',
    matching: 'Recherche des aliments…',
    review: '',
    creating: 'Création du brouillon…',
  });

  const SOURCE_BADGE = $derived({ caption: web ? 'page' : 'légende', screen: 'vidéo', estimate: 'estimé' } as const);

  /** Quantité telle que lue dans la publication (aperçu ; l'écran Recette reçoit la valeur convertie). */
  function stated(l: ReelLine): string {
    if (l.quantity !== null && l.unit !== null) return `${String(l.quantity).replace('.', ',')} ${UNIT_DEFS[l.unit].label}`;
    if (l.grams !== null) return `≈ ${fmtInt(l.grams)} g`;
    return 'quantité à saisir';
  }

  async function run() {
    if (!link) return;
    error = '';
    recipe = null;
    rows = [];
    videoNote = '';
    source = null;
    picks = [];
    picked = '';
    const pasted = link;
    web = pasted.platform === 'web';
    importedUrl = '';
    try {
      const [{ supabase }, api] = await Promise.all([import('../../cloud/client'), import('../../reel/api')]);
      const client = supabase();
      stage = 'source';
      const src = await api.fetchReelSource(pasted.url, client);
      source = src;
      importedUrl = src.url ?? pasted.url;
      let frames: string[] = [];
      if (src.has_video) {
        // Vidéo facultative : sans elle, l'analyse se fait sur la légende et la couverture.
        try {
          stage = 'video';
          const video = await api.fetchReelVideo(src, client);
          stage = 'frames';
          const { extractFrames } = await import('../../reel/frames');
          frames = await extractFrames(video, (done, total) => (framesProgress = `${done}/${total}`));
          if (frames.length === 0) videoNote = 'Aucune image utilisable dans la vidéo : analyse faite sur la légende et la couverture.';
        } catch (e) {
          videoNote = `Vidéo non analysée (${errorText(e).replace(/\.$/, '')}) : analyse faite sur la légende et la couverture.`;
        }
      }
      stage = 'analyze';
      const { recipe: r, cover } = await api.analyzeReel(src, frames, client);
      if (!r.is_recipe) {
        error = web ? 'Aucune recette trouvée dans cette page.' : 'Aucune recette trouvée dans cette publication.';
        stage = 'idle';
        return;
      }
      stage = 'matching';
      const foods = await repos().foods.list();
      const index = catalogueIndex(foods);
      const found = await Promise.all(r.lines.map((l) => findCandidates(l, foods, index)));
      rows = r.lines.map((line, i) => ({ key: i, line, include: true, kind: line.kind, candidates: found[i]!, choice: found[i]![0]?.key ?? '' }));
      recipe = r;
      picks = [
        ...(cover ? [{ key: 'cover', type: cover.type, data: cover.data, label: web ? 'Image de la page' : 'Couverture' }] : []),
        ...frames.map((data, i) => ({ key: `f${i}`, type: 'image/jpeg', data, label: `Image ${i + 1} de la vidéo` })),
      ];
      // Couverture par défaut ; sans elle, la dernière image de la vidéo (le plat fini, le plus souvent).
      picked = picks[0]?.key === 'cover' ? 'cover' : (picks.at(-1)?.key ?? '');
      title = r.title;
      category = r.category;
      servingsText = r.servings === null ? '' : String(r.servings);
      stage = 'review';
    } catch (e) {
      error = errorText(e);
      stage = 'idle';
    }
  }

  function onChoice(row: Row, value: string) {
    if (value === OTHER) pickingFor = row.key;
    row.choice = value;
  }

  function pickOther(f: Food) {
    const row = rows.find((r) => r.key === pickingFor);
    pickingFor = null;
    if (!row) return;
    const c = mine(f);
    row.candidates = [c, ...row.candidates.filter((x) => x.key !== c.key)];
    row.choice = c.key;
  }

  function closePicker() {
    const row = rows.find((r) => r.key === pickingFor);
    if (row && row.choice === OTHER) row.choice = row.candidates[0]?.key ?? '';
    pickingFor = null;
  }

  /** Aliment du catalogue pour le choix d'une ligne : génériques et Ciqual y sont copiés à ce moment. */
  async function foodOf(row: Row): Promise<Food | null> {
    const c = row.candidates.find((x) => x.key === row.choice);
    if (!c) return null;
    if (c.origin === 'mine') return c.food;
    if (c.origin === 'generic') return repos().foods.fromGeneric(c.generic);
    return repos().foods.fromCiqual(c.ciqual);
  }

  async function create() {
    if (!recipe || included.length === 0 || missingChoice.length > 0) return;
    stage = 'creating';
    try {
      const lines: ReviewedLine[] = [];
      for (const row of included) {
        const food = await foodOf(row);
        if (!food) continue;
        lines.push({ food, kind: row.kind, quantity: quantityFor(row.line, row.kind, food, servings), text: row.line.text });
      }
      const { draft, merged, dropped } = buildDraft({
        id: crypto.randomUUID(),
        now: nowIso(),
        title: title || 'Recette importée',
        category,
        lines,
        sourceUrl: importedUrl || undefined,
      });
      const chosen = picks.find((p) => p.key === picked);
      let imageNote = '';
      if (chosen) {
        try {
          const { makeThumbnail } = await import('../../platform/thumbnail');
          draft.image = await makeThumbnail(chosen, web ? 'web' : 'video');
        } catch (e) {
          imageNote = `Image non gardée (${errorText(e).replace(/\.$/, '')}).`;
        }
      }
      await repos().drafts.put(draft);
      const toCheck = lines.filter((l) => l.quantity.estimated || l.quantity.quantity === '').length;
      const parts = [
        toCheck > 0 ? `${toCheck} quantité${toCheck > 1 ? 's' : ''} estimée${toCheck > 1 ? 's' : ''} ou à saisir : vérifie-les.` : '',
        merged.length > 0 ? `Additionné : ${merged.join(', ')}.` : '',
        dropped.length > 0 ? `Écarté (même aliment, autre unité) : ${dropped.join(', ')}.` : '',
        imageNote,
      ].filter(Boolean);
      notify(['Brouillon créé.', ...parts].join(' '));
      go(importedDraftPath(draft.id));
    } catch (e) {
      notify(errorText(e), 'error');
      stage = 'review';
    }
  }
</script>

<p><a href={href('/catalogue')}>← Recettes</a></p>
<h1>Importer une recette</h1>

{#if !reelImportBuilt}
  <div class="card">
    <p>L’import d’une recette n’est pas activé sur ce serveur.</p>
  </div>
{:else if available && !allowed}
  <div class="card">
    <p>{accessChecked ? 'L’import depuis un lien est réservé à certains comptes : ce compte n’y a pas accès.' : 'Vérification de l’accès…'}</p>
  </div>
{:else if !available}
  <div class="card">
    <p>L’import d’une recette demande un compte connecté (Réglages, Compte).</p>
  </div>
{:else}
  <div class="card">
    <p class="small muted">
      Colle le lien d’une page de recette (Marmiton, 750g, blog…), d’un reel Instagram ou d’une vidéo TikTok (Partager, puis
      Copier le lien). La recette de la page, ou la légende et des images de la vidéo (sans le son), sont analysées, puis tu
      vérifies les aliments avant de créer la recette.
    </p>
    <div class="field">
      <label for="reel-link">Lien de la recette</label>
      <input
        id="reel-link"
        type="url"
        inputmode="url"
        placeholder="Page de recette, Instagram ou TikTok"
        bind:value={text}
        disabled={busy}
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
      />
      {#if text.trim() && !link}
        <p class="small warn-text">Lien non reconnu : il faut le lien d’une page web (https://…), d’un reel Instagram ou d’une vidéo TikTok.</p>
      {/if}
    </div>
    <button type="button" class="primary" disabled={!link || busy} onclick={run}>
      {stage === 'review' ? 'Analyser de nouveau' : 'Importer'}
    </button>
    {#if busy}
      <p class="small muted" role="status" aria-live="polite">
        {STAGE_LABEL[stage]}{#if stage === 'frames' && framesProgress} {framesProgress}{/if}
      </p>
    {/if}
    {#if error}<p class="small warn-text" role="alert">{error}</p>{/if}
  </div>

  {#if recipe && (stage === 'review' || stage === 'creating')}
    <div class="card">
      {#if videoNote}<p class="small warn-text">{videoNote}</p>{/if}
      {#if source?.platform === 'web'}
        <p class="small muted">
          Recette de <a href={importedUrl} target="_blank" rel="noopener noreferrer">{source.owner ?? new URL(importedUrl).hostname}</a>
        </p>
      {:else if source?.owner}
        <p class="small muted">
          Recette de <a href={importedUrl} target="_blank" rel="noopener noreferrer">@{source.owner}</a> sur {PLATFORM_LABEL[source.platform]}
        </p>
      {/if}
      <div class="field">
        <label for="reel-title">Nom</label>
        <input id="reel-title" bind:value={title} maxlength="80" autocomplete="off" />
      </div>
      <div class="grid2">
        <div class="field">
          <label for="reel-cat">Catégorie</label>
          <select id="reel-cat" bind:value={category}>
            {#each CATEGORIES as c (c.id)}
              <option value={c.id}>{c.label}</option>
            {/each}
          </select>
        </div>
        <div class="field">
          <label for="reel-servings">Portions</label>
          <input id="reel-servings" inputmode="numeric" placeholder="?" bind:value={servingsText} autocomplete="off" />
        </div>
      </div>
      <p class="small muted">
        Cuisson et assaisonnement sont comptés par portion : leurs quantités sont divisées par le nombre de portions.
      </p>
      {#if recipe.notes}<p class="small">{recipe.notes}</p>{/if}
    </div>

    {#if picks.length > 0}
      <h2>Image du plat</h2>
      <div class="card">
        <div class="picks" role="group" aria-label="Image du plat">
          <button type="button" class="pick none" aria-pressed={picked === ''} onclick={() => (picked = '')}>Aucune</button>
          {#each picks as p (p.key)}
            <button type="button" class="pick" aria-pressed={picked === p.key} onclick={() => (picked = p.key)}>
              <img src="data:{p.type};base64,{p.data}" alt={p.label} width="72" height="72" loading="lazy" />
            </button>
          {/each}
        </div>
        <p class="small muted">Vignette affichée dans tes recettes. Tu pourras la changer ou mettre ta photo.</p>
      </div>
    {/if}

    <h2>Ingrédients</h2>
    <ul class="list card rows">
      {#each rows as row (row.key)}
        <li class={{ off: !row.include }}>
          <label class="check">
            <input type="checkbox" bind:checked={row.include} />
            <span>
              {row.line.text}
              <span class={['badge', { warn: row.line.source === 'estimate' }]}>{SOURCE_BADGE[row.line.source]}</span>
            </span>
          </label>
          {#if row.include}
            <p class="small muted">{stated(row.line)}</p>
            <div class="field">
              <label class="sr-only" for="food{row.key}">Aliment pour {row.line.name}</label>
              <select id="food{row.key}" value={row.choice} onchange={(e) => onChoice(row, e.currentTarget.value)}>
                {#if row.candidates.length === 0}<option value="">Aucun aliment trouvé</option>{/if}
                {#each row.candidates as c (c.key)}
                  <option value={c.key}>
                    {c.label}{c.kcal === null ? '' : ` (${fmtInt(c.kcal)} kcal)`}{c.origin === 'mine' ? ' · mes aliments' : ''}
                  </option>
                {/each}
                <option value={OTHER}>Autre aliment…</option>
              </select>
            </div>
            <div class="field">
              <label class="sr-only" for="kind{row.key}">Rôle de {row.line.name}</label>
              <select id="kind{row.key}" bind:value={row.kind}>
                <option value="main">Ingrédient</option>
                <option value="extra">Cuisson ou assaisonnement (par portion)</option>
              </select>
            </div>
          {/if}
        </li>
      {/each}
    </ul>

    {#if missingChoice.length > 0}
      <p class="small warn-text">Choisis un aliment pour chaque ingrédient coché ({missingChoice.length} restant{missingChoice.length > 1 ? 's' : ''}).</p>
    {/if}
    <button type="button" class="primary wide" disabled={stage === 'creating' || included.length === 0 || missingChoice.length > 0} onclick={create}>
      {stage === 'creating' ? 'Création…' : 'Créer la recette'}
    </button>
    <p class="small muted">La recette s’ouvre en brouillon : quantités, cuisson et enregistrement s’y règlent.</p>
  {/if}

  <BottomSheet open={pickingFor !== null} title="Autre aliment" onclose={closePicker}>
    <FoodPicker id="reel-other" label="Rechercher un aliment" onpick={pickOther} />
  </BottomSheet>
{/if}

<style>
  ul.rows {
    padding: 0 1rem;
  }
  ul.rows li {
    padding: 0.75rem 0;
  }
  ul.rows li.off {
    opacity: 0.6;
  }
  ul.rows .field {
    margin: 0.4rem 0 0;
  }
  .picks {
    display: flex;
    gap: 0.5rem;
    overflow-x: auto;
    padding: 0.25rem 0.1rem 0.5rem;
  }
  .pick {
    flex: none;
    width: 72px;
    height: 72px;
    padding: 0;
    border-radius: 14px;
    overflow: hidden;
    border: 2px solid transparent;
  }
  .pick[aria-pressed='true'] {
    border-color: var(--accent);
  }
  .pick img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .pick.none {
    font-size: 0.8rem;
  }
  .wide {
    width: 100%;
    justify-content: center;
  }
</style>

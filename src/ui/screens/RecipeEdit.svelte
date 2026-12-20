<script lang="ts">
  /**
   * Écran Recette : création, modification, suppression (v1.19).
   * Les versions immuables restent en base (journées figées) mais ne sont plus montrées.
   *
   * Brouillons (SPEC v1.1 §6) : toute modification est enregistrée en continu dans
   * IndexedDB (Autosave) et restaurée au retour, quelle que soit la cause de la sortie.
   * Il n'y a donc plus de confirmation « modifications non enregistrées » ici.
   * Un brouillon n'est écrit que si le formulaire a un contenu (`dirty`), sinon il est retiré :
   * - recette existante : brouillon d'id = recipe_id, si le formulaire diffère de la recette ;
   * - nouvelle recette : brouillon d'id aléatoire placé dans l'URL (?brouillon=),
   *   pour que le retour depuis l'écran Aliment et le bouton Précédent le retrouvent ;
   *   formulaire vide : aucun brouillon (v1.19, plus de « Sans nom » laissé à chaque ouverture).
   *
   * v1.14 (§4, §7) : lignes groupées par rôle, lignes interchangeables, cuisson et assaisonnement par portion,
   * conversion proposée des recettes existantes.
   */
  import { onDestroy } from 'svelte';
  import { repos } from '../../data';
  import { versionTotals } from '../../domain/calc';
  import { extraMacros, perBlock } from '../../domain/entry';
  import { autoRole, ROLE_LABELS, ROLE_SHORT } from '../../domain/macroTarget';
  import { formatAgoFr, nowIso } from '../../domain/dates';
  import {
    DRAFT_SAVE_DELAY_MS,
    restoreDraftExtras,
    restoreDraftLines,
    type RestoredExtra,
    type RestoredLine,
  } from '../../domain/drafts';
  import { fmt1, fmtInt, parseNumber } from '../../domain/format';
  import { formatLine } from '../../domain/amountFormat';
  import { cookingContext, cookingSnapshotOf, overrideState } from '../../domain/cooking';
  import { conversionCandidates, typicalPortionKcal, type Candidate } from '../../domain/convert';
  import { TRASH_DAYS } from '../../domain/trash';
  import { isFoodEntry, recipeVersionIds } from '../../domain/foodEntries';
  import {
    CATEGORIES,
    MACRO_ROLES,
    snapshotOf,
    type Category,
    type CookingMode,
    type CookingOverride,
    type CookingSnapshot,
    type DraftExtraLine,
    type DraftLine,
    type ExtraLine,
    type Food,
    type FoodGroup,
    type MacroRole,
    type ImageInput,
    type Recipe,
    type RecipeImage,
    type RecipeDraft,
    type RecipeLine,
    type RecipeVersion,
    type Template,
  } from '../../domain/types';
  import { availableUnits, defaultUnit, hasUnitWeight, unitOptionLabel } from '../../domain/units';
  import { validateExtraLines, validateLines } from '../../domain/validation';
  import { sameContent } from '../../domain/versions';
  import BottomSheet from '../components/BottomSheet.svelte';
  import NameSheet from '../components/NameSheet.svelte';
  import { ROLE_EMOJI, ROLE_ORDER } from '../roleStyle';
  import { Autosave } from '../autosave';
  import FoodPicker from '../components/FoodPicker.svelte';
  import Macros from '../components/Macros.svelte';
  import RecipeLook from '../components/RecipeLook.svelte';
  import PortionTable from '../components/PortionTable.svelte';
  import { isImportedDraft, safeReturnPath, withoutParam, withReturn } from '../paths';
  import { confirmAction } from '../confirm.svelte';
  import { currentPath, go, href, replace, route } from '../router.svelte';
  import { attempt, notify } from '../toast.svelte';
  import { parseSourceUrl } from '../../domain/sourceUrl';

  let { id }: { id: string } = $props();
  const isNew = $derived(id === 'new');

  /** Ligne du formulaire ; `unitReset` : unité repassée de `u` à g (aliment sans poids unitaire). */
  type FormLine = RestoredLine & { key: number };
  /** Ligne d'assaisonnement du formulaire (quantité par portion). */
  type FormExtra = RestoredExtra & { key: number };

  let recipe = $state<Recipe | undefined>(undefined);
  let versions = $state<RecipeVersion[]>([]);
  let name = $state('');
  let category = $state<Category>('plat');
  /** Lien de la préparation, tel que saisi (v1.17.1). */
  let sourceUrl = $state('');
  /** Emoji (v1.25) : null = automatique. */
  let emoji = $state<string | null>(null);
  /** Image du plat (v1.25) : undefined = celle enregistrée (`savedImage`), null = retirée, objet = nouvelle. */
  let image = $state<ImageInput | null | undefined>(undefined);
  let savedImage = $state<RecipeImage | undefined>(undefined);
  let lines = $state<FormLine[]>([]);
  /** Mode de cuisson choisi (null : aucun) et assaisonnement (v1.14 §4). */
  let cookingModeId = $state<string | null>(null);
  let extras = $state<FormExtra[]>([]);
  /** Modes non supprimés (archivés compris : la recette peut en garder un), réglages personnels, groupes. */
  let modes = $state<CookingMode[]>([]);
  let overrides = $state<CookingOverride[]>([]);
  let foodGroups = $state<FoodGroup[]>([]);
  let groupFoods = $state(new Map<string, Food>());
  /** Feuille « Nouveau groupe » ouverte pour la ligne de cette clé. */
  let newGroupFor = $state<number | null>(null);
  /** Feuille « Changer l'aliment par défaut » ouverte pour la ligne de cette clé. */
  let changeFoodFor = $state<number | null>(null);
  /** Conversion (§7) : portion type, recettes écartées sur cet appareil, modèles qui utilisent la recette. */
  let portionKcal = $state(500);
  let dismissed = $state<string[]>([]);
  let usedBy = $state<Template[]>([]);
  let converted = $state(false);
  let unchecked = $state<number[]>([]);
  let loaded = $state(false);
  let saving = $state(false);
  let tried = $state(false);
  /** Aliments supprimés retirés du formulaire (version ou brouillon). */
  let missingFoods = $state<string[]>([]);
  let keySeq = 0;

  // ----- État du brouillon -----
  let draftId = '';
  let draftCreatedAt = '';
  /** Version courante quand le brouillon a été commencé. */
  let draftBase: string | undefined;
  /** Date du brouillon restauré à l'ouverture (bandeau), null sinon. */
  let restoredAt = $state<string | null>(null);
  /** La recette a reçu une nouvelle version (import) depuis le début du brouillon. */
  let conflict = $state(false);
  /** Un brouillon existe en base pour cet écran. */
  let hasDraft = false;

  const current = $derived(versions.at(-1));

  function toFormLines(restored: RestoredLine[]): FormLine[] {
    return restored.map((l) => ({ ...l, key: ++keySeq }));
  }

  const qtyText = (n: number) => String(n).replace('.', ',');

  /** Texte du lien : nom du site (« Voir sur instagram.com »). */
  const sourceLabel = (url: string) => `Voir sur ${new URL(url).hostname.replace(/^(www|m|vm|vt)\./, '')}`;

  /** Relit les aliments des lignes (brouillon ou version) depuis la base. */
  async function restoreLines(src: DraftLine[]) {
    const ids = [...new Set(src.map((l) => l.food_id))];
    const foods = await repos().foods.getMany(ids);
    return restoreDraftLines(src, foods);
  }

  async function restoreExtras(src: DraftExtraLine[]) {
    const foods = await repos().foods.getMany([...new Set(src.map((l) => l.food_id))]);
    const r = restoreDraftExtras(src, foods);
    return { lines: r.lines.map((l): FormExtra => ({ ...l, key: ++keySeq })), removed: r.removed };
  }

  /** Remplit le formulaire depuis la version courante (ou vide pour une nouvelle recette). */
  async function fillFromVersion() {
    name = recipe?.name ?? '';
    category = recipe?.category ?? 'plat';
    sourceUrl = recipe?.source_url ?? '';
    emoji = recipe?.emoji ?? null;
    image = undefined;
    const src = (current?.lines ?? []).map((l) => {
      const d: DraftLine = { food_id: l.food_id, quantity: qtyText(l.quantity), unit: l.unit };
      if (l.role !== undefined) d.role = l.role;
      if (l.group_id !== undefined && l.slot_id !== undefined) {
        d.group_id = l.group_id;
        d.slot_id = l.slot_id;
      }
      return d;
    });
    const r = await restoreLines(src);
    lines = toFormLines(r.lines);
    cookingModeId = current?.cooking?.mode_id ?? null;
    const x = await restoreExtras((current?.extras ?? []).map((l) => ({ food_id: l.food_id, quantity: qtyText(l.quantity), unit: l.unit })));
    extras = x.lines;
    missingFoods = [...r.removed, ...x.removed];
  }

  /** Catalogue de la cuisine et données de la conversion. */
  async function loadCooking() {
    const r = repos();
    const [md, ov, gr, settings] = await Promise.all([
      r.cooking.allModes(),
      r.cooking.overrides(),
      r.cooking.groups({ includeArchived: true }),
      r.settings.get(),
    ]);
    modes = md;
    overrides = ov;
    foodGroups = gr;
    dismissed = settings.convert_dismissed ?? [];
    const ids = [...new Set(gr.flatMap((g) => g.food_ids))];
    const foods = await r.foods.getMany(ids);
    groupFoods = new Map([...foods].flatMap(([k, f]) => (f && !f.deleted_at ? [[k, f] as [string, Food]] : [])));
    if (!isNew) {
      const [days, templates] = await Promise.all([r.days.list(), r.templates.list()]);
      const versionsOf = await r.recipes.getVersions(days.flatMap((d) => recipeVersionIds(d.entries)));
      portionKcal = typicalPortionKcal(id, days, (v) => versionsOf.get(v)?.recipe_id);
      usedBy = templates.filter((t) => t.entries.some((e) => !isFoodEntry(e) && e.recipe_id === id));
    }
  }

  async function load() {
    const r = repos();
    // Brouillon que l'import vient de créer : pas de bandeau « Brouillon restauré » (ce n'est pas une reprise).
    const justImported = isNew && isImportedDraft(route.query);
    if (justImported) replace(withoutParam(currentPath(), 'origine'));
    if (isNew) {
      draftId = route.query.get('brouillon') ?? '';
      if (!draftId) {
        draftId = crypto.randomUUID();
        // Remplace l'entrée d'historique : Précédent ne ramène pas à une URL sans brouillon.
        replace(`/recette/new?brouillon=${draftId}`);
      }
    } else {
      draftId = id;
      recipe = await r.recipes.get(id);
      versions = await r.recipes.versions(id);
      savedImage = await r.recipes.image(id);
    }
    await loadCooking();
    await fillFromVersion();

    const d = await r.drafts.get(draftId);
    hasDraft = !!d;
    draftBase = d ? d.base_version_id : current?.id;
    draftCreatedAt = d?.created_at ?? nowIso();
    if (d) {
      name = d.name;
      category = d.category;
      if (d.source_url !== undefined) sourceUrl = d.source_url;
      if (d.emoji !== undefined) emoji = d.emoji;
      if (d.image !== undefined) image = d.image;
      const restored = await restoreLines(d.lines);
      lines = toFormLines(restored.lines);
      missingFoods = restored.removed;
      // Brouillon antérieur à la v1.14 : cuisson et assaisonnement de la version de base.
      if (d.cooking_mode_id !== undefined) cookingModeId = d.cooking_mode_id;
      if (d.extras !== undefined) {
        const x = await restoreExtras(d.extras);
        extras = x.lines;
        missingFoods = [...missingFoods, ...x.removed];
      }
      restoredAt = justImported ? null : d.updated_at;
      conflict = !isNew && d.base_version_id !== current?.id;
    }
    await addFromReturn();
    // Premier passage de l'effet d'enregistrement : un brouillon vide déjà en base est retiré.
    loaded = true;
  }

  /** Retour de « Créer un aliment personnalisé » : l'aliment créé devient une nouvelle ligne. */
  async function addFromReturn() {
    const foodId = route.query.get('ajout');
    if (!foodId) return;
    const f = await repos().foods.get(foodId);
    if (f && !f.deleted_at && !lines.some((l) => l.food.id === f.id)) addFood(f);
    replace(withoutParam(currentPath(), 'ajout'));
  }

  // ----- Brouillon : enregistrement continu -----

  /** Contenu du formulaire tel que stocké dans le brouillon. */
  const draftLines = $derived<DraftLine[]>(
    lines.map((l) => {
      const d: DraftLine = { food_id: l.food.id, quantity: l.quantity, unit: l.unit };
      if (l.role !== undefined) d.role = l.role;
      if (l.group_id !== undefined && l.slot_id !== undefined) {
        d.group_id = l.group_id;
        d.slot_id = l.slot_id;
      }
      return d;
    }),
  );
  const draftExtras = $derived<DraftExtraLine[]>(extras.map((l) => ({ food_id: l.food.id, quantity: l.quantity, unit: l.unit })));

  async function writeDraft() {
    const r = repos();
    // Recette existante revenue à l'identique, ou nouvelle recette vide : plus rien à garder.
    if (!dirty) {
      if (hasDraft && (await done(() => r.drafts.remove(draftId)))) hasDraft = false;
      return;
    }
    const d: RecipeDraft = {
      id: draftId,
      name,
      category,
      lines: $state.snapshot(draftLines),
      cooking_mode_id: cookingModeId,
      extras: $state.snapshot(draftExtras),
      source_url: sourceUrl,
      emoji,
      created_at: draftCreatedAt,
      updated_at: nowIso(),
    };
    if (image !== undefined) d.image = $state.snapshot(image);
    if (!isNew) d.recipe_id = id;
    if (draftBase !== undefined) d.base_version_id = draftBase;
    if (await done(() => r.drafts.put(d))) hasDraft = true;
  }

  /** `attempt` pour une écriture sans résultat : vrai si elle a réussi. */
  async function done(fn: () => Promise<void>): Promise<boolean> {
    return !!(await attempt(async () => {
      await fn();
      return true;
    }));
  }

  const autosave = new Autosave(writeDraft, DRAFT_SAVE_DELAY_MS);

  // Chaque modification (nom, catégorie, lignes, quantités, unités) programme une écriture.
  $effect(() => {
    void JSON.stringify([name, category, sourceUrl, draftLines, cookingModeId, draftExtras, emoji, image]);
    if (loaded) autosave.schedule();
  });

  // Sortie de l'écran (autre onglet, Précédent, lien) : écriture immédiate.
  onDestroy(() => {
    void autosave.flush().then(() => autosave.dispose());
  });

  /** Navigation vers un autre écran avec retour ici, après avoir écrit le brouillon. */
  async function leaveWithReturn(path: string) {
    await autosave.flush();
    go(withReturn(path, currentPath()));
  }

  /**
   * Nouvelle recette : le brouillon est supprimé et l'écran quitté (sinon l'effet d'enregistrement
   * le réécrirait). Recette existante : le formulaire revient à la recette enregistrée.
   */
  async function discardDraft() {
    const ok = await confirmAction(
      isNew
        ? { title: 'Supprimer le brouillon ?', message: 'Cette nouvelle recette ne sera pas créée.', confirmLabel: 'Supprimer' }
        : {
            title: 'Abandonner le brouillon ?',
            message: 'Les modifications non enregistrées de cette recette seront perdues.',
            confirmLabel: 'Abandonner',
          },
    );
    if (!ok) return;
    if (isNew) {
      await autosave.close();
      if (!(await done(() => repos().drafts.remove(draftId)))) {
        autosave.reopen();
        return;
      }
      hasDraft = false;
      replace(back ?? '/catalogue');
      return;
    }
    await autosave.cancel();
    if (!(await done(() => repos().drafts.remove(draftId)))) return;
    hasDraft = false;
    restoredAt = null;
    conflict = false;
    draftBase = current?.id;
    draftCreatedAt = nowIso();
    await fillFromVersion();
  }

  /** « Garder mon brouillon » : il repart de la version courante, le conflit est levé. */
  function keepDraft() {
    draftBase = current?.id;
    conflict = false;
    autosave.schedule();
  }

  // ----- Formulaire -----

  // Même ordre des clés que l'écriture (dexieRepos.buildLines) : la comparaison avec la version est textuelle.
  const preview = $derived<RecipeLine[]>(
    lines.map((l) => {
      const r: RecipeLine = { food_id: l.food.id, food_snapshot: snapshotOf(l.food), quantity: parseNumber(l.quantity) ?? NaN, unit: l.unit };
      if (l.role !== undefined) r.role = l.role;
      if (l.group_id !== undefined && l.slot_id !== undefined) {
        r.group_id = l.group_id;
        r.slot_id = l.slot_id;
      }
      return r;
    }),
  );
  const previewExtras = $derived<ExtraLine[]>(
    extras.map((l) => ({ food_id: l.food.id, food_snapshot: snapshotOf(l.food), quantity: parseNumber(l.quantity) ?? NaN, unit: l.unit })),
  );
  const modeById = $derived(new Map(modes.map((m) => [m.id, m])));
  /** Cuisson telle qu'elle sera enregistrée : instantané du mode actuel, ou celui de la version si le mode a disparu. */
  const previewCooking = $derived.by((): CookingSnapshot | undefined => {
    if (cookingModeId === null) return undefined;
    const m = modeById.get(cookingModeId);
    if (m) return cookingSnapshotOf(m);
    return current?.cooking?.mode_id === cookingModeId ? current.cooking : undefined;
  });
  const errors = $derived([
    ...validateLines(preview),
    ...validateExtraLines(previewExtras),
    ...(cookingModeId !== null && !previewCooking ? ['Mode de cuisson introuvable.'] : []),
  ]);
  const totals = $derived(versionTotals({ lines: preview.filter((l) => Number.isFinite(l.quantity)) }));
  /** Partie fixe d'une portion : cuisson et assaisonnement. */
  const fixedKcal = $derived(extraMacros([...(previewCooking?.lines ?? []), ...previewExtras.filter((l) => Number.isFinite(l.quantity))]).kcal);
  const per = $derived(errors.length === 0 ? perBlock({ lines: preview }) : []);
  const linesChanged = $derived(!current || !sameContent(current, { lines: preview, cooking: previewCooking, extras: previewExtras }));
  /** null : pas de lien ; undefined : lien invalide (enregistrement bloqué). */
  const parsedSourceUrl = $derived(parseSourceUrl(sourceUrl));
  const metaChanged = $derived(
    !recipe ||
      recipe.name !== name.trim() ||
      recipe.category !== category ||
      (recipe.source_url ?? null) !== (parsedSourceUrl ?? sourceUrl.trim()) ||
      (recipe.emoji ?? null) !== emoji ||
      image !== undefined,
  );
  const dirty = $derived(
    loaded &&
      (isNew
        ? lines.length > 0 ||
          name.trim() !== '' ||
          sourceUrl.trim() !== '' ||
          extras.length > 0 ||
          cookingModeId !== null ||
          emoji !== null ||
          (image ?? null) !== null
        : linesChanged || metaChanged),
  );

  /** Lignes principales groupées par rôle : protéines, lipides, glucides (§4). */
  const sections = $derived(
    ROLE_ORDER.map((role) => ({ role, lines: lines.filter((l) => (l.role ?? autoRole(l.food)) === role) })).filter((x) => x.lines.length > 0),
  );

  const groupById = $derived(new Map(foodGroups.map((g) => [g.id, g])));
  /** Groupes proposés pour une ligne : non archivés, et celui de la ligne même s'il l'est. */
  function groupsFor(l: FormLine): FoodGroup[] {
    return foodGroups.filter((g) => !g.archived || g.id === l.group_id).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  /** Interchangeable : aucun, un groupe (slot généré au premier choix), ou « + Nouveau groupe ». */
  async function setGroup(l: FormLine, value: string) {
    if (value === '__new') {
      newGroupFor = l.key;
      return;
    }
    if (value === '') {
      delete l.group_id;
      delete l.slot_id;
      return;
    }
    l.group_id = value;
    l.slot_id ??= crypto.randomUUID();
    const g = groupById.get(value);
    if (!g || g.food_ids.includes(l.food.id)) return;
    const ok = await confirmAction({
      title: `Ajouter ${l.food.name} à ${g.name} ?`,
      message: 'Le groupe est partagé : l’aliment sera proposé partout où ce groupe est utilisé.',
      confirmLabel: 'Ajouter',
    });
    if (ok) await addToGroup(g.id, l.food);
  }

  async function addToGroup(groupId: string, f: Food) {
    const g = await attempt(() => repos().cooking.addToGroup(groupId, f.id));
    if (!g) return;
    foodGroups = foodGroups.map((x) => (x.id === g.id ? g : x));
    groupFoods = new Map([...groupFoods, [f.id, f]]);
  }

  async function createGroup(groupName: string): Promise<boolean> {
    const l = lines.find((x) => x.key === newGroupFor);
    if (!l) return false;
    const g = await attempt(() => repos().cooking.createGroup({ name: groupName, food_ids: [l.food.id] }));
    if (!g) return false;
    foodGroups = [...foodGroups, g];
    groupFoods = new Map([...groupFoods, [l.food.id, l.food]]);
    l.group_id = g.id;
    l.slot_id ??= crypto.randomUUID();
    return true;
  }

  /** Aliment par défaut d'une ligne interchangeable : la quantité est gardée, l'utilisateur la vérifie. */
  function setDefaultFood(l: FormLine, f: Food) {
    l.food = f;
    if (l.unit === 'u' && !hasUnitWeight(f)) {
      l.unit = 'g';
      l.unitReset = true;
    }
    changeFoodFor = null;
  }

  const changing = $derived(lines.find((l) => l.key === changeFoodFor));
  const changingGroup = $derived(changing?.group_id ? groupById.get(changing.group_id) : undefined);

  // ----- Cuisson et assaisonnement -----

  /** Modes proposés : non archivés, et celui de la recette même s'il l'est. */
  const modeOptions = $derived(
    modes.filter((m) => !m.archived || m.id === cookingModeId).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
  );
  const ctx = $derived(cookingContext(overrides, modes));
  /** Réglage personnel du mode choisi (§4) : « Pour toi : … ». */
  const forMe = $derived.by(() => {
    if (cookingModeId === null) return null;
    const st = overrideState(cookingModeId, ctx.overrides, ctx.modes);
    if (st.kind === 'replace') return `Pour toi : ${st.replacement ? st.replacement.name : 'aucune cuisson'}`;
    if (st.kind === 'invalid') return 'Ton réglage personnel pour ce mode est ignoré (mode de remplacement archivé ou supprimé).';
    return null;
  });

  function addExtra(f: Food) {
    extras = [...extras, { key: ++keySeq, food: f, quantity: '', unit: defaultUnit(f), unitReset: false }];
  }

  function removeExtra(key: number) {
    extras = extras.filter((x) => x.key !== key);
  }

  // ----- Conversion (§7) -----

  /** Candidats sur la version courante, tant que la recette n'est ni convertie ni écartée (formulaire intact). */
  const conversion = $derived(
    !isNew && current && !dismissed.includes(id) && !converted && !dirty
      ? conversionCandidates(current, modes, portionKcal)
      : null,
  );

  function candidateText(c: Candidate): string {
    const q = formatLine({ food_snapshot: c.line.food_snapshot, quantity: c.quantity, unit: c.unit });
    if (c.kind === 'extra') return `${c.line.food_snapshot.name} : déplacer en assaisonnement (${q} par portion)`;
    return `${c.line.food_snapshot.name} : passer en cuisson ${c.mode ? `« ${c.mode.name} »` : '« Poêle » (nouveau mode)'} (${q} par portion)`;
  }

  /** « Convertir » : modifie le formulaire (brouillon) ; l'utilisateur vérifie puis enregistre une nouvelle version. */
  async function convert() {
    if (!conversion) return;
    const picked = conversion.candidates.filter((c) => !unchecked.includes(c.index));
    if (picked.length === 0) return;
    let next = [...lines];
    const added: FormExtra[] = [];
    for (const c of picked) {
      const at = next.findIndex((l) => l.food.id === c.line.food_id && l.unit === c.line.unit);
      const formLine = at >= 0 ? next[at] : undefined;
      if (at >= 0) next = next.filter((_, i) => i !== at);
      if (c.kind === 'cooking') {
        let modeId = c.mode?.id;
        if (!modeId) {
          // Préréglage Poêle créé avec cet aliment (§7) : la quantité proposée devient celle du mode.
          const m = await attempt(() =>
            repos().cooking.createMode({ name: 'Poêle', lines: [{ food_id: c.line.food_id, quantity: c.quantity, unit: c.unit }] }),
          );
          if (!m) return;
          modes = [...modes, m];
          modeId = m.id;
        }
        cookingModeId = modeId;
      } else if (formLine) {
        added.push({ key: ++keySeq, food: formLine.food, quantity: qtyText(c.quantity), unit: c.unit, unitReset: false });
      }
    }
    lines = next;
    extras = [...extras, ...added];
    converted = true;
    notify('Recette convertie : vérifie, puis enregistre.');
  }

  async function dismissConversion() {
    const next = [...dismissed, id];
    if (await attempt(() => repos().settings.set({ convert_dismissed: next }))) dismissed = next;
  }

  /** Un aliment sans kcal est ajouté mais bloque l'enregistrement (validateLines) avec un lien pour le compléter. */
  function addFood(f: Food) {
    lines = [...lines, { key: ++keySeq, food: f, quantity: '', unit: defaultUnit(f), unitReset: false }];
  }

  /** Rôle du mode macros : '' = automatique (macro dominante de l'aliment). */
  function setRole(l: FormLine, value: string) {
    if (value === '') delete l.role;
    else l.role = value as MacroRole;
  }

  async function removeLine(key: number) {
    const l = lines.find((x) => x.key === key);
    if (!l) return;
    const ok = await confirmAction({
      title: 'Retirer cet ingrédient ?',
      message: `« ${l.food.name} » sera retiré de la recette. La recette n'est modifiée qu'à l'enregistrement.`,
      confirmLabel: 'Retirer',
    });
    if (ok) lines = lines.filter((x) => x.key !== key);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    tried = true;
    if (errors.length > 0 || !name.trim() || parsedSourceUrl === undefined) return;
    saving = true;
    // Plus d'écriture de brouillon : il est supprimé dans la transaction d'enregistrement.
    await autosave.close();
    const inputs = preview.map((l) => ({ food_id: l.food_id, quantity: l.quantity, unit: l.unit, role: l.role, group_id: l.group_id, slot_id: l.slot_id }));
    const extraInputs = previewExtras.map((l) => ({ food_id: l.food_id, quantity: l.quantity, unit: l.unit }));
    try {
      const res = await attempt(() =>
        repos().recipes.save({
          recipeId: isNew ? undefined : id,
          name,
          category,
          lines: inputs,
          cookingModeId,
          extras: extraInputs,
          draftId,
          sourceUrl: parsedSourceUrl,
          emoji,
          ...(image !== undefined ? { image: $state.snapshot(image) } : {}),
        }),
      );
      if (!res) {
        autosave.reopen();
        autosave.schedule();
        return;
      }
      hasDraft = false;
      if (isNew) {
        notify('Recette créée.');
        // replace : Précédent ne revient pas sur le brouillon, désormais supprimé.
        replace(`/recette/${res.recipe.id}`);
        return;
      }
      notify('Recette enregistrée.');
      recipe = res.recipe;
      versions = await repos().recipes.versions(id);
      savedImage = await repos().recipes.image(id);
      image = undefined;
      restoredAt = null;
      conflict = false;
      draftBase = current?.id;
      draftCreatedAt = nowIso();
      converted = false;
      await fillFromVersion();
      tried = false;
      autosave.reopen();
    } finally {
      saving = false;
    }
  }

  async function restoreRecipe() {
    const r = await attempt(() => repos().recipes.restore(id), 'Recette restaurée.');
    if (r) recipe = r;
  }

  /** Suppression (v1.19) : la recette quitte le catalogue ; les journées qui l'utilisent la gardent. */
  async function removeRecipe() {
    if (!recipe) return;
    const used = usedBy.length > 0 ? ` Elle sera ignorée dans ${usedBy.length > 1 ? 'les modèles' : 'le modèle'} ${usedBy.map((t) => `« ${t.name} »`).join(', ')}.` : '';
    const ok = await confirmAction({
      title: 'Supprimer la recette ?',
      message: `« ${recipe.name} » disparaît des recettes ; tu la retrouves ${TRASH_DAYS} jours dans « Supprimées récemment ». Les journées où elle figure la gardent.${used}`,
      confirmLabel: 'Supprimer',
    });
    if (!ok) return;
    await autosave.close();
    if (!(await done(() => repos().recipes.remove(id)))) {
      autosave.reopen();
      return;
    }
    hasDraft = false;
    notify('Recette supprimée.');
    replace(back ?? '/catalogue');
  }

  void load();

  /** Écran appelant (ex. détail d'une recette du jour), sinon le catalogue. */
  const back = $derived(safeReturnPath(route.query.get('retour')));
</script>

<a class="btn ghost" href={href(back ?? '/catalogue')}>{back ? '‹ Retour' : '‹ Recettes'}</a>

{#if !loaded}
  <p class="muted">Chargement…</p>
{:else if !isNew && !recipe}
  <p>Recette introuvable.</p>
{:else if recipe?.deleted_at}
  <!-- Recette supprimée (v1.20.2) : consultation et restauration, pas de modification. -->
  <h1 style="margin-top: 0.5rem">{recipe.name}</h1>
  <div class="banner info" role="status">
    <span>Supprimée {formatAgoFr(recipe.deleted_at)}. Les journées où elle figure la gardent.</span>
    <button class="primary" onclick={restoreRecipe}>Restaurer</button>
  </div>
  {#if current}
    {const t = $derived(versionTotals(current))}
    <div class="card">
      <h2>Ingrédients</h2>
      <ul class="small">
        {#each current.lines as l, j (j)}
          <li>
            {l.food_snapshot.name} : {fmt1(l.quantity)} {unitOptionLabel(l.unit, l.food_snapshot)}
            {#if l.role}<span class="muted"> · {ROLE_SHORT[l.role]}</span>{/if}
            {#if l.group_id}<span class="muted"> · interchangeable</span>{/if}
          </li>
        {/each}
        {#if current.cooking}<li>🍳 {current.cooking.name}</li>{/if}
        {#each current.extras ?? [] as x, j (j)}<li>🧂 {formatLine(x)}</li>{/each}
      </ul>
      <p class="num">
        <strong>{fmtInt(t.kcal)} kcal</strong><br />
        <span class="muted small"><Macros values={t} fmt={fmt1} /></span>
      </p>
      {#if recipe.source_url}<p><a href={recipe.source_url} target="_blank" rel="noopener noreferrer">{sourceLabel(recipe.source_url)}</a></p>{/if}
    </div>
  {/if}
{:else}
  <h1 style="margin-top: 0.5rem">{isNew ? 'Nouvelle recette' : name || 'Recette'}</h1>

  {#if conflict}
    <div class="banner" role="status">
      <span>La recette a changé depuis ce brouillon.</span>
      <span class="row">
        <button class="ghost" onclick={keepDraft}>Garder mon brouillon</button>
        <button onclick={discardDraft}>Abandonner</button>
      </span>
    </div>
  {:else if restoredAt}
    <div class="banner info" role="status">
      <span>Brouillon restauré (modifié {formatAgoFr(restoredAt)})</span>
      <button class="ghost" onclick={discardDraft}>{isNew ? 'Supprimer' : 'Abandonner'}</button>
    </div>
  {/if}

  {#if conversion?.oilOnly}
    <div class="banner info convert" role="status">
      <p>Les modes de cuisson remplacent cette recette. La supprimer ? Les journées où elle figure la gardent.</p>
      {#if usedBy.length > 0}
        <p class="small">Modèles qui l'utilisent : {usedBy.map((t) => t.name).join(', ')}.</p>
      {/if}
      <span class="row">
        <button class="ghost" onclick={dismissConversion}>Ne plus proposer</button>
        <button class="primary" onclick={removeRecipe}>Supprimer</button>
      </span>
    </div>
  {:else if conversion && conversion.candidates.length > 0}
    <div class="banner info convert" role="status">
      <p><strong>Cuisson et assaisonnement</strong> : ces lignes peuvent passer en quantités fixes par portion
        (portion type : {fmtInt(conversion.portionKcal)} kcal).</p>
      <ul class="cands">
        {#each conversion.candidates as c (c.index)}
          <li>
            <label class="check">
              <input
                type="checkbox"
                checked={!unchecked.includes(c.index)}
                onchange={(e) => (unchecked = e.currentTarget.checked ? unchecked.filter((x) => x !== c.index) : [...unchecked, c.index])}
              />
              {candidateText(c)}
            </label>
          </li>
        {/each}
      </ul>
      <span class="row">
        <button class="ghost" onclick={dismissConversion}>Ne plus proposer</button>
        <button class="primary" disabled={conversion.candidates.every((c) => unchecked.includes(c.index))} onclick={convert}>Convertir</button>
      </span>
    </div>
  {/if}

  <form onsubmit={save} novalidate>
    <div class="card">
      <RecipeLook {name} {category} bind:emoji bind:image saved={savedImage} />
      <div class="field">
        <label for="rname">Nom</label>
        <input id="rname" bind:value={name} required autocomplete="off" />
      </div>
      <div class="field">
        <label for="rcat">Catégorie</label>
        <select id="rcat" bind:value={category}>
          {#each CATEGORIES as c (c.id)}
            <option value={c.id}>{c.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="rsource">Lien de la préparation</label>
        <input
          id="rsource"
          type="url"
          inputmode="url"
          bind:value={sourceUrl}
          placeholder="https://…"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          aria-invalid={parsedSourceUrl === undefined}
        />
        {#if parsedSourceUrl}
          <p class="small">
            <a href={parsedSourceUrl} target="_blank" rel="noopener noreferrer">{sourceLabel(parsedSourceUrl)} ↗</a>
          </p>
        {:else if parsedSourceUrl === undefined}
          <p class="small warn-text">Lien https:// attendu.</p>
        {/if}
      </div>
    </div>

    <div class="card">
      <h2>Ingrédients (tels que cuisinés, en cru)</h2>
      {#if missingFoods.length > 0}
        <p class="errors">Aliments introuvables retirés : {missingFoods.join(', ')}.</p>
      {/if}
      {#each sections as sec (sec.role)}
        <h3 class="role-head"><span aria-hidden="true">{ROLE_EMOJI[sec.role]}</span> {ROLE_LABELS[sec.role]}</h3>
        {#each sec.lines as l (l.key)}
          {@render lineRow(l)}
        {/each}
      {/each}
      <FoodPicker
        onpick={addFood}
        exclude={lines.map((l) => l.food.id)}
        oncreate={(code) => leaveWithReturn(code ? `/aliment/new?codebarre=${code}` : '/aliment/new')}
        scan
      />
    </div>

    <div class="card">
      <h2><span aria-hidden="true">🍳</span> Cuisson</h2>
      <div class="field">
        <label for="rmode">Mode</label>
        <select id="rmode" value={cookingModeId ?? ''} onchange={(e) => (cookingModeId = e.currentTarget.value || null)}>
          <option value="">Aucun</option>
          {#each modeOptions as m (m.id)}
            <option value={m.id}>{m.name}{m.archived ? ' (archivé)' : ''}</option>
          {/each}
          {#if cookingModeId !== null && !modeById.has(cookingModeId) && current?.cooking?.mode_id === cookingModeId}
            <option value={cookingModeId}>{current.cooking.name} (supprimé)</option>
          {/if}
        </select>
      </div>
      {#if previewCooking}
        {#if previewCooking.lines.length === 0}
          <p class="small muted">N'ajoute rien.</p>
        {:else}
          <ul class="small ro-lines">
            {#each previewCooking.lines as x, j (j)}<li>{formatLine(x)}</li>{/each}
          </ul>
        {/if}
      {/if}
      {#if forMe}<p class="small accent-text">{forMe}</p>{/if}
      <button type="button" class="ghost small" onclick={() => leaveWithReturn('/reglages')}>Régler les modes</button>
    </div>

    <div class="card">
      <h2><span aria-hidden="true">🧂</span> Assaisonnement</h2>
      <p class="small muted">Par portion, non pesé.</p>
      {#each extras as x (x.key)}
        <div class="line">
          <div>{x.food.name}</div>
          {#if x.unitReset}
            <p class="small warn-text">L'aliment n'a plus de poids unitaire : unité repassée en g, vérifiez la quantité.</p>
          {/if}
          <div class="row">
            <label class="sr-only" for="xq{x.key}">Quantité de {x.food.name} par portion</label>
            <input id="xq{x.key}" class="qty" inputmode="decimal" placeholder="Quantité" bind:value={x.quantity} autocomplete="off" />
            <label class="sr-only" for="xu{x.key}">Unité</label>
            <select id="xu{x.key}" class="unit" bind:value={x.unit} onchange={() => (x.unitReset = false)}>
              {#each availableUnits(x.food) as u (u)}
                <option value={u}>{unitOptionLabel(u, x.food)}</option>
              {/each}
            </select>
            <button type="button" class="ghost" aria-label="Retirer {x.food.name}" onclick={() => removeExtra(x.key)}>✕</button>
          </div>
        </div>
      {/each}
      <FoodPicker id="extra-food-q" label="Ajouter un assaisonnement" onpick={addExtra} exclude={extras.map((x) => x.food.id)} />
    </div>

    <div class="card">
      <h2>Totaux</h2>
      <p class="num">
        <strong>{fmtInt(totals.kcal)} kcal</strong>
        {#if fixedKcal > 0}<span class="muted"> + {fmtInt(fixedKcal)} kcal par portion</span>{/if}<br />
        <span class="muted small">
          <Macros values={totals} fmt={fmt1} />
        </span>
      </p>
      {#if per.length > 0}
        <h3>Pour 100 kcal</h3>
        <PortionTable lines={per} />
      {/if}
    </div>

    {#if tried && (errors.length > 0 || !name.trim() || parsedSourceUrl === undefined)}
      <ul class="errors">
        {#if !name.trim()}<li>Le nom est requis.</li>{/if}
        {#if parsedSourceUrl === undefined}<li>Le lien de la préparation doit commencer par https://.</li>{/if}
        {#each errors as e (e)}<li>{e}</li>{/each}
      </ul>
    {/if}

    <div class="row wrap">
      <button class="primary" type="submit" disabled={saving || (!isNew && !dirty)}>
        {isNew ? 'Créer la recette' : 'Enregistrer'}
      </button>
      {#if recipe}
        <button type="button" class="danger" onclick={removeRecipe}>Supprimer</button>
      {:else if dirty}
        <button type="button" class="ghost" onclick={discardDraft}>Supprimer le brouillon</button>
      {/if}
    </div>
  </form>
{/if}

<!-- Ligne principale : quantité, unité, rôle, ligne interchangeable (v1.14 §4). -->
{#snippet lineRow(l: FormLine)}
  <div class="line">
    <div class="grow">
      <div>
        {l.food.name}
        {#if l.group_id}
          <button type="button" class="ghost small change" onclick={() => (changeFoodFor = l.key)}>Changer</button>
        {/if}
        {#if l.food.kcal_100g === null}
          <button type="button" class="badge danger link" onclick={() => leaveWithReturn(`/aliment/${l.food.id}`)}>kcal manquant : compléter</button>
        {/if}
      </div>
      {#if l.unitReset}
        <p class="small warn-text">L'aliment n'a plus de poids unitaire : unité repassée en g, vérifiez la quantité.</p>
      {/if}
      <div class="row">
        <label class="sr-only" for="q{l.key}">Quantité de {l.food.name}</label>
        <input id="q{l.key}" class="qty" inputmode="decimal" placeholder="Quantité" bind:value={l.quantity} autocomplete="off" />
        <label class="sr-only" for="u{l.key}">Unité</label>
        <select id="u{l.key}" class="unit" bind:value={l.unit} onchange={() => (l.unitReset = false)}>
          {#each availableUnits(l.food) as u (u)}
            <option value={u}>{unitOptionLabel(u, l.food)}</option>
          {/each}
        </select>
        <button type="button" class="ghost" aria-label="Retirer {l.food.name}" onclick={() => removeLine(l.key)}>✕</button>
      </div>
      <div class="row role">
        <label class="small muted" for="r{l.key}">Rôle (mode macros)</label>
        <select id="r{l.key}" class="small" value={l.role ?? ''} onchange={(e) => setRole(l, e.currentTarget.value)}>
          <option value="">Auto ({ROLE_SHORT[autoRole(l.food)]})</option>
          {#each MACRO_ROLES as r (r)}
            <option value={r}>{ROLE_LABELS[r]}</option>
          {/each}
        </select>
      </div>
      <div class="row role">
        <label class="small muted" for="g{l.key}">Interchangeable</label>
        <select id="g{l.key}" class="small" value={l.group_id ?? ''} onchange={(e) => setGroup(l, e.currentTarget.value)}>
          <option value="">Aucun</option>
          {#each groupsFor(l) as g (g.id)}
            <option value={g.id}>{g.name}{g.archived ? ' (archivé)' : ''}</option>
          {/each}
          <option value="__new">+ Nouveau groupe</option>
        </select>
      </div>
    </div>
  </div>
{/snippet}

<NameSheet
  open={newGroupFor !== null}
  title="Nouveau groupe"
  label="Nom du groupe (partagé)"
  submitLabel="Créer"
  onsubmit={createGroup}
  onclose={() => (newGroupFor = null)}
/>

<BottomSheet open={!!changing} title="Aliment par défaut" onclose={() => (changeFoodFor = null)}>
  {#if changing}
    {#if changingGroup}
      <p class="small muted">Groupe « {changingGroup.name} »</p>
      <ul class="list card">
        {#each changingGroup.food_ids.filter((fid) => fid !== changing.food.id) as fid (fid)}
          {const f = $derived(groupFoods.get(fid))}
          {#if f && !f.archived && f.kcal_100g !== null}
            <li><button type="button" class="ghost item" onclick={() => setDefaultFood(changing, f)}>{f.name}</button></li>
          {/if}
        {/each}
      </ul>
    {/if}
    <FoodPicker id="default-food-q" label="Autre aliment" onpick={(f) => setDefaultFood(changing, f)} exclude={[changing.food.id]} />
  {/if}
</BottomSheet>

<style>
  .role-head {
    margin: 0.75rem 0 0.25rem;
    font-size: 0.85rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .change {
    min-height: 0;
    padding: 0 0.4rem;
    color: var(--accent);
  }
  .ro-lines {
    margin: 0 0 0.5rem;
    padding-left: 1.1rem;
  }
  .accent-text {
    color: var(--accent);
  }
  .convert p {
    margin: 0 0 0.4rem;
  }
  .convert {
    flex-direction: column;
    align-items: stretch;
  }
  .cands {
    list-style: none;
    margin: 0 0 0.5rem;
    padding: 0;
  }
  .line {
    border-bottom: 1px solid var(--border);
    padding: 0.5rem 0;
    margin-bottom: 0.5rem;
  }
  .qty {
    flex: 1;
  }
  .unit {
    width: 7.5rem;
  }
  .role {
    margin-top: 0.3rem;
    align-items: center;
  }
  .role select {
    width: auto;
    min-height: 36px;
  }
  .link {
    border: 0;
    cursor: pointer;
    min-height: 0;
  }
  .warn-text {
    color: var(--warn);
    margin: 0.2rem 0;
  }
</style>

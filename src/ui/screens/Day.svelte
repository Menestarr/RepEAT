<script lang="ts">
  import { repos } from '../../data';
  import { adjustableRoles, daySummary, foodKcal, foodPortion, meetsTarget, naturalTarget, resolveEntry, type DayItem, type Portion } from '../../domain/entry';
  import { foodOutdated, isFoodEntry, plainFoodEntry, plainFoodLine, recipeVersionIds, validateFoodLine } from '../../domain/foodEntries';
  import { formatAmount } from '../../domain/amountFormat';
  import { cookingContext, groupChoices } from '../../domain/cooking';
  import {
    addEntries,
    entryFromTemplate,
    entryIdentity,
    entryKey,
    moveToVersion,
    newEntry,
    plainEntry,
    replaceEntry,
    swapOf,
    templateEntryOf,
    withBlocks,
    withCooking,
    withoutQuantities,
    withQuantity,
    withSwap,
  } from '../../domain/dayEntries';
  import { ROLE_EMOJI } from '../roleStyle';
  import { addDays, dayHeadingFr, isIsoDate, todayLocal } from '../../domain/dates';
  import { fillRemaining, wholeRecipeBlocks, type KcalInput } from '../../domain/dayInput';
  import { fmtInt, numberText, parseNumber } from '../../domain/format';
  import { unitOptionLabel } from '../../domain/units';
  import { filterByQuery } from '../../ciqual/search';
  import {
    CATEGORIES,
    snapshotOf,
    type CookingMode,
    type CookingOverride,
    type Day,
    type DayEntry,
    type Food,
    type FoodEntry,
    type FoodGroup,
    type MacroTarget,
    type Meal,
    type Phase,
    type Recipe,
    type RecipeEntry,
    type RecipeVersion,
    type Template,
    type Unit,
    type WeekPlan,
  } from '../../domain/types';
  import { defaultUnit } from '../../domain/units';
  import { carbTarget as carbTargetOf } from '../../domain/macroTarget';
  import { cycleDayAt } from '../../domain/cycle';
  import { PHASE_ADVICE } from '../../domain/cycleAdvice';
  import { MAX_PHASE_PICKS, phasePicks } from '../../domain/cycleMatch';
  import { suggest, type Suggestion } from '../../domain/suggest';
  import { defaultMeal, groupByMeal, mealLabel, sameSlot } from '../../domain/meals';
  import { roleOf } from '../../domain/macroTarget';
  import { canValidate } from '../../domain/progress';
  import { activePhase } from '../../domain/versions';
  import { currentPath, go, href, replace, route } from '../router.svelte';
  import { templateContents, templateKcal } from '../../domain/templates';
  import { withoutParam, withParam, withReturn } from '../paths';
  import { announceValidation, progressState } from '../progress.svelte';
  import { data } from '../store.svelte';
  import { CATEGORY_EMOJI, CATEGORY_TINT, FOOD_EMOJI, FOOD_TINT, recipeEmoji } from '../categoryStyle';
  import BottomSheet from '../components/BottomSheet.svelte';
  import CycleCard from '../components/CycleCard.svelte';
  import DayHero from '../components/DayHero.svelte';
  import FoodAmountForm from '../components/FoodAmountForm.svelte';
  import Icon from '../components/Icon.svelte';
  import KcalField from '../components/KcalField.svelte';
  import PortionTable from '../components/PortionTable.svelte';
  import MacroFields from '../components/MacroFields.svelte';
  import Macros from '../components/Macros.svelte';
  import { attempt, notify } from '../toast.svelte';
  import { confirmAction } from '../confirm.svelte';
  import MealPicker from '../components/MealPicker.svelte';
  import FoodPicker from '../components/FoodPicker.svelte';
  import { isUntouched } from '../../domain/merge';
  import { weekdayIndex, WEEKDAYS } from '../../domain/weekPlan';
  import WeekStrip from '../components/WeekStrip.svelte';
  import { swipe } from '../swipe';

  const date = $derived.by(() => {
    const q = route.query.get('date');
    return q && isIsoDate(q) ? q : todayLocal();
  });

  let loaded = $state(false);
  let phases = $state<Phase[]>([]);
  let day = $state<Day | undefined>(undefined);
  let yesterday = $state<Day | undefined>(undefined);
  /** Recettes, supprimées comprises (nom des entrées existantes) ; `liveRecipes` pour les choix. */
  let recipes = $state<Recipe[]>([]);
  let currents = $state(new Map<string, RecipeVersion>());
  let dayVersions = $state(new Map<string, RecipeVersion>());
  let templates = $state<Template[]>([]);
  /** Semaine type (v1.27). */
  let weekPlan = $state<WeekPlan | undefined>(undefined);
  /** Suivi du cycle (v1.9) : durée moyenne et débuts de règles ; null si désactivé. */
  let cycle = $state<{ length: number; starts: string[] } | null>(null);
  let query = $state('');
  let templateName = $state('');
  let showTemplateForm = $state(false);
  let busy = $state(false);
  /** Feuille « Ajouter au menu » et son onglet : recettes ou aliments (SPEC v1.15 §3). */
  let addOpen = $state(false);
  let addTab = $state<'recettes' | 'aliments'>('recettes');
  /** Aliment choisi dans la feuille d'ajout, en attente de sa quantité. */
  let adding = $state<Food | null>(null);
  /** Aliments seuls des journées récentes, du plus récent au plus ancien (ids). */
  let recentFoodIds = $state<string[]>([]);
  /** Aliments récents proposés dans l'onglet Aliments. */
  const RECENT_FOODS = 6;
  /** Journées parcourues pour les aliments récents. */
  const RECENT_FOOD_DAYS = 30;
  /** Feuille « Modèles » (liste complète). */
  let templatesOpen = $state(false);
  /** Modèles proposés en tête de la feuille d'ajout ; les autres via « Tous les modèles… ». */
  const RECENT_TEMPLATES = 3;
  /** Feuille « Plus » (⋯) : modèle, courses, recommencer (SPEC v1.13 §3). */
  let moreOpen = $state(false);
  /** Feuille de détail : clé (version ou aliment, moment, variante) de l'entrée ouverte (entryKey). */
  let detailId = $state<string | null>(null);
  /**
   * Cuisine (v1.14) : modes (archivés compris, pour les instantanés), réglages personnels, groupes, aliments
   * (non supprimés, archivés compris : aussi valeurs actuelles des aliments seuls, v1.15).
   */
  let modes = $state<CookingMode[]>([]);
  let overrides = $state<CookingOverride[]>([]);
  let foodGroups = $state<FoodGroup[]>([]);
  let foodsById = $state(new Map<string, Food>());
  /** Sélecteur ouvert depuis une puce : aliment d'une ligne interchangeable, ou cuisson (v1.14 §5). */
  let chooser = $state<{ key: string; kind: 'slot'; slot_id: string } | { key: string; kind: 'cooking' } | null>(null);
  /** Le sélecteur reste rempli pendant sa fermeture (animation) : seule l'ouverture bascule. */
  let chooserOpen = $state(false);
  /** Recherche « Ajouter au groupe » ouverte dans le sélecteur. */
  let addingToGroup = $state(false);

  // Retour depuis « Voir la recette » ou « Voir l'aliment » : `detail` rouvre la feuille, puis est retiré de l'URL
  // (fermer la feuille ne doit pas la rouvrir au prochain Précédent).
  $effect(() => {
    const d = route.query.get('detail');
    if (!d) return;
    detailId = d;
    const here = currentPath();
    if (here.startsWith('/jour')) replace(withoutParam(here, 'detail'));
  });

  // Retour de la création d'un aliment (`ajout`, FoodEdit) : sa quantité est demandée tout de suite.
  $effect(() => {
    const id = route.query.get('ajout');
    if (!id) return;
    const here = currentPath();
    if (here.startsWith('/jour')) replace(withoutParam(here, 'ajout'));
    void repos()
      .foods.get(id)
      .then((f) => {
        if (f && !f.deleted_at) adding = f;
      });
  });

  /** « Voir la recette » ou « Voir l'aliment » : l'entrée courante mémorise la feuille ouverte (Précédent et ‹ Retour y ramènent). */
  function openWithReturn(path: string, key: string) {
    const here = withParam(withoutParam(currentPath(), 'detail'), 'detail', key);
    replace(here);
    go(withReturn(path, here));
  }

  /** Navigation depuis une feuille d'ajout, retour au Jour (création ou correction d'un aliment). */
  function leaveForFood(path: string) {
    addOpen = false;
    adding = null;
    go(withReturn(path, withoutParam(currentPath(), 'detail')));
  }

  $effect(() => {
    void data.rev;
    void load(date);
  });

  async function load(d: string) {
    const r = repos();
    const [ph, dd, yd, rs, cur, tpl, cs, periods, md, ov, gr, fs, all, wp] = await Promise.all([
      r.phases.list(),
      r.days.getByDate(d),
      r.days.getByDate(addDays(d, -1)),
      r.recipes.list({ includeDeleted: true }),
      r.recipes.currents(),
      r.templates.list(),
      r.cycle.settings(),
      r.cycle.periods(),
      r.cooking.allModes(),
      r.cooking.overrides(),
      r.cooking.groups({ includeArchived: true }),
      r.foods.list({ includeArchived: true }),
      r.days.list(),
      r.weekPlan.get(),
    ]);
    const versions = dd ? await r.recipes.getVersions(recipeVersionIds(dd.entries)) : new Map();
    if (d !== date) return; // la date a changé pendant le chargement
    phases = ph;
    day = dd;
    yesterday = yd;
    recipes = rs;
    currents = cur;
    dayVersions = versions;
    templates = tpl;
    weekPlan = wp;
    modes = md;
    overrides = ov;
    foodGroups = gr;
    foodsById = new Map(fs.map((f) => [f.id, f]));
    recentFoodIds = recentFoods(all);
    cycle = cs?.cycle_length !== undefined ? { length: cs.cycle_length, starts: periods.map((p) => p.start_date) } : null;
    loaded = true;
    // Cible recalculée tant que la journée est en brouillon.
    const p = activePhase(ph, d);
    if (dd && dd.status === 'draft' && p && dd.kcal_target_snapshot !== p.kcal_target) {
      await attempt(() => r.days.update(dd.id, { kcal_target_snapshot: p.kcal_target }));
    }
  }

  /** Aliments seuls des journées récentes (liste triée par date décroissante), sans doublon. */
  function recentFoods(days: Day[]): string[] {
    const out: string[] = [];
    for (const d of days.slice(0, RECENT_FOOD_DAYS)) {
      for (const e of d.entries) if (isFoodEntry(e) && !out.includes(e.food.food_id)) out.push(e.food.food_id);
    }
    return out;
  }

  const phase = $derived(activePhase(phases, date));
  const readOnly = $derived(day?.status === 'validated');
  const recipeById = $derived(new Map(recipes.map((r) => [r.id, r])));
  const liveRecipes = $derived(recipes.filter((r) => !r.deleted_at));
  /** Réglage personnel de cuisson (v1.14 §2.2), appliqué aux entrées créées ici. */
  const ctx = $derived(cookingContext(overrides, modes));
  const groupById = $derived(new Map(foodGroups.map((g) => [g.id, g])));
  const liveModes = $derived(modes.filter((m) => !m.archived).sort((a, b) => a.name.localeCompare(b.name, 'fr')));

  const recipeOf = (versionId: string) => dayVersions.get(versionId)?.recipe_id;

  type ItemBase = { key: string; index: number; item: DayItem; portion: Portion; kcal: number; name: string; emoji: string; tint: string; outdated: boolean };
  type RecipeMenuItem = ItemBase & { kind: 'recipe'; entry: RecipeEntry; version: RecipeVersion; recipe?: Recipe; adjustable: boolean };
  /** Aliment seul (SPEC v1.15) ; `food` : l'aliment actuel, absent s'il a été supprimé. */
  type FoodMenuItem = ItemBase & { kind: 'food'; entry: FoodEntry; food?: Food };
  type MenuItem = RecipeMenuItem | FoodMenuItem;
  type Item = RecipeMenuItem;

  const items = $derived(
    (day?.entries ?? []).flatMap((e, index): MenuItem[] => {
      if (isFoodEntry(e)) {
        const f = foodsById.get(e.food.food_id);
        const food = f && !f.deleted_at ? f : undefined;
        return [
          {
            kind: 'food',
            key: entryKey(e),
            index,
            entry: e,
            item: { food: e.food },
            portion: foodPortion(e.food),
            kcal: foodKcal(e.food),
            name: e.food.food_snapshot.name,
            emoji: FOOD_EMOJI,
            tint: FOOD_TINT,
            food,
            outdated: !!food && foodOutdated(e.food, food),
          },
        ];
      }
      const v = dayVersions.get(e.recipe_version_id);
      if (!v) return [];
      const recipe = recipeById.get(v.recipe_id);
      return [
        {
          kind: 'recipe',
          key: entryKey(e),
          index,
          entry: e,
          item: { version: v, entry: e },
          portion: resolveEntry(v, e),
          kcal: e.blocks * 100,
          name: recipe?.name ?? 'Recette supprimée',
          emoji: recipe ? recipeEmoji(recipe) : '🍴',
          tint: recipe ? CATEGORY_TINT[recipe.category] : CATEGORY_TINT.autre,
          version: v,
          recipe,
          adjustable: adjustableRoles(v, e).length >= 2,
          outdated: outdated(v),
        },
      ];
    }),
  );

  /** Puces d'une entrée (v1.14 §5) : une par ligne interchangeable, et la cuisson si la recette ou l'entrée en a une. */
  function chipsOf(i: Item) {
    const slots = i.version.lines.flatMap((l) => {
      if (!l.slot_id) return [];
      const s = swapOf(i.entry, l.slot_id);
      return [{ slot_id: l.slot_id, emoji: ROLE_EMOJI[roleOf(l)], name: s ? s.food_snapshot.name : l.food_snapshot.name, swapped: !!s }];
    });
    const hasCooking = !!i.version.cooking || i.entry.cooking !== undefined;
    return { slots, cooking: hasCooking ? { name: i.portion.cooking?.name ?? 'Sans cuisson', changed: i.entry.cooking !== undefined } : null };
  }

  /** « Au menu » groupé par moment (SPEC v1.11 §1) ; sans aucun moment renseigné, une seule liste sans en-tête. */
  const menuGroups = $derived(groupByMeal(items, (i) => i.entry.meal));
  const showMealHeads = $derived(items.some((i) => i.entry.meal !== undefined));

  const detail = $derived(detailId ? items.find((i) => i.key === detailId) : undefined);

  const summary = $derived(
    daySummary(
      items.map((i) => i.item),
      day?.kcal_target_snapshot ?? phase?.kcal_target ?? 0,
    ),
  );

  const blocksByRecipe = $derived.by(() => {
    const m: Record<string, number> = {};
    for (const i of items) if (i.kind === 'recipe') m[i.version.recipe_id] = (m[i.version.recipe_id] ?? 0) + i.entry.blocks;
    return m;
  });

  /** kcal déjà au menu par aliment seul (repère de l'onglet Aliments). */
  const kcalByFood = $derived.by(() => {
    const m: Record<string, number> = {};
    for (const i of items) if (i.kind === 'food') m[i.entry.food.food_id] = (m[i.entry.food.food_id] ?? 0) + i.kcal;
    return m;
  });

  const recentFoodList = $derived(
    recentFoodIds
      .flatMap((id) => {
        const f = foodsById.get(id);
        return f && !f.archived && !f.deleted_at ? [f] : [];
      })
      .slice(0, RECENT_FOODS),
  );

  /** « Pour compléter » (SPEC v1.5 §2) : masqué pendant une recherche et en lecture seule. */
  const carbTarget = $derived(carbTargetOf(summary.target_kcal, phase?.prot_target_g, phase?.fat_target_g));

  const suggestions = $derived.by(() => {
    if (readOnly || query.trim()) return [];
    const protTarget = phase?.prot_target_g;
    const fatTarget = phase?.fat_target_g;
    return suggest({
      recipes: liveRecipes.map((recipe) => {
        const version = currents.get(recipe.id);
        // Portion entière avec la cuisson que recevrait l'entrée (réglage personnel, v1.14 §8).
        return version ? { recipe, version, entry: newEntry(version, 1, ctx) } : { recipe };
      }),
      remainingKcal: summary.remaining_kcal,
      remainingProt: protTarget === undefined ? null : protTarget - summary.macros.prot,
      remainingFat: fatTarget === undefined ? null : fatTarget - summary.macros.fat,
      inMenu: new Set(Object.keys(blocksByRecipe)),
    });
  });

  /** Phase du cycle à la date affichée (v1.9), null sans suivi ou données trop anciennes. */
  const cyclePhase = $derived.by(() => {
    if (!cycle) return null;
    const p = cycleDayAt(cycle.starts, cycle.length, date)?.phase;
    return p ? { phase: p, advice: PHASE_ADVICE[p] } : null;
  });

  /** Recettes adaptées à la phase (SPEC v1.12 §2) : toutes, pour le repère des listes ; les premières en tête. */
  const phaseMatches = $derived(
    cyclePhase
      ? phasePicks({ phase: cyclePhase.phase, recipes: liveRecipes.map((recipe) => ({ recipe, version: currents.get(recipe.id) })) })
      : [],
  );
  const phaseIds = $derived(new Set(phaseMatches.map((p) => p.recipe_id)));

  const groups = $derived.by(() => {
    const visible = filterByQuery(
      liveRecipes.filter((r) => currents.has(r.id)),
      (r) => r.name,
      query,
    );
    return CATEGORIES.map((c) => ({ ...c, recipes: visible.filter((r) => r.category === c.id) })).filter(
      (g) => g.recipes.length > 0,
    );
  });

  /** Recette modifiée depuis l'ajout de l'entrée ; une recette supprimée ne change plus. */
  function outdated(v: RecipeVersion): boolean {
    if (recipeById.get(v.recipe_id)?.deleted_at) return false;
    const cur = currents.get(v.recipe_id);
    return !!cur && cur.id !== v.id;
  }

  /**
   * Entrées construites à partir de `day` ($state) : une copie superficielle garde des
   * objets imbriqués proxifiés (ex. `macros`), qu'IndexedDB refuse de cloner
   * (DataCloneError). Toute écriture passe donc par un instantané.
   */
  async function saveEntries(input: DayEntry[]): Promise<boolean> {
    if (busy) return false;
    const entries = $state.snapshot(input);
    busy = true;
    try {
      const r = repos();
      const target = phase?.kcal_target;
      const current = day;
      let saved: Day | undefined;
      if (!current) {
        if (target === undefined) return false;
        saved = await attempt(() => r.days.create(date, target, entries));
      } else {
        saved = await attempt(() => r.days.update(current.id, { entries }));
      }
      // Appliqué tout de suite : un second tap ne repart pas d'entrées périmées.
      if (saved) day = saved;
      return !!saved;
    } finally {
      busy = false;
    }
  }

  /**
   * Remplace l'entrée d'indice `at` (null : la retire). Une entrée qui prend l'identité d'une autre (moment,
   * remplacements, cuisson) fusionne avec elle (v1.11 §1, v1.14 §5) ; la feuille de détail suit l'entrée.
   */
  function updateAt(at: number, next: (e: DayEntry) => DayEntry | null) {
    const current = day?.entries ?? [];
    const self = current[at];
    if (!self) return;
    const e = next(plainEntry(self));
    if (e === null || (!isFoodEntry(e) && e.blocks <= 0)) {
      void saveEntries(current.filter((_, i) => i !== at).map(plainEntry));
      return;
    }
    const wasOpen = detailId === entryKey(self);
    const r = replaceEntry(current, at, e, recipeOf);
    if (wasOpen) detailId = entryKey(r.entries[r.index]!);
    void saveEntries(r.entries);
  }

  /** Mise à jour d'une entrée de recette (une entrée d'aliment seul est laissée telle quelle). */
  function updateRecipe(i: Item, next: (e: RecipeEntry) => DayEntry | null) {
    updateAt(i.index, (e) => (isFoodEntry(e) ? e : next(e)));
  }

  /** Boutons − / + du détail : pas d'un demi-bloc (50 kcal). */
  function changeBlocks(i: Item, delta: number) {
    // « − » jusqu'à 0 retire l'entrée : même confirmation que « Retirer du menu ».
    if (i.entry.blocks + delta <= 0) return void removeEntry(i);
    setBlocks(i, Math.round((i.entry.blocks + delta) * 2) / 2);
  }

  /** Nouvelles kcal d'une entrée : les quantités saisies restent, les lignes libres suivent (v1.22 §4). */
  function setBlocks(i: Item, blocks: number) {
    const r = withBlocks(i.version, i.entry, blocks);
    if (!r.ok) return void notify(r.error);
    updateRecipe(i, () => r.entry);
  }

  /** Saisie directe des kcal (KcalField) ; l'arrondi au demi-bloc est signalé. */
  function commitKcal(i: Item, input: Exclude<KcalInput, { kind: 'invalid' }>) {
    if (input.kind === 'remove') return void removeEntry(i);
    if (input.adjusted) notify(`Arrondi à ${fmtInt(input.blocks * 100)} kcal.`);
    setBlocks(i, input.blocks);
  }

  async function removeEntry(i: MenuItem) {
    const ok = await confirmAction({
      title: 'Retirer du menu ?',
      message:
        i.kind === 'food'
          ? `« ${i.name} » sera retiré de cette journée.`
          : `« ${i.recipe?.name ?? 'cette recette'} » sera retirée de cette journée, avec ses kcal et ses macros réglées.`,
      confirmLabel: 'Retirer',
    });
    if (!ok) return;
    detailId = null;
    updateAt(i.index, () => null);
  }

  /**
   * Change le moment d'une entrée. Même recette, mêmes remplacements et même cuisson déjà présents au nouveau
   * moment : les deux entrées fusionnent (blocs additionnés, règle de fusion des macros). Même aliment seul : quantités
   * additionnées (v1.15).
   */
  function setMeal(i: MenuItem, meal: Meal | undefined) {
    if (sameSlot(i.entry, { meal })) return;
    updateAt(i.index, (e) => {
      if (meal) e.meal = meal;
      else delete e.meal;
      return e;
    });
  }

  /** Aliment d'une ligne interchangeable (l'aliment par défaut retire le remplacement). */
  function setSwap(i: Item, slotId: string, food: Food) {
    updateRecipe(i, (e) => withSwap(i.version, e, slotId, food));
  }

  /** Cuisson de l'entrée : un mode, ou null (aucune). */
  function setCooking(i: Item, mode: CookingMode | null) {
    updateRecipe(i, (e) => withCooking(i.version, e, mode));
  }

  /** Moment proposé pour une recette ajoutée à la journée (SPEC v1.11 §1). */
  function mealFor(recipeId: string): Meal | undefined {
    const r = recipeById.get(recipeId);
    return r ? defaultMeal(r.category, (day?.entries ?? []).map((e) => e.meal)) : undefined;
  }

  /** Entrée de même identité déjà au menu. */
  function sameAs(e: RecipeEntry, recipeId: string): Item | undefined {
    const id = entryIdentity(recipeId, e);
    return items.find((i): i is Item => i.kind === 'recipe' && i.version.recipe_id === recipeId && entryIdentity(recipeId, i.entry) === id);
  }

  /** Versions courantes connues de recipeOf avant d'ajouter des entrées. */
  function knowCurrents() {
    dayVersions = new Map([...dayVersions, ...[...currents.values()].map((v) => [v.id, v] as [string, RecipeVersion])]);
  }

  /**
   * Feuille d'ajout : une recette absente du moment proposé y est ajoutée entière (SPEC v1.2 §5) avec ses aliments
   * par défaut et sa cuisson après réglage personnel (v1.14 §5), et la feuille reste ouverte pour en ajouter
   * d'autres ; une entrée identique déjà au menu ouvre son détail.
   */
  function pickRecipe(r: Recipe) {
    const cur = currents.get(r.id);
    if (!cur) return;
    const meal = mealFor(r.id);
    const blocks = wholeRecipeBlocks(cur, newEntry(cur, 1, ctx));
    const e = newEntry(cur, blocks, ctx, { meal });
    const inMenu = sameAs(e, r.id);
    if (inMenu) {
      addOpen = false;
      detailId = inMenu.key;
      return;
    }
    knowCurrents();
    void saveEntries(addEntries(day?.entries ?? [], [e], recipeOf));
    notify(`${r.name} ajouté${meal ? ` (${mealLabel(meal).toLowerCase()})` : ''} : ${fmtInt(blocks * 100)} kcal.`);
  }

  /** Onglet Aliments : l'aliment choisi attend sa quantité (feuille dédiée). */
  function pickFood(f: Food) {
    addOpen = false;
    adding = f;
  }

  type FoodAmount = { quantity: number; unit: Unit; meal: Meal | undefined };

  /**
   * Ajoute un aliment seul (SPEC v1.15 §3). Déjà au menu au même moment : quantités additionnées (même unité, sinon
   * en grammes), comme une recette ajoutée deux fois au même moment.
   */
  async function addFood(f: Food, v: FoodAmount) {
    const e: FoodEntry = { food: { food_id: f.id, food_snapshot: snapshotOf(f), quantity: v.quantity, unit: v.unit } };
    if (v.meal) e.meal = v.meal;
    if (await saveEntries(addEntries(day?.entries ?? [], [e], recipeOf))) {
      adding = null;
      notify(`${f.name} ajouté${v.meal ? ` (${mealLabel(v.meal).toLowerCase()})` : ''} : ${fmtInt(foodKcal(e.food))} kcal.`);
    }
  }

  /** Détail d'un aliment seul : quantité, unité et moment (fusion si l'aliment existe déjà au nouveau moment). */
  async function saveFood(i: FoodMenuItem, v: FoodAmount) {
    const current = day?.entries ?? [];
    const self = current[i.index];
    if (!self || !isFoodEntry(self)) return;
    const next: FoodEntry = { food: { ...plainFoodLine(self.food), quantity: v.quantity, unit: v.unit } };
    if (v.meal) next.meal = v.meal;
    const r = replaceEntry(current, i.index, next, recipeOf);
    const merged = r.entries.length < current.length;
    if (!(await saveEntries(r.entries))) return;
    detailId = null;
    const result = r.entries[r.index];
    if (result && isFoodEntry(result)) {
      notify(`${result.food.food_snapshot.name} : ${fmtInt(foodKcal(result.food))} kcal${merged ? ', regroupé avec l’entrée existante' : ''}.`);
    }
  }

  /** Aliment modifié depuis l'ajout : l'utilisateur choisit de prendre ses valeurs actuelles (quantité gardée). */
  function refreshFood(i: FoodMenuItem) {
    const cur = i.food;
    if (!cur) return;
    updateAt(i.index, (e) => (isFoodEntry(e) ? { ...e, food: { ...e.food, food_snapshot: snapshotOf(cur) } } : e));
  }

  /**
   * Aliment seul d'un modèle ou de la veille, avec les valeurs actuelles de l'aliment (SPEC v1.15 §4). Aliment
   * supprimé, ou devenu inutilisable (kcal manquantes, unité sans poids) : ignoré.
   */
  function currentFoodEntry(e: FoodEntry): FoodEntry | null {
    const f = foodsById.get(e.food.food_id);
    if (!f || f.deleted_at) return null;
    const out: FoodEntry = { food: { ...plainFoodLine(e.food), food_snapshot: snapshotOf(f) } };
    if (e.meal) out.meal = e.meal;
    return validateFoodLine(out.food).length === 0 ? out : null;
  }

  /**
   * « + » d'une suggestion : ajoutée à la journée, ou fusionnée avec l'entrée identique déjà au menu. Entrée en
   * mode macros : la cible gagne les P et L de la portion ajoutée (la cible réglée est gardée).
   */
  async function addSuggestion(s: Suggestion) {
    const cur = currents.get(s.recipe_id);
    if (!cur) return;
    const e = newEntry(cur, s.blocks, ctx, { meal: mealFor(s.recipe_id) });
    if (sameAs(e, s.recipe_id)?.entry.macros) e.macros = naturalTarget(cur, e);
    knowCurrents();
    if (await saveEntries(addEntries(day?.entries ?? [], [e], recipeOf))) notify(`${s.name} ajouté : ${fmtInt(s.blocks * 100)} kcal.`);
  }

  /** Mode macros d'une entrée : cible P/L, ou undefined pour revenir aux proportions. Quantités saisies abandonnées. */
  function setMacros(i: Item, target: MacroTarget | undefined) {
    updateRecipe(i, (e) => {
      const next = withoutQuantities(e);
      delete next.macros;
      if (target) next.macros = { ...target };
      return next;
    });
  }

  // ---------- Quantités saisies (v1.16) ----------

  /** Saisie en cours : entrée, indice de la ligne principale, texte du champ. */
  let qtyEdit = $state<{ key: string; index: number; text: string } | null>(null);
  const qtyItem = $derived(qtyEdit ? items.find((i): i is Item => i.kind === 'recipe' && i.key === qtyEdit!.key) : undefined);
  const qtyLine = $derived(qtyEdit && qtyItem ? qtyItem.portion.lines[qtyEdit.index] : undefined);

  function openQuantity(i: Item, index: number) {
    const l = i.portion.lines[index];
    if (l) qtyEdit = { key: i.key, index, text: numberText(l.rounded.value) };
  }

  /**
   * Quantité d'une ligne : les autres lignes ne bougent pas, les kcal suivent (arrondies à 50 kcal). La ligne reste
   * figée quand les kcal changent ensuite (v1.22).
   */
  function commitQuantity(ev: SubmitEvent) {
    ev.preventDefault();
    if (!qtyEdit || !qtyItem || !qtyLine) return;
    const n = parseNumber(qtyEdit.text);
    if (n === null || n < 0) return void notify('Quantité invalide.');
    const r = withQuantity(qtyItem.version, qtyItem.entry, qtyEdit.index, { unit: qtyLine.rounded.unit, value: n });
    if (!r.ok) return void notify(r.error);
    // qtyItem dérive de qtyEdit : l'indice est lu avant de fermer la feuille.
    const at = qtyItem.index;
    qtyEdit = null;
    updateAt(at, () => r.entry);
  }

  /** « Recalculer » : retour au calcul automatique, kcal et cible de macros gardées. */
  function resetQuantities(i: Item) {
    updateRecipe(i, (e) => withoutQuantities(e));
  }

  /** « = reste » : la recette absorbe le reste du jour, au demi-bloc inférieur. */
  function fillWithRemaining(i: Item) {
    const b = fillRemaining(i.entry.blocks, summary.remaining_kcal);
    if (b !== null) setBlocks(i, b);
  }

  /**
   * Pas de bascule silencieuse : l'utilisateur choisit de passer à la version courante. Remplacements gardés si leur
   * ligne existe encore ; entrée sans cuisson propre : réglage personnel appliqué (v1.14 §2.2).
   */
  function updateVersion(i: Item) {
    const cur = currents.get(i.version.recipe_id);
    if (!cur) return;
    dayVersions = new Map([...dayVersions, [cur.id, cur]]);
    updateRecipe(i, (e) => moveToVersion(e, cur, ctx));
  }

  async function startFromYesterday() {
    if (!yesterday) return;
    const versions = await repos().recipes.getVersions(recipeVersionIds(yesterday.entries));
    knowCurrents();
    // Entrées copiées telles quelles (remplacements, cuisson), dans la version courante de leur recette ; aliments
    // seuls avec leurs valeurs actuelles.
    const list = yesterday.entries.flatMap((e): DayEntry[] => {
      if (isFoodEntry(e)) {
        const f = currentFoodEntry(e);
        return f ? [f] : [];
      }
      const v = versions.get(e.recipe_version_id);
      const cur = v && currents.get(v.recipe_id);
      const rec = v && recipeById.get(v.recipe_id);
      return cur && rec && !rec.deleted_at ? [moveToVersion(e, cur)] : [];
    });
    await saveEntries(addEntries([], list, recipeOf));
  }

  /**
   * Applique un modèle (SPEC v1.4 §4) : journée vide, on part du modèle ; journée commencée,
   * ses recettes et aliments s'ajoutent. Recette (ou aliment) déjà au menu : kcal (ou quantités) additionnées dans
   * l'entrée existante (sa version est conservée), comme avec « + ».
   */
  async function applyTemplate(t: Template) {
    addOpen = false;
    templatesOpen = false;
    knowCurrents();
    const wasEmpty = !day || day.entries.length === 0;
    const swapFoods = await repos().foods.getMany([...new Set(t.entries.flatMap((e) => (isFoodEntry(e) ? [] : (e.swaps ?? []).map((s) => s.food_id))))]);
    const added: DayEntry[] = [];
    const skippedIds: string[] = [];
    let ignored = 0;
    for (const te of t.entries) {
      if (isFoodEntry(te)) {
        const f = currentFoodEntry(te);
        if (f) added.push(f);
        else skippedIds.push(`aliment:${te.food.food_id}`);
        continue;
      }
      const cur = currents.get(te.recipe_id);
      const rec = recipeById.get(te.recipe_id);
      if (!cur || !rec || rec.deleted_at) {
        skippedIds.push(te.recipe_id);
        continue;
      }
      // Instantanés relus, réglage personnel appliqué sans cuisson enregistrée (v1.14 §5).
      const a = entryFromTemplate(te, cur, swapFoods, ctx);
      ignored += a.ignored;
      added.push(a.entry);
    }
    if (!(await saveEntries(addEntries(day?.entries ?? [], addEntries([], added, recipeOf), recipeOf)))) return;
    void attempt(() => repos().templates.markUsed(t.id));
    const skipped = new Set(skippedIds).size;
    const s = skipped > 1 ? 's' : '';
    const r = ignored > 1 ? 's' : '';
    notify(
      `Modèle « ${t.name} » ${wasEmpty ? 'appliqué' : 'ajouté à la journée'}.` +
        (skipped > 0 ? ` ${skipped} élément${s} supprimé${s} ignoré${s}.` : '') +
        (ignored > 0 ? ` ${ignored} remplacement${r} n'existe${ignored > 1 ? 'nt' : ''} plus.` : ''),
    );
  }

  async function setStatus(status: Day['status']) {
    if (!day) return;
    const ok = await attempt(() => repos().days.update(day!.id, { status }));
    if (!ok) return;
    if (status === 'validated') await announceValidation(day.date);
    else notify('Journée rouverte.');
  }

  async function resetDay() {
    if (!day) return;
    const ok = await confirmAction({
      title: 'Recommencer la journée ?',
      message: 'Toutes les recettes et tous les aliments au menu de cette journée seront retirés, macros réglées comprises. Action définitive.',
      confirmLabel: 'Recommencer',
    });
    if (!ok) return;
    await attempt(() => repos().days.remove(day!.id), 'Journée réinitialisée.');
  }

  async function saveTemplate(e: SubmitEvent) {
    e.preventDefault();
    const entries = items.map((i) => (i.kind === 'food' ? plainFoodEntry(i.entry) : templateEntryOf(i.entry, i.version.recipe_id)));
    const ok = await attempt(() => repos().templates.create(templateName, $state.snapshot(entries)), 'Modèle enregistré.');
    if (ok) {
      templateName = '';
      showTemplateForm = false;
      moreOpen = false;
    }
  }

  // ---------- Semaine type (SPEC v1.27 §1) ----------

  const weekday = $derived(weekdayIndex(date));
  const plannedEntries = $derived(weekPlan?.days[weekday]?.length ?? 0);

  async function saveAsWeekday() {
    if (!day) return;
    const entries = $state.snapshot(day.entries) as DayEntry[];
    const ok = await attempt(() => repos().weekPlan.setDay(weekday, entries), `Enregistré comme ${WEEKDAYS[weekday]} type.`);
    if (ok) moreOpen = false;
  }

  const isToday = $derived(date === todayLocal());
  const heading = $derived(dayHeadingFr(date, todayLocal()));

  function goDate(d: string) {
    go(d === todayLocal() ? '/jour' : `/jour?date=${d}`);
  }

  const streak = $derived(progressState.progress?.current ?? 0);

  /** Glissement (SPEC v1.13 §4) : vers la gauche, jour suivant ; vers la droite, jour précédent. */
  const onSwipe = swipe((dir) => goDate(addDays(date, -dir)));

  /** kcal de la recette entière, partie fixe comprise, au demi-bloc (valeur ajoutée par la feuille d'ajout). */
  function wholeKcal(v: RecipeVersion): number {
    return wholeRecipeBlocks(v, newEntry(v, 1, ctx)) * 100;
  }

  /** Item ouvert dans le sélecteur de puce. */
  const chosen = $derived(chooser ? items.find((i): i is Item => i.kind === 'recipe' && i.key === chooser!.key) : undefined);

  /** Aliments proposés pour une ligne interchangeable : défaut en tête, puis le groupe (archivés et supprimés masqués). */
  function slotFoods(i: Item, slotId: string): { food: Food; isDefault: boolean }[] {
    const line = i.version.lines.find((l) => l.slot_id === slotId);
    if (!line) return [];
    const ids = groupChoices(line.food_id, line.group_id ? groupById.get(line.group_id) : undefined);
    return ids.flatMap((id, n): { food: Food; isDefault: boolean }[] => {
      const f = foodsById.get(id);
      if (n === 0) return [{ food: f ?? ({ ...line.food_snapshot, id: line.food_id } as Food), isDefault: true }];
      return f && !f.archived && !f.deleted_at && f.kcal_100g !== null ? [{ food: f, isDefault: false }] : [];
    });
  }

  function choose(c: NonNullable<typeof chooser>) {
    addingToGroup = false;
    chooser = c;
    chooserOpen = true;
  }

  /** « Ajouter au groupe » (changement partagé), puis choix de cet aliment pour l'entrée. */
  async function addToGroupAndPick(i: Item, slotId: string, food: Food) {
    const line = i.version.lines.find((l) => l.slot_id === slotId);
    if (!line?.group_id) return;
    if (food.kcal_100g === null) return notify(`« ${food.name} » n'a pas de valeur kcal : complète-la avant de l'utiliser.`);
    const g = await attempt(() => repos().cooking.addToGroup(line.group_id!, food.id));
    if (!g) return;
    foodGroups = foodGroups.map((x) => (x.id === g.id ? g : x));
    foodsById = new Map([...foodsById, [food.id, food]]);
    addingToGroup = false;
    chooserOpen = false;
    setSwap(i, slotId, food);
  }
</script>

<div {@attach onSwipe}>
<header class="datebar">
  <button class="round ghost" aria-label="Jour précédent" onclick={() => goDate(addDays(date, -1))}>‹</button>
  <div class="grow center heading">
    <p class="eyebrow">
      {#if heading.relative}<span>{heading.relative}</span>{/if}
      {#if !isToday}<a class="chip" href={href('/jour')}><span aria-hidden="true">↩</span> Aujourd'hui</a>{/if}
      {#if streak > 0}
        <a class="chip streak" href={href('/progres')} aria-label="Série : {streak} jour{streak > 1 ? 's' : ''} de suite"><span aria-hidden="true">🔥</span> {streak}</a>
      {/if}
    </p>
    <h1>{heading.title}</h1>
  </div>
  <button class="round ghost" aria-label="Jour suivant" onclick={() => goDate(addDays(date, 1))}>›</button>
</header>

<WeekStrip {date} today={todayLocal()} />

{#if !loaded}
  <p class="muted center">Chargement…</p>
{:else if !phase && !day}
  <div class="card empty">
    <div class="emoji" aria-hidden="true">🎯</div>
    <h2>Fixe ton objectif</h2>
    <p class="muted">Une cible de kcal par jour, et c'est parti.</p>
    <a class="btn primary" href={href('/phases')}>Créer une phase</a>
  </div>
{:else}
  <DayHero {summary} phaseName={phase?.name} protTarget={phase?.prot_target_g} fatTarget={phase?.fat_target_g} {carbTarget} />

  {#if cycle}
    <CycleCard {date} starts={cycle.starts} cycleLength={cycle.length} />
  {/if}

  {#if !day}
    <section class="card start">
      <h2>Nouvelle journée</h2>
      <div class="choices">
        <button onclick={() => saveEntries([])}><span class="ico" aria-hidden="true">✨</span> Partir de zéro</button>
        <button disabled={!yesterday || yesterday.entries.length === 0} onclick={startFromYesterday}>
          <span class="ico" aria-hidden="true">🔁</span> Comme hier
        </button>
        <button disabled={templates.length === 0} onclick={() => (templatesOpen = true)}>
          <span class="ico" aria-hidden="true">📋</span> Modèle
        </button>
        {#if plannedEntries > 0 && phase}
          <button class="full" onclick={() => attempt(() => repos().weekPlan.applyTo(date), 'Semaine type appliquée.')}>
            <span class="ico" aria-hidden="true">📅</span> Comme {WEEKDAYS[weekday]} type
          </button>
        {/if}
      </div>
    </section>
  {/if}

  {#if day || phase}
    <div class="menu-head">
      <h2>Au menu</h2>
      {#if readOnly}<span class="badge ok">✓ Validée</span>
      {:else if weekPlan && day && isUntouched(day)}<a class="badge" href={href('/semaine-type')}>📅 Semaine type</a>{/if}
      <button class="round ghost more-btn" aria-label="Plus d'actions" onclick={() => (moreOpen = true)}>⋯</button>
    </div>

    {#if items.length === 0}
      <p class="muted empty-menu"><span aria-hidden="true">🍽️</span> Rien pour l'instant.</p>
    {:else}
      {#each menuGroups as g (g.meal ?? '')}
        {#if showMealHeads}
          <h3 class="meal-head">
            <span><span aria-hidden="true">{g.emoji}</span> {g.label}</span>
            <span class="num">{fmtInt(g.items.reduce((t, i) => t + i.kcal, 0))} kcal</span>
          </h3>
        {/if}
        <ul class="menu">
          {#each g.items as i (i.key)}
            {const m = $derived(i.portion.macros)}
            {const chips = $derived(i.kind === 'recipe' ? chipsOf(i) : null)}
            <li class="entry-card">
              <button class="entry" onclick={() => (detailId = i.key)} aria-label="{i.name}, {fmtInt(i.kcal)} kcal : détails">
                <span class="emoji" aria-hidden="true" style="--tint: {i.tint}">{i.emoji}</span>
                <span class="grow text">
                  <span class="name">{i.name}</span>
                  <span class="meta num">
                    {#if i.kind === 'food'}<span class="qty">{formatAmount(i.portion.lines[0]!.rounded, i.entry.food.food_snapshot)}</span>{/if}
                    <Macros values={m} />
                    {#if i.portion.manual}<span class="tag">quantités saisies</span>
                    {:else if i.kind === 'recipe' && i.entry.macros}<span class="tag">macros réglées</span>{/if}
                    {#if !readOnly && i.outdated}<span class="tag warn">{i.kind === 'food' ? 'aliment modifié' : 'recette modifiée'}</span>{/if}
                  </span>
                </span>
                <span class="kcal num"><strong>{fmtInt(i.kcal)}</strong><span class="small muted">kcal</span></span>
                <Icon name="chevron" size={18} />
              </button>
              {#if i.kind === 'recipe' && chips && (chips.slots.length > 0 || chips.cooking)}
                {@render chipRow(i, chips)}
              {/if}
              {#each i.portion.warnings as w (w)}<p class="small warn-text entry-warn">{w}</p>{/each}
            </li>
          {/each}
        </ul>
      {/each}
    {/if}

    {#if !readOnly}
      <button class="primary add" onclick={() => (addOpen = true)} disabled={!phase && !day}>
        <Icon name="plus" size={22} /> Ajouter au menu
      </button>
    {/if}

    {#if items.length > 0}
      <div class="actions">
        <a class="btn" href={href(`/feuille/${date}`)}>🍳 Feuille</a>
        {#if readOnly}
          <button onclick={() => setStatus('draft')}>🔓 Rouvrir</button>
        {:else}
          <button class="tonal" disabled={!canValidate(date, todayLocal())} onclick={() => setStatus('validated')}>✓ Valider</button>
        {/if}
      </div>
      {#if !readOnly && !canValidate(date, todayLocal())}
        <p class="small muted validate-hint">Tu pourras la valider le jour venu.</p>
      {/if}
    {/if}
  {/if}
{/if}
</div>

<BottomSheet open={moreOpen} title="Plus" onclose={() => ((moreOpen = false), (showTemplateForm = false))}>
  <ul class="picks">
    <li>
      <a class="pick" href={href(`/courses?du=${date}&au=${addDays(date, 6)}`)}><span class="emoji" aria-hidden="true">🛒</span><span class="grow">Liste de courses</span></a>
    </li>
    <li>
      <a class="pick" href={href('/semaine-type')}><span class="emoji" aria-hidden="true">📅</span><span class="grow">Semaine type</span></a>
    </li>
    {#if items.length > 0}
      <li>
        <button class="pick" onclick={saveAsWeekday}><span class="emoji" aria-hidden="true">🔁</span><span class="grow">Enregistrer comme {WEEKDAYS[weekday]} type</span></button>
      </li>
    {/if}
    {#if items.length > 0}
      <li>
        {#if showTemplateForm}
          <form class="row tpl-form" onsubmit={saveTemplate}>
            <label class="sr-only" for="tplname">Nom du modèle</label>
            <input id="tplname" placeholder="Nom du modèle" bind:value={templateName} required autocomplete="off" />
            <button class="primary" type="submit">OK</button>
          </form>
        {:else}
          <button class="pick" onclick={() => (showTemplateForm = true)}><span class="emoji" aria-hidden="true">📋</span><span class="grow">Enregistrer comme modèle</span></button>
        {/if}
      </li>
    {/if}
    {#if day}
      <li>
        <button class="pick danger-text" onclick={() => ((moreOpen = false), resetDay())}><span class="emoji" aria-hidden="true">⚠️</span><span class="grow">Recommencer la journée</span></button>
      </li>
    {/if}
  </ul>
</BottomSheet>

<BottomSheet open={addOpen} title="Ajouter au menu" onclose={() => (addOpen = false)}>
  <div class="tabs" role="tablist" aria-label="Que veux-tu ajouter ?">
    <button type="button" role="tab" aria-selected={addTab === 'recettes'} class={{ on: addTab === 'recettes' }} onclick={() => (addTab = 'recettes')}>
      <span aria-hidden="true">📖</span> Recettes
    </button>
    <button type="button" role="tab" aria-selected={addTab === 'aliments'} class={{ on: addTab === 'aliments' }} onclick={() => (addTab = 'aliments')}>
      <span aria-hidden="true">{FOOD_EMOJI}</span> Aliments
    </button>
  </div>
  {#if addTab === 'aliments'}
    {@render foodTab()}
  {:else}
  <div class="field search">
    <label class="sr-only" for="q">Rechercher une recette</label>
    <input id="q" type="search" placeholder="🔍 Rechercher" bind:value={query} autocomplete="off" autocorrect="off" spellcheck="false" />
  </div>
  {#if suggestions.length > 0}
    <h3 class="cat">🎯 Pour compléter</h3>
    <ul class="picks">
      {#each suggestions as s (s.recipe_id)}
        {const r = $derived(recipeById.get(s.recipe_id))}
        <li>
          <button class="pick" disabled={busy} onclick={() => addSuggestion(s)} aria-label="Ajouter {fmtInt(s.blocks * 100)} kcal de {s.name}, {fmtInt(s.prot)} g de protéines, {fmtInt(s.fat)} g de lipides">
            <span class="emoji" aria-hidden="true" style="--tint: {r ? CATEGORY_TINT[r.category] : CATEGORY_TINT.autre}">{r ? recipeEmoji(r) : '🍴'}</span>
            <span class="grow tpl-text">
              <span class="name">{s.name}</span>
              <span class="small muted num">
                <Macros values={{ prot: s.prot, fat: s.fat }} />
                {#if s.in_menu}<span class="tag">au menu</span>{/if}
                {@render phaseMark(s.recipe_id)}
              </span>
            </span>
            <span class="small muted num">{fmtInt(s.blocks * 100)} kcal</span>
            <span class="plus" aria-hidden="true"><Icon name="plus" size={18} /></span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if cyclePhase && phaseMatches.length > 0 && !query.trim()}
    <h3 class="cat">{cyclePhase.advice.emoji} Pour ta phase · {cyclePhase.advice.label}</h3>
    <ul class="picks">
      {#each phaseMatches.slice(0, MAX_PHASE_PICKS) as p (p.recipe_id)}
        {const r = $derived(recipeById.get(p.recipe_id))}
        {#if r}
          <li>{@render recipePick(r, p.matches.join(' · '))}</li>
        {/if}
      {/each}
    </ul>
  {/if}
  {#if templates.length > 0 && !query.trim()}
    <h3 class="cat">📋 Modèles</h3>
    <ul class="picks">
      {#each templates.slice(0, RECENT_TEMPLATES) as t (t.id)}
        <li>{@render templatePick(t)}</li>
      {/each}
      {#if templates.length > RECENT_TEMPLATES}
        <li>
          <button class="pick more-tpl" onclick={() => ((addOpen = false), (templatesOpen = true))}>
            <span class="grow">Tous les modèles ({templates.length})</span>
            <Icon name="chevron" size={18} />
          </button>
        </li>
      {/if}
    </ul>
  {/if}
  {#if groups.length === 0}
    <p class="muted">
      {liveRecipes.length === 0 ? 'Aucune recette pour l’instant.' : 'Aucune recette ne correspond.'}
      <a href={href('/recette/new')}>Créer une recette</a>
    </p>
  {/if}
  {#each groups as g (g.id)}
    <h3 class="cat">{CATEGORY_EMOJI[g.id]} {g.label}</h3>
    <ul class="picks">
      {#each g.recipes as r (r.id)}
        <li>{@render recipePick(r)}</li>
      {/each}
    </ul>
  {/each}
  {/if}
</BottomSheet>

<!-- Onglet Aliments (SPEC v1.15 §3) : recherche (mes aliments, base commune, génériques, Ciqual), scan, aliments récents. -->
{#snippet foodTab()}
  <FoodPicker id="add-food-q" label="Rechercher un aliment" scan onpick={pickFood} oncreate={(code) => leaveForFood(code ? `/aliment/new?codebarre=${code}` : '/aliment/new')} />
  {#if summary.remaining_kcal > 0}
    <p class="small muted remaining num">Reste {fmtInt(summary.remaining_kcal)} kcal : choisis un aliment, puis « Compléter le reste ».</p>
  {/if}
  {#if recentFoodList.length > 0}
    <h3 class="cat">🕘 Récents</h3>
    <ul class="picks">
      {#each recentFoodList as f (f.id)}
        {const inMenu = $derived(kcalByFood[f.id] ?? 0)}
        <li>
          <button class={['pick', { in: inMenu > 0 }]} disabled={busy} onclick={() => pickFood(f)}>
            <span class="emoji" aria-hidden="true" style="--tint: {FOOD_TINT}">{FOOD_EMOJI}</span>
            <span class="grow name">{f.name}</span>
            {#if inMenu > 0}
              <span class="badge ok num">✓ {fmtInt(inMenu)} kcal</span>
            {:else if f.kcal_100g !== null}
              <span class="small muted num">{fmtInt(f.kcal_100g)} kcal/100 g</span>
            {/if}
            <span class="plus" aria-hidden="true"><Icon name="plus" size={18} /></span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<BottomSheet open={!!adding} title={adding?.name ?? 'Aliment'} onclose={() => (adding = null)}>
  {#if adding}
    {const f = $derived(adding)}
    {#key f.id}
      <FoodAmountForm
        foodId={f.id}
        snapshot={snapshotOf(f)}
        unit={defaultUnit(f)}
        meal={undefined}
        availableKcal={summary.remaining_kcal}
        submitLabel="Ajouter au menu"
        disabled={busy || (!phase && !day)}
        oncomplete={() => leaveForFood(`/aliment/${f.id}`)}
        onsubmit={(v) => addFood(f, v)}
      />
    {/key}
  {/if}
</BottomSheet>

{#snippet phaseMark(recipeId: string)}
  {#if cyclePhase && phaseIds.has(recipeId)}
    <span class="phase-mark" title="Adaptée à la phase : {cyclePhase.advice.label}">{cyclePhase.advice.emoji}<span class="sr-only">, adaptée à la phase {cyclePhase.advice.label}</span></span>
  {/if}
{/snippet}

<!-- Recette de la feuille d'ajout ; `why` : repères de la phase trouvés (section « Pour ta phase »). -->
{#snippet recipePick(r: Recipe, why?: string)}
  {const cur = $derived(currents.get(r.id))}
  {const inMenu = $derived(blocksByRecipe[r.id] ?? 0)}
  <button class={['pick', { in: inMenu > 0 }]} disabled={busy} onclick={() => pickRecipe(r)}>
    {#if why}
      <span class="emoji" aria-hidden="true">{recipeEmoji(r)}</span>
      <span class="grow tpl-text">
        <span class="name">{r.name}</span>
        <span class="small muted why">{why}</span>
      </span>
    {:else}
      <span class="grow name">{r.name}{@render phaseMark(r.id)}</span>
    {/if}
    {#if inMenu > 0}
      <span class="badge ok num">✓ {fmtInt(inMenu * 100)} kcal</span>
    {:else if cur}
      <span class="small muted num">{fmtInt(wholeKcal(cur))} kcal</span>
      <span class="plus" aria-hidden="true"><Icon name="plus" size={18} /></span>
    {/if}
  </button>
{/snippet}

{#snippet templatePick(t: Template)}
  <button class="pick" disabled={busy} onclick={() => applyTemplate(t)}>
    <span class="grow tpl-text">
      <span class="name">{t.name}</span>
      <span class="small muted num">{templateContents(t)}</span>
    </span>
    <span class="small muted num">{fmtInt(templateKcal(t))} kcal</span>
    <span class="plus" aria-hidden="true"><Icon name="plus" size={18} /></span>
  </button>
{/snippet}

<BottomSheet open={templatesOpen} title="Modèles" onclose={() => (templatesOpen = false)}>
  <p class="small muted sheet-intro">
    {day && day.entries.length > 0 ? 'Les recettes et aliments du modèle s’ajoutent à la journée.' : 'La journée part du modèle.'}
    Gérer les modèles : <a href={href('/reglages')}>Réglages</a>.
  </p>
  <ul class="picks">
    {#each templates as t (t.id)}
      <li>{@render templatePick(t)}</li>
    {/each}
  </ul>
</BottomSheet>

<BottomSheet open={!!detail} title={detail?.name ?? 'Recette'} onclose={() => (detailId = null)}>
  {#if detail?.kind === 'food'}
    {@render foodDetail(detail)}
  {:else if detail}
    {const rid = $derived(detail.version.recipe_id)}
    {const name = $derived(detail.recipe?.name ?? 'Recette supprimée')}
    {const fill = $derived(fillRemaining(detail.entry.blocks, summary.remaining_kcal))}
    {#if readOnly}
      <p class="ro num"><strong>{fmtInt(detail.entry.blocks * 100)} kcal</strong></p>
    {:else}
      <div class="stepper">
        <button class="round step" aria-label="Retirer 50 kcal" disabled={busy} onclick={() => changeBlocks(detail, -0.5)}>−</button>
        <KcalField big blocks={detail.entry.blocks} label="kcal de {name}" disabled={busy} oncommit={(r) => commitKcal(detail, r)} />
        <button class="round step" aria-label="Ajouter 50 kcal" disabled={busy} onclick={() => changeBlocks(detail, 0.5)}>+</button>
      </div>
      {#if fill !== null}
        <button class="fill" disabled={busy} onclick={() => fillWithRemaining(detail)}>
          Compléter avec le reste → {fmtInt(fill * 100)} kcal
        </button>
      {/if}
    {/if}

    <h3 class="sub-title">Moment</h3>
    {#if readOnly}
      <p class="ro">{mealLabel(detail.entry.meal)}</p>
    {:else}
      <MealPicker value={detail.entry.meal} disabled={busy} onchange={(m) => setMeal(detail, m)} />
    {/if}

    {const chips = $derived(chipsOf(detail))}
    {#if chips.slots.length > 0 || chips.cooking}
      <h3 class="sub-title">Aliments et cuisson</h3>
      {@render chipRow(detail, chips)}
    {/if}

    <h3 class="sub-title">Pour cette portion</h3>
    {#each detail.portion.warnings as w (w)}<p class="small warn-text">{w}</p>{/each}
    <PortionTable
      lines={detail.portion.lines}
      fixed={detail.portion.fixed}
      compact
      disabled={busy}
      onedit={readOnly ? undefined : (index) => openQuantity(detail, index)}
    />
    {#if detail.portion.manual}
      <div class="manual">
        <p class="small muted num">
          Quantités saisies : {fmtInt(detail.portion.macros.kcal)} kcal{#if Math.round(detail.portion.manual_gap_kcal) !== 0}, comptées
            {fmtInt(detail.entry.blocks * 100)} kcal{/if}.
        </p>
        {#if !readOnly}<button class="ghost" disabled={busy} onclick={() => resetQuantities(detail)}>Recalculer</button>{/if}
      </div>
      {#if !readOnly}
        <p class="small muted">
          {detail.portion.lines.every((l) => l.locked)
            ? 'Toutes les quantités sont saisies : changer les kcal les recalcule toutes.'
            : 'Changer les kcal ne touche pas aux quantités saisies : les autres suivent.'}
        </p>
      {/if}
    {:else if !readOnly}
      <p class="small muted">
        Touche une quantité pour la modifier : les autres ne bougent pas, les kcal suivent. Elle reste ensuite fixe quand
        tu changes les kcal.
      </p>
    {/if}
    {#if detail.portion.reference && !detail.entry.macros && Math.round(detail.portion.macros.fat) !== Math.round(detail.portion.reference.fat)}
      <p class="small muted num">
        L {fmtInt(detail.portion.macros.fat)} g, {fmtInt(detail.portion.reference.fat)} g avec la recette d'origine
      </p>
    {/if}

    <h3 class="sub-title">Macros</h3>
    <MacroFields
      {name}
      target={detail.portion.manual ? undefined : detail.entry.macros}
      natural={naturalTarget(detail.version, detail.entry)}
      achieved={detail.portion.macros}
      exact={detail.entry.macros && !detail.portion.manual ? meetsTarget(detail.portion.macros, detail.entry.macros) : true}
      adjustable={detail.adjustable}
      {readOnly}
      disabled={busy}
      oncommit={(t) => setMacros(detail, t)}
    />

    {#if !readOnly}
      {#if outdated(detail.version)}
        <button class="update" onclick={() => updateVersion(detail)}>La recette a changé : mettre à jour</button>
      {/if}
      <div class="detail-actions">
        {#if detail.recipe}<button onclick={() => openWithReturn(`/recette/${rid}`, detail.key)}>Voir la recette</button>{/if}
        <button class="ghost danger-text" disabled={busy} onclick={() => removeEntry(detail)}>Retirer du menu</button>
      </div>
    {/if}
  {/if}
</BottomSheet>

<!-- Détail d'un aliment seul (SPEC v1.15 §3) : quantité, unité et moment ; lecture seule une fois validée. -->
{#snippet foodDetail(d: FoodMenuItem)}
  {const snap = $derived(d.entry.food.food_snapshot)}
  {#if readOnly}
    <p class="ro num"><strong>{formatAmount(d.portion.lines[0]!.rounded, snap)}</strong> · {fmtInt(d.kcal)} kcal</p>
    <p class="small muted num"><Macros values={d.portion.macros} /></p>
    <h3 class="sub-title">Moment</h3>
    <p class="ro">{mealLabel(d.entry.meal)}</p>
  {:else}
    {#key d.key}
      <FoodAmountForm
        foodId={d.entry.food.food_id}
        snapshot={snap}
        quantity={d.entry.food.quantity}
        unit={d.entry.food.unit}
        meal={d.entry.meal}
        availableKcal={summary.remaining_kcal + d.kcal}
        submitLabel="Enregistrer"
        disabled={busy}
        oncomplete={() => d.food && openWithReturn(`/aliment/${d.food.id}`, d.key)}
        onsubmit={(v) => saveFood(d, v)}
      />
    {/key}
    {#if d.outdated}
      <button class="update" disabled={busy} onclick={() => refreshFood(d)}>L'aliment a changé : utiliser ses valeurs actuelles</button>
    {/if}
    <div class="detail-actions">
      {#if d.food}<button onclick={() => openWithReturn(`/aliment/${d.food!.id}`, d.key)}>Voir l'aliment</button>{/if}
      <button class="ghost danger-text" disabled={busy} onclick={() => removeEntry(d)}>Retirer du menu</button>
    </div>
  {/if}
{/snippet}

<!-- Puces d'une entrée (v1.14 §5) : lignes interchangeables et cuisson ; un appui ouvre le sélecteur. -->
{#snippet chipRow(i: Item, chips: ReturnType<typeof chipsOf>)}
  <div class="chips">
    {#each chips.slots as c (c.slot_id)}
      <button
        class={['chip-btn', { swapped: c.swapped }]}
        disabled={readOnly || busy}
        aria-label="{c.name} : changer d'aliment"
        onclick={() => choose({ key: i.key, kind: 'slot', slot_id: c.slot_id })}
      >
        <span aria-hidden="true">{c.emoji}</span> {c.name}{#if !readOnly} <span aria-hidden="true">▾</span>{/if}
      </button>
    {/each}
    {#if chips.cooking}
      <button
        class={['chip-btn', { swapped: chips.cooking.changed }]}
        disabled={readOnly || busy}
        aria-label="Cuisson : {chips.cooking.name}, changer"
        onclick={() => choose({ key: i.key, kind: 'cooking' })}
      >
        <span aria-hidden="true">🍳</span> {chips.cooking.name}{#if !readOnly} <span aria-hidden="true">▾</span>{/if}
      </button>
    {/if}
  </div>
{/snippet}

<BottomSheet
  open={chooserOpen && !!chosen}
  title={chooser?.kind === 'cooking' ? 'Cuisson' : 'Aliment'}
  onclose={() => ((chooserOpen = false), (addingToGroup = false))}
>
  {#if chooser && chosen}
    {const i = $derived(chosen)}
    {#if chooser.kind === 'slot'}
      {const slotId = $derived(chooser.slot_id)}
      {const current = $derived(swapOf(i.entry, slotId)?.food_id ?? i.version.lines.find((l) => l.slot_id === slotId)?.food_id)}
      {const line = $derived(i.version.lines.find((l) => l.slot_id === slotId))}
      {const group = $derived(line?.group_id ? groupById.get(line.group_id) : undefined)}
      {#if group}<p class="small muted sheet-intro">Groupe « {group.name} »</p>{/if}
      <ul class="picks">
        {#each slotFoods(i, slotId) as c (c.food.id)}
          <li>
            <button class={['pick', { in: c.food.id === current }]} disabled={busy} onclick={() => ((chooserOpen = false), setSwap(i, slotId, c.food))}>
              <span class="grow">{c.food.name}</span>
              {#if c.isDefault}<span class="badge">par défaut</span>{/if}
              {#if c.food.id === current}<span class="badge ok">✓</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if group}
        {#if addingToGroup}
          <div class="add-group">
            <FoodPicker
              id="group-food-q"
              label="Ajouter au groupe « {group.name} » (partagé)"
              exclude={[line!.food_id, ...group.food_ids]}
              onpick={(f) => addToGroupAndPick(i, slotId, f)}
            />
          </div>
        {:else}
          <button class="ghost add-group-btn" onclick={() => (addingToGroup = true)}>+ Ajouter au groupe</button>
        {/if}
      {/if}
    {:else}
      {const current = $derived(i.portion.cooking?.mode_id ?? null)}
      <ul class="picks">
        {#each liveModes as m (m.id)}
          <li>
            <button class={['pick', { in: m.id === current }]} disabled={busy} onclick={() => ((chooserOpen = false), setCooking(i, m))}>
              <span class="grow">{m.name}</span>
              {#if m.id === i.version.cooking?.mode_id}<span class="badge">recette</span>{/if}
              {#if m.id === current}<span class="badge ok">✓</span>{/if}
            </button>
          </li>
        {/each}
        {#if current !== null && !liveModes.some((m) => m.id === current)}
          <li><span class="pick in"><span class="grow">{i.portion.cooking?.name}</span><span class="badge ok">✓</span></span></li>
        {/if}
        <li>
          <button class={['pick', { in: current === null }]} disabled={busy} onclick={() => ((chooserOpen = false), setCooking(i, null))}>
            <span class="grow">Aucune</span>
            {#if current === null}<span class="badge ok">✓</span>{/if}
          </button>
        </li>
      </ul>
      <p class="small muted sheet-intro">Régler les modes : <a href={href('/reglages')}>Réglages</a>.</p>
    {/if}
  {/if}
</BottomSheet>

<BottomSheet open={!!qtyEdit && !!qtyLine} title={qtyLine?.name ?? 'Quantité'} onclose={() => (qtyEdit = null)}>
  {#if qtyEdit && qtyLine}
    <form class="qty-form" onsubmit={commitQuantity}>
      <label for="qty-input">Quantité, actuellement {formatAmount(qtyLine.rounded, qtyLine.snapshot)}</label>
      <div class="qty-row">
        <input id="qty-input" inputmode="decimal" autocomplete="off" bind:value={qtyEdit.text} required />
        <span class="muted">{unitOptionLabel(qtyLine.rounded.unit, qtyLine.snapshot)}</span>
      </div>
      <p class="small muted">
        Les autres ingrédients ne bougent pas. Les kcal de la recette suivent, arrondies à 50 kcal. Si tu changes ensuite
        les kcal, cette quantité reste fixe : seuls les ingrédients non saisis s'ajustent.
      </p>
      <button class="primary" type="submit" disabled={busy}>Enregistrer</button>
    </form>
  {/if}
</BottomSheet>

<style>
  .datebar {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-bottom: 0.75rem;
  }
  .heading {
    min-width: 0;
  }
  .datebar h1 {
    margin: 0;
    font-size: clamp(1.45rem, 7.6vw, 1.9rem);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .eyebrow {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    /* Hauteur fixe, chips ou non : le titre ne saute pas d'un jour à l'autre. */
    min-height: 1.6rem;
    margin: 0 0 0.15rem;
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .datebar .round {
    font-size: 1.6rem;
    color: var(--muted);
  }
  .chip {
    padding: 0.05rem 0.55rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    text-decoration: none;
    letter-spacing: 0;
    text-transform: none;
    font-size: 0.85rem;
    font-weight: 800;
  }
  .chip.streak {
    background: var(--warn-soft);
    color: var(--warn);
  }
  .center {
    text-align: center;
  }
  .empty {
    text-align: center;
    padding: 2rem 1.25rem;
  }
  .empty .emoji {
    font-size: 2.5rem;
  }
  .start h2 {
    font-family: var(--font-display);
    font-weight: 850;
  }
  .choices {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .choices button {
    min-height: 76px;
    padding: 0.5rem 0.25rem;
    background: var(--surface-2);
    border-color: transparent;
    flex-direction: column;
    gap: 0.25rem;
    line-height: 1.15;
    font-size: 0.92rem;
  }
  .choices .full {
    grid-column: 1 / -1;
    min-height: 52px;
    flex-direction: row;
  }
  .choices .ico {
    font-size: 1.35rem;
  }
  .tpl-text {
    display: flex;
    flex-direction: column;
  }
  .more-tpl {
    color: var(--accent);
  }
  .phase-mark {
    margin-left: 0.35rem;
    font-size: 0.85em;
  }
  .why {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pick .emoji {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--tint, #8a7362) 20%, var(--surface));
    display: grid;
    place-items: center;
    font-size: 1.15rem;
  }
  .sheet-intro {
    margin: 0 0 0.5rem;
  }
  .menu-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 1.4rem 0.25rem 0.6rem;
  }
  .more-btn {
    margin-left: auto;
    font-size: 1.4rem;
    color: var(--muted);
  }
  .menu-head h2 {
    font-family: var(--font-display);
    font-weight: 850;
    font-size: 1.3rem;
    margin: 0;
  }
  .empty-menu {
    margin: 0 0.25rem 0.75rem;
  }
  .meal-head {
    display: flex;
    justify-content: space-between;
    margin: 1rem 0.25rem 0.4rem;
    font-size: 0.8rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .menu {
    list-style: none;
    margin: 0 0 0.75rem;
    padding: 0;
    display: grid;
    /* Colonne bornée : sinon elle s'élargit au contenu (nom long) et déborde. */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
  }
  .entry {
    width: 100%;
    min-width: 0;
    min-height: 68px;
    padding: 0.6rem 0.75rem 0.6rem 0.6rem;
    border: 0;
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow);
    justify-content: flex-start;
    text-align: left;
    gap: 0.7rem;
    color: var(--muted);
    font-weight: 400;
  }
  .entry .emoji {
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: 14px;
    background: color-mix(in srgb, var(--tint) 20%, var(--surface));
    display: grid;
    place-items: center;
    font-size: 1.4rem;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .name {
    color: var(--text);
    font-weight: 700;
    line-height: 1.25;
    overflow: hidden;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .meta {
    font-size: 0.8rem;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.2rem 0.3rem;
  }
  .tag {
    font-size: 0.7rem;
    font-weight: 700;
    padding: 0 0.4rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .tag.warn {
    background: var(--warn-soft);
    color: var(--warn);
  }
  .kcal {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    line-height: 1.1;
  }
  .kcal strong {
    color: var(--text);
    font-family: var(--font-display);
    font-weight: 850;
    font-size: 1.25rem;
  }
  .add {
    width: 100%;
    min-height: 54px;
    border-radius: var(--radius);
    font-size: 1.05rem;
    box-shadow: var(--shadow);
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin-top: 0.75rem;
  }
  .validate-hint {
    margin: 0.4rem 0 0;
    text-align: right;
  }
  /* Feuille d'ajout */
  .search {
    position: sticky;
    top: 0;
    background: var(--bg);
    padding-top: 0.25rem;
    z-index: 1;
  }
  .cat {
    margin: 1rem 0 0.4rem;
    font-size: 0.8rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .picks {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--surface);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .picks li + li {
    border-top: 1px solid var(--border);
  }
  .pick {
    display: flex;
    align-items: center;
    color: var(--text);
    text-decoration: none;
    padding: 0 1rem;
    width: 100%;
    min-height: 54px;
    border: 0;
    border-radius: 0;
    background: transparent;
    justify-content: flex-start;
    text-align: left;
    gap: 0.6rem;
    font-weight: 600;
  }
  .pick.in {
    background: var(--ok-soft);
  }
  .plus {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-text);
  }
  /* Feuille de détail */
  .stepper {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    margin: 0.5rem 0 0.75rem;
  }
  .step {
    width: 52px;
    height: 52px;
    border-radius: 999px;
    font-size: 1.6rem;
    background: var(--surface-2);
    border-color: transparent;
  }
  .fill {
    width: 100%;
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
  }
  .ro {
    font-size: 1.1rem;
  }
  .sub-title {
    margin: 1.25rem 0 0.5rem;
    font-size: 0.8rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .update {
    width: 100%;
    margin-top: 1rem;
    border-color: var(--warn);
    color: var(--warn);
    background: var(--warn-soft);
  }
  .manual {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .qty-form {
    display: grid;
    gap: 0.6rem;
  }
  .qty-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .qty-row input {
    flex: 1;
    min-width: 0;
  }
  .detail-actions {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 1.25rem;
  }
  .danger-text,
  .pick.danger-text {
    color: var(--danger);
  }
  .tpl-form {
    padding: 0.5rem;
  }
  .entry-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.3rem;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0 0.25rem;
  }
  .chip-btn {
    min-height: 34px;
    padding: 0.15rem 0.7rem;
    border-radius: 999px;
    background: var(--surface-2);
    border-color: transparent;
    color: var(--text);
    font-size: 0.85rem;
    font-weight: 600;
  }
  .chip-btn.swapped {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .chip-btn:disabled {
    opacity: 1;
  }
  .entry-warn {
    margin: 0 0.25rem;
  }
  .add-group {
    margin-top: 0.75rem;
  }
  .add-group-btn {
    margin-top: 0.5rem;
    color: var(--accent);
  }
  /* Onglets de la feuille d'ajout (SPEC v1.15 §3). */
  .tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.25rem;
    padding: 0.25rem;
    margin-bottom: 0.75rem;
    border-radius: 999px;
    background: var(--surface-2);
  }
  .tabs button {
    min-height: 40px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
  }
  .tabs button.on {
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .remaining {
    margin: 0.6rem 0.25rem 0;
  }
  .meta .qty {
    color: var(--text);
    font-weight: 700;
  }
</style>

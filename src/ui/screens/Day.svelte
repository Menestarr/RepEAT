<script lang="ts">
  import { repos } from '../../data';
  import { adjustableRoles, daySummary, foodKcal, foodPortion, naturalTarget, portion, type DayItem, type Portion } from '../../domain/calc';
  import { addDays, dayHeadingFr, isIsoDate, todayLocal } from '../../domain/dates';
  import { fillRemaining, wholeRecipeBlocks, type KcalInput } from '../../domain/dayInput';
  import { foodOutdated, isFoodEntry, mergeFoodLines, recipeVersionIds } from '../../domain/dayEntries';
  import { formatAmount } from '../../domain/amountFormat';
  import { fmtInt } from '../../domain/format';
  import { filterByQuery } from '../../ciqual/search';
  import {
    CATEGORIES,
    snapshotOf,
    type Day,
    type DayEntry,
    type Food,
    type FoodEntry,
    type FoodLine,
    type MacroTarget,
    type Meal,
    type Phase,
    type Recipe,
    type RecipeEntry,
    type RecipeVersion,
    type Template,
    type TemplateEntry,
    type Unit,
  } from '../../domain/types';
  import { defaultUnit } from '../../domain/units';
  import { carbTarget as carbTargetOf } from '../../domain/macroTarget';
  import { cycleDayAt } from '../../domain/cycle';
  import { PHASE_ADVICE } from '../../domain/cycleAdvice';
  import { MAX_PHASE_PICKS, phasePicks } from '../../domain/cycleMatch';
  import { suggest, type Suggestion } from '../../domain/suggest';
  import { defaultMeal, entryKey, groupByMeal, mealLabel, sameSlot } from '../../domain/meals';
  import { canValidate } from '../../domain/progress';
  import { activePhase } from '../../domain/versions';
  import { currentPath, go, href, replace, route } from '../router.svelte';
  import { templateContents, templateKcal } from '../../domain/templates';
  import { withoutParam, withParam, withReturn } from '../paths';
  import { announceValidation, progressState } from '../progress.svelte';
  import { data } from '../store.svelte';
  import { CATEGORY_EMOJI, CATEGORY_TINT, FOOD_EMOJI, FOOD_TINT } from '../categoryStyle';
  import BottomSheet from '../components/BottomSheet.svelte';
  import CycleCard from '../components/CycleCard.svelte';
  import DayHero from '../components/DayHero.svelte';
  import FoodAmountForm from '../components/FoodAmountForm.svelte';
  import FoodPicker from '../components/FoodPicker.svelte';
  import Icon from '../components/Icon.svelte';
  import KcalField from '../components/KcalField.svelte';
  import PortionTable from '../components/PortionTable.svelte';
  import MacroFields from '../components/MacroFields.svelte';
  import Macros from '../components/Macros.svelte';
  import { attempt, notify } from '../toast.svelte';
  import { confirmAction } from '../confirm.svelte';
  import MealPicker from '../components/MealPicker.svelte';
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
  let recipes = $state<Recipe[]>([]);
  let currents = $state(new Map<string, RecipeVersion>());
  let dayVersions = $state(new Map<string, RecipeVersion>());
  let templates = $state<Template[]>([]);
  /** Aliments non supprimés (archivés compris) : valeurs actuelles des aliments seuls (SPEC v1.14). */
  let foods = $state(new Map<string, Food>());
  /** Aliments seuls des journées récentes, du plus récent au plus ancien (ids). */
  let recentFoodIds = $state<string[]>([]);
  /** Suivi du cycle (v1.9) : durée moyenne et débuts de règles ; null si désactivé. */
  let cycle = $state<{ length: number; starts: string[] } | null>(null);
  let query = $state('');
  let templateName = $state('');
  let showTemplateForm = $state(false);
  let busy = $state(false);
  /** Feuille « Ajouter au menu » et son onglet : recettes ou aliments (SPEC v1.14 §3). */
  let addOpen = $state(false);
  let addTab = $state<'recettes' | 'aliments'>('recettes');
  /** Aliment choisi dans la feuille d'ajout, en attente de sa quantité. */
  let adding = $state<Food | null>(null);
  /** Feuille « Modèles » (liste complète). */
  let templatesOpen = $state(false);
  /** Modèles proposés en tête de la feuille d'ajout ; les autres via « Tous les modèles… ». */
  const RECENT_TEMPLATES = 3;
  /** Aliments récents proposés dans l'onglet Aliments. */
  const RECENT_FOODS = 6;
  /** Journées parcourues pour les aliments récents. */
  const RECENT_FOOD_DAYS = 30;
  /** Feuille « Plus » (⋯) : modèle, courses, recommencer (SPEC v1.13 §3). */
  let moreOpen = $state(false);
  /** Feuille de détail : clé (version ou aliment, moment) de l'entrée ouverte (entryKey). */
  let detailId = $state<string | null>(null);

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

  /** « Voir la recette » : l'entrée courante mémorise la feuille ouverte (Précédent et ‹ Retour y ramènent). */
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
    const [ph, dd, yd, rs, cur, tpl, cs, periods, fs, all] = await Promise.all([
      r.phases.list(),
      r.days.getByDate(d),
      r.days.getByDate(addDays(d, -1)),
      r.recipes.list({ includeArchived: true }),
      r.recipes.currents(),
      r.templates.list(),
      r.cycle.settings(),
      r.cycle.periods(),
      r.foods.list({ includeArchived: true }),
      r.days.list(),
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
    foods = new Map(fs.map((f) => [f.id, f]));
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

  type ItemBase = { key: string; item: DayItem; portion: Portion; kcal: number; name: string; emoji: string; tint: string; outdated: boolean };
  type RecipeMenuItem = ItemBase & { kind: 'recipe'; entry: RecipeEntry; version: RecipeVersion; recipe?: Recipe; adjustable: boolean };
  type FoodMenuItem = ItemBase & { kind: 'food'; entry: FoodEntry; food?: Food };
  type MenuItem = RecipeMenuItem | FoodMenuItem;

  const items = $derived(
    (day?.entries ?? []).flatMap((e): MenuItem[] => {
      if (isFoodEntry(e)) {
        const food = foods.get(e.food.food_id);
        return [
          {
            kind: 'food',
            key: entryKey(e),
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
          entry: e,
          item: e.macros ? { version: v, blocks: e.blocks, macros: e.macros } : { version: v, blocks: e.blocks },
          portion: portion(v, e.blocks, e.macros),
          kcal: e.blocks * 100,
          name: recipe?.name ?? 'Recette supprimée',
          emoji: recipe ? CATEGORY_EMOJI[recipe.category] : '🍴',
          tint: recipe ? CATEGORY_TINT[recipe.category] : CATEGORY_TINT.autre,
          version: v,
          recipe,
          adjustable: adjustableRoles(v).length >= 2,
          outdated: outdated(v),
        },
      ];
    }),
  );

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
    recentFoodIds.flatMap((id) => {
      const f = foods.get(id);
      return f && !f.archived ? [f] : [];
    }).slice(0, RECENT_FOODS),
  );

  /** « Pour compléter » (SPEC v1.5 §2) : masqué pendant une recherche et en lecture seule. */
  const carbTarget = $derived(carbTargetOf(summary.target_kcal, phase?.prot_target_g, phase?.fat_target_g));

  const suggestions = $derived.by(() => {
    if (readOnly || query.trim()) return [];
    const protTarget = phase?.prot_target_g;
    const fatTarget = phase?.fat_target_g;
    return suggest({
      recipes: recipes.map((recipe) => ({ recipe, version: currents.get(recipe.id) })),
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
      ? phasePicks({ phase: cyclePhase.phase, recipes: recipes.map((recipe) => ({ recipe, version: currents.get(recipe.id) })) })
      : [],
  );
  const phaseIds = $derived(new Set(phaseMatches.map((p) => p.recipe_id)));

  const groups = $derived.by(() => {
    const visible = filterByQuery(
      recipes.filter((r) => !r.archived && currents.has(r.id)),
      (r) => r.name,
      query,
    );
    return CATEGORIES.map((c) => ({ ...c, recipes: visible.filter((r) => r.category === c.id) })).filter(
      (g) => g.recipes.length > 0,
    );
  });

  function outdated(v: RecipeVersion): boolean {
    const cur = currents.get(v.recipe_id);
    return !!cur && cur.id !== v.id;
  }

  /** Recette d'une entrée du jour ('' pour un aliment seul ou une version inconnue). */
  function recipeIdOf(e: DayEntry): string {
    return isFoodEntry(e) ? '' : (dayVersions.get(e.recipe_version_id)?.recipe_id ?? '');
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

  /** Copie des entrées du jour, modifiable. */
  function copyEntries(): DayEntry[] {
    return (day?.entries ?? []).map((e) => ({ ...e }));
  }

  /** Emplacement d'une entrée : une recette à un moment (SPEC v1.11 §1). */
  type Slot = { recipeId: string; meal?: Meal };

  function findSlot(entries: DayEntry[], slot: Slot): number {
    return entries.findIndex((e) => !isFoodEntry(e) && recipeIdOf(e) === slot.recipeId && sameSlot(e, slot));
  }

  function slotOf(e: RecipeEntry): Slot {
    return { recipeId: recipeIdOf(e), meal: e.meal };
  }

  /**
   * Fixe les blocs d'une recette à un moment : `next` reçoit les blocs actuels
   * (0 si absente) et renvoie la nouvelle valeur ; ≤ 0 retire l'entrée.
   * Une entrée absente est ajoutée dans la version courante de la recette.
   */
  function updateBlocks(slot: Slot, next: (current: number) => number) {
    const entries = copyEntries();
    const idx = findSlot(entries, slot);
    const found = idx >= 0 ? (entries[idx] as RecipeEntry) : undefined;
    const n = Math.round(next(found?.blocks ?? 0) * 2) / 2;
    if (found) {
      if (n <= 0) entries.splice(idx, 1);
      else found.blocks = n;
    } else {
      const cur = currents.get(slot.recipeId);
      if (n <= 0 || !cur) return;
      entries.push(withMeal({ recipe_version_id: cur.id, blocks: n }, slot.meal));
      dayVersions = new Map([...dayVersions, [cur.id, cur]]);
    }
    void saveEntries(entries);
  }

  /** Boutons − / + du détail : pas d'un demi-bloc (50 kcal). */
  function changeBlocks(entry: RecipeEntry, delta: number) {
    // « − » jusqu'à 0 retire l'entrée : même confirmation que « Retirer du menu ».
    if (entry.blocks + delta <= 0) return void removeEntry(entry);
    updateBlocks(slotOf(entry), (b) => b + delta);
  }

  /** Saisie directe des kcal (KcalField) ; l'arrondi au demi-bloc est signalé. */
  function commitKcal(entry: RecipeEntry, input: Exclude<KcalInput, { kind: 'invalid' }>) {
    if (input.kind === 'remove') return void removeEntry(entry);
    if (input.adjusted) notify(`Arrondi à ${fmtInt(input.blocks * 100)} kcal.`);
    updateBlocks(slotOf(entry), () => input.blocks);
  }

  async function removeEntry(entry: DayEntry) {
    const food = isFoodEntry(entry);
    const name = food ? entry.food.food_snapshot.name : (recipeById.get(recipeIdOf(entry))?.name ?? 'cette recette');
    const ok = await confirmAction({
      title: 'Retirer du menu ?',
      message: food
        ? `« ${name} » sera retiré de cette journée.`
        : `« ${name} » sera retirée de cette journée, avec ses kcal et ses macros réglées.`,
      confirmLabel: 'Retirer',
    });
    if (!ok) return;
    detailId = null;
    if (food) {
      const at = (day?.entries ?? []).indexOf(entry);
      if (at < 0) return;
      const entries = copyEntries();
      entries.splice(at, 1);
      void saveEntries(entries);
    } else updateBlocks(slotOf(entry), () => 0);
  }

  /** Index d'une autre entrée du même aliment au moment `meal` (identité d'un aliment seul : aliment et moment). */
  function findFood(entries: DayEntry[], foodId: string, meal: Meal | undefined, except = -1): number {
    return entries.findIndex((e, i) => i !== except && isFoodEntry(e) && e.food.food_id === foodId && sameSlot(e, { meal }));
  }

  /**
   * Change le moment d'une entrée. La même recette (ou le même aliment) déjà présente au nouveau moment : les deux
   * entrées fusionnent (blocs additionnés et règle de fusion des macros ; quantités additionnées pour un aliment).
   */
  function setMeal(entry: DayEntry, meal: Meal | undefined) {
    if (sameSlot(entry, { meal })) return;
    const at = (day?.entries ?? []).indexOf(entry);
    const entries = copyEntries();
    const self = entries[at];
    if (!self) return;
    if (isFoodEntry(self)) {
      const other = findFood(entries, self.food.food_id, meal, at);
      if (other >= 0) {
        const target = entries[other] as FoodEntry;
        target.food = mergeFoodLines(target.food, self.food);
        entries.splice(at, 1);
        detailId = entryKey(target);
      } else {
        setEntryMeal(self, meal);
        detailId = entryKey(self);
      }
      void saveEntries(entries);
      return;
    }
    const rid = recipeIdOf(self);
    const target = entries.find((e, i): e is RecipeEntry => i !== at && !isFoodEntry(e) && recipeIdOf(e) === rid && sameSlot(e, { meal }));
    if (target) {
      mergeInto(target, self);
      entries.splice(at, 1);
      detailId = entryKey(target);
    } else {
      setEntryMeal(self, meal);
      detailId = entryKey(self);
    }
    void saveEntries(entries);
  }

  function setEntryMeal(e: DayEntry, meal: Meal | undefined) {
    if (meal) e.meal = meal;
    else delete e.meal;
  }

  /** Moment proposé pour une recette ajoutée à la journée (SPEC v1.11 §1). */
  function mealFor(recipeId: string): Meal | undefined {
    const r = recipeById.get(recipeId);
    return r ? defaultMeal(r.category, (day?.entries ?? []).map((e) => e.meal)) : undefined;
  }

  function recipeInMenu(recipeId: string, meal: Meal | undefined): RecipeMenuItem | undefined {
    return items.find((i): i is RecipeMenuItem => i.kind === 'recipe' && i.version.recipe_id === recipeId && sameSlot(i.entry, { meal }));
  }

  /**
   * Feuille d'ajout : une recette absente du moment proposé y est ajoutée entière (SPEC v1.2 §5) et la feuille
   * reste ouverte pour en ajouter d'autres ; une recette déjà présente à ce moment ouvre son détail.
   */
  function pickRecipe(r: Recipe) {
    const meal = mealFor(r.id);
    const inMenu = recipeInMenu(r.id, meal);
    if (inMenu) {
      addOpen = false;
      detailId = inMenu.key;
      return;
    }
    const cur = currents.get(r.id);
    if (!cur) return;
    const blocks = wholeRecipeBlocks(cur);
    updateBlocks({ recipeId: r.id, meal }, () => blocks);
    notify(`${r.name} ajouté${meal ? ` (${mealLabel(meal).toLowerCase()})` : ''} : ${fmtInt(blocks * 100)} kcal.`);
  }

  /** Onglet Aliments : l'aliment choisi attend sa quantité (feuille dédiée). */
  function pickFood(f: Food) {
    addOpen = false;
    adding = f;
  }

  /**
   * Ajoute un aliment seul (SPEC v1.14 §3). Déjà au menu au même moment : quantités additionnées (même unité, sinon
   * en grammes), comme une recette ajoutée deux fois au même moment.
   */
  async function addFood(f: Food, v: { quantity: number; unit: Unit; meal: Meal | undefined }) {
    const line: FoodLine = { food_id: f.id, food_snapshot: snapshotOf(f), quantity: v.quantity, unit: v.unit };
    const entries = copyEntries();
    const at = findFood(entries, f.id, v.meal);
    if (at >= 0) {
      const target = entries[at] as FoodEntry;
      target.food = mergeFoodLines(target.food, line);
    } else entries.push(withMeal({ food: line }, v.meal));
    if (await saveEntries(entries)) {
      adding = null;
      notify(`${f.name} ajouté${v.meal ? ` (${mealLabel(v.meal).toLowerCase()})` : ''} : ${fmtInt(foodKcal(line))} kcal.`);
    }
  }

  /** Détail d'un aliment seul : quantité, unité et moment (fusion si l'aliment existe déjà au nouveau moment). */
  async function saveFood(entry: FoodEntry, v: { quantity: number; unit: Unit; meal: Meal | undefined }) {
    const at = (day?.entries ?? []).indexOf(entry);
    const entries = copyEntries();
    const self = entries[at];
    if (!self || !isFoodEntry(self)) return;
    self.food = { ...self.food, quantity: v.quantity, unit: v.unit };
    const other = sameSlot(self, { meal: v.meal }) ? -1 : findFood(entries, self.food.food_id, v.meal, at);
    let result = self;
    if (other >= 0) {
      result = entries[other] as FoodEntry;
      result.food = mergeFoodLines(result.food, self.food);
      entries.splice(at, 1);
    } else setEntryMeal(self, v.meal);
    if (await saveEntries(entries)) {
      detailId = null;
      notify(`${result.food.food_snapshot.name} : ${fmtInt(foodKcal(result.food))} kcal${other >= 0 ? ', regroupé avec l’entrée existante' : ''}.`);
    }
  }

  /** Aliment modifié depuis l'ajout : l'utilisateur choisit de prendre ses valeurs actuelles (quantité gardée). */
  function refreshFood(entry: FoodEntry) {
    const cur = foods.get(entry.food.food_id);
    if (!cur) return;
    const entries = (day?.entries ?? []).map((e) => (e === entry ? { ...e, food: { ...e.food, food_snapshot: snapshotOf(cur) } } : { ...e }));
    void saveEntries(entries);
  }

  /**
   * « + » d'une suggestion : ajoutée à la journée, ou fusionnée avec l'entrée de la recette
   * déjà au menu. Entrée en mode macros : la cible gagne les P et L de la portion ajoutée,
   * aux proportions de la recette (la cible réglée est gardée).
   */
  async function addSuggestion(s: Suggestion) {
    const meal = mealFor(s.recipe_id);
    const inMenu = recipeInMenu(s.recipe_id, meal);
    const macros = inMenu?.entry.macros ? naturalTarget(inMenu.version, s.blocks) : undefined;
    dayVersions = new Map([...dayVersions, ...[...currents.values()].map((v) => [v.id, v] as [string, RecipeVersion])]);
    const added = entriesFrom([withMeal(withMacros({ recipe_id: s.recipe_id, blocks: s.blocks }, macros), meal)]);
    if (added.length === 0) return;
    if (await saveEntries(mergeIntoDay(added))) notify(`${s.name} ajouté : ${fmtInt(s.blocks * 100)} kcal.`);
  }

  /** Mode macros d'une entrée : cible P/L, ou undefined pour revenir aux proportions. */
  function setMacros(entry: RecipeEntry, target: MacroTarget | undefined) {
    const entries = (day?.entries ?? []).map((e): DayEntry => {
      if (e !== entry || isFoodEntry(e)) return { ...e };
      const { macros: _old, ...rest } = e;
      return target ? { ...rest, macros: target } : rest;
    });
    void saveEntries(entries);
  }

  /** « = reste » : la recette absorbe le reste du jour, au demi-bloc inférieur. */
  function fillWithRemaining(entry: RecipeEntry) {
    updateBlocks(slotOf(entry), (b) => fillRemaining(b, summary.remaining_kcal) ?? b);
  }

  /** Pas de bascule silencieuse : l'utilisateur choisit de passer à la version courante. */
  function updateVersion(entry: RecipeEntry) {
    const v = dayVersions.get(entry.recipe_version_id);
    const cur = v && currents.get(v.recipe_id);
    if (!cur) return;
    dayVersions = new Map([...dayVersions, [cur.id, cur]]);
    const entries: DayEntry[] = [];
    for (const e of day?.entries ?? []) {
      if (!isFoodEntry(e) && (e === entry || (e.recipe_version_id === cur.id && sameSlot(e, entry)))) {
        const existing = entries.find((x): x is RecipeEntry => !isFoodEntry(x) && x.recipe_version_id === cur.id && sameSlot(x, entry));
        if (existing) mergeInto(existing, e);
        else entries.push(withMeal(withMacros({ recipe_version_id: cur.id, blocks: e.blocks }, e.macros), e.meal));
      } else entries.push({ ...e });
    }
    void saveEntries(entries);
  }

  function withMacros<T extends { blocks: number }>(e: T, macros: MacroTarget | undefined): T & { macros?: MacroTarget } {
    return macros ? { ...e, macros: { ...macros } } : e;
  }

  function withMeal<T extends object>(e: T, meal: Meal | undefined): T & { meal?: Meal } {
    return meal ? { ...e, meal } : e;
  }

  /**
   * Fusion de deux entrées d'une même recette : blocs additionnés ; cibles de macros
   * additionnées si les deux en ont, sinon retour aux proportions de la recette.
   */
  function mergeInto(target: RecipeEntry, e: { blocks: number; macros?: MacroTarget }) {
    target.blocks += e.blocks;
    if (target.macros && e.macros) target.macros = { prot: target.macros.prot + e.macros.prot, fat: target.macros.fat + e.macros.fat };
    else delete target.macros;
  }

  /** Fusion d'une entrée ajoutée dans une entrée existante du même emplacement (recette ou aliment). */
  function mergeEntry(target: DayEntry, added: DayEntry) {
    if (isFoodEntry(target) && isFoodEntry(added)) target.food = mergeFoodLines(target.food, added.food);
    else if (!isFoodEntry(target) && !isFoodEntry(added)) mergeInto(target, added);
  }

  /** Même emplacement : même recette (ou même aliment) au même moment. */
  function sameEntrySlot(a: DayEntry, b: DayEntry): boolean {
    if (!sameSlot(a, b)) return false;
    if (isFoodEntry(a) || isFoodEntry(b)) return isFoodEntry(a) && isFoodEntry(b) && a.food.food_id === b.food.food_id;
    return recipeIdOf(a) === recipeIdOf(b);
  }

  /**
   * Entrées du jour à partir d'entrées de modèle (ou de la veille) : version courante de chaque recette, valeurs
   * actuelles de chaque aliment (SPEC v1.14 §4). Recette ou aliment supprimé : ignoré.
   */
  function entriesFrom(list: TemplateEntry[]): DayEntry[] {
    const out: DayEntry[] = [];
    for (const x of list) {
      let e: DayEntry;
      if (isFoodEntry(x)) {
        const f = foods.get(x.food.food_id);
        if (!f) continue;
        e = withMeal({ food: { ...x.food, food_snapshot: snapshotOf(f) } }, x.meal);
      } else {
        const cur = currents.get(x.recipe_id);
        const rec = recipeById.get(x.recipe_id);
        if (!cur || !rec || rec.deleted_at) continue;
        e = withMeal(withMacros({ recipe_version_id: cur.id, blocks: x.blocks }, x.macros), x.meal);
      }
      const existing = out.find((o) => sameEntrySlot(o, e));
      if (existing) mergeEntry(existing, e);
      else out.push(e);
    }
    return out;
  }

  /** Entrée de modèle équivalente (recette par son id, aliment tel quel). */
  function toTemplateEntry(e: DayEntry, versions: ReadonlyMap<string, RecipeVersion>): TemplateEntry[] {
    if (isFoodEntry(e)) return [withMeal({ food: { ...e.food } }, e.meal)];
    const v = versions.get(e.recipe_version_id);
    return v ? [withMeal(withMacros({ recipe_id: v.recipe_id, blocks: e.blocks }, e.macros), e.meal)] : [];
  }

  async function startFromYesterday() {
    if (!yesterday) return;
    const versions = await repos().recipes.getVersions(recipeVersionIds(yesterday.entries));
    dayVersions = new Map([...dayVersions, ...[...currents.values()].map((v) => [v.id, v] as [string, RecipeVersion])]);
    await saveEntries(entriesFrom(yesterday.entries.flatMap((e) => toTemplateEntry(e, versions))));
  }

  /**
   * Entrées de la journée avec `added` : une recette (ou un aliment) déjà au menu au même moment reçoit l'ajout
   * dans son entrée existante (sa version est conservée), comme avec « + ».
   */
  function mergeIntoDay(added: DayEntry[]): DayEntry[] {
    const entries = copyEntries();
    for (const a of added) {
      const existing = entries.find((e) => sameEntrySlot(e, a));
      if (existing) mergeEntry(existing, a);
      else entries.push(a);
    }
    return entries;
  }

  /**
   * Applique un modèle (SPEC v1.4 §4) : journée vide, on part du modèle ; journée commencée,
   * ses recettes s'ajoutent. Recette déjà au menu : kcal additionnées dans l'entrée existante
   * (sa version est conservée), comme avec « + ».
   */
  async function applyTemplate(t: Template) {
    addOpen = false;
    templatesOpen = false;
    dayVersions = new Map([...dayVersions, ...[...currents.values()].map((v) => [v.id, v] as [string, RecipeVersion])]);
    const wasEmpty = !day || day.entries.length === 0;
    const added = entriesFrom(t.entries);
    const wanted = new Set(t.entries.map((e) => (isFoodEntry(e) ? `aliment:${e.food.food_id}` : e.recipe_id)));
    const kept = new Set(added.map((e) => (isFoodEntry(e) ? `aliment:${e.food.food_id}` : recipeIdOf(e))));
    const skipped = [...wanted].filter((k) => !kept.has(k)).length;
    if (!(await saveEntries(mergeIntoDay(added)))) return;
    void attempt(() => repos().templates.markUsed(t.id));
    const s = skipped > 1 ? 's' : '';
    notify(
      `Modèle « ${t.name} » ${wasEmpty ? 'appliqué' : 'ajouté à la journée'}.` +
        (skipped > 0 ? ` ${skipped} élément${s} supprimé${s} ignoré${s}.` : ''),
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
    const entries = (day?.entries ?? []).flatMap((x) => toTemplateEntry(x, dayVersions));
    const ok = await attempt(() => repos().templates.create(templateName, $state.snapshot(entries)), 'Modèle enregistré.');
    if (ok) {
      templateName = '';
      showTemplateForm = false;
      moreOpen = false;
    }
  }

  const isToday = $derived(date === todayLocal());
  const heading = $derived(dayHeadingFr(date, todayLocal()));

  function goDate(d: string) {
    go(d === todayLocal() ? '/jour' : `/jour?date=${d}`);
  }

  const streak = $derived(progressState.progress?.current ?? 0);

  /** Glissement (SPEC v1.13 §4) : vers la gauche, jour suivant ; vers la droite, jour précédent. */
  const onSwipe = swipe((dir) => goDate(addDays(date, -dir)));

  /** kcal de la recette entière, au demi-bloc (valeur ajoutée par la feuille d'ajout). */
  function wholeKcal(v: RecipeVersion): number {
    return wholeRecipeBlocks(v) * 100;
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
      </div>
    </section>
  {/if}

  {#if day || phase}
    <div class="menu-head">
      <h2>Au menu</h2>
      {#if readOnly}<span class="badge ok">✓ Validée</span>{/if}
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
            {@const m = i.portion.macros}
            <li>
              <button class="entry" onclick={() => (detailId = i.key)} aria-label="{i.name}, {fmtInt(i.kcal)} kcal : détails">
                <span class="emoji" aria-hidden="true" style="--tint: {i.tint}">{i.emoji}</span>
                <span class="grow text">
                  <span class="name">{i.name}</span>
                  <span class="meta num">
                    {#if i.kind === 'food'}<span class="qty">{formatAmount(i.portion.lines[0]!.rounded, i.entry.food.food_snapshot)}</span>{/if}
                    <Macros values={m} />
                    {#if i.kind === 'recipe' && i.entry.macros}<span class="tag">macros réglées</span>{/if}
                    {#if !readOnly && i.outdated}<span class="tag warn">{i.kind === 'food' ? 'aliment modifié' : 'nouvelle version'}</span>{/if}
                  </span>
                </span>
                <span class="kcal num"><strong>{fmtInt(i.kcal)}</strong><span class="small muted">kcal</span></span>
                <Icon name="chevron" size={18} />
              </button>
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
    <button type="button" role="tab" aria-selected={addTab === 'recettes'} class:on={addTab === 'recettes'} onclick={() => (addTab = 'recettes')}>
      <span aria-hidden="true">📖</span> Recettes
    </button>
    <button type="button" role="tab" aria-selected={addTab === 'aliments'} class:on={addTab === 'aliments'} onclick={() => (addTab = 'aliments')}>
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
        {@const r = recipeById.get(s.recipe_id)}
        <li>
          <button class="pick" disabled={busy} onclick={() => addSuggestion(s)} aria-label="Ajouter {fmtInt(s.blocks * 100)} kcal de {s.name}, {fmtInt(s.prot)} g de protéines, {fmtInt(s.fat)} g de lipides">
            <span class="emoji" aria-hidden="true" style="--tint: {r ? CATEGORY_TINT[r.category] : CATEGORY_TINT.autre}">{r ? CATEGORY_EMOJI[r.category] : '🍴'}</span>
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
        {@const r = recipeById.get(p.recipe_id)}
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
      {recipes.length === 0 ? 'Aucune recette pour l’instant.' : 'Aucune recette ne correspond.'}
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

<!-- Onglet Aliments (SPEC v1.14 §3) : recherche (mes aliments, base commune, génériques, Ciqual), scan, aliments récents. -->
{#snippet foodTab()}
  <FoodPicker label="Rechercher un aliment" scan onpick={pickFood} oncreate={(code) => leaveForFood(code ? `/aliment/new?codebarre=${code}` : '/aliment/new')} />
  {#if summary.remaining_kcal > 0}
    <p class="small muted remaining num">Reste {fmtInt(summary.remaining_kcal)} kcal : choisis un aliment, puis « Compléter le reste ».</p>
  {/if}
  {#if recentFoodList.length > 0}
    <h3 class="cat">🕘 Récents</h3>
    <ul class="picks">
      {#each recentFoodList as f (f.id)}
        {@const inMenu = kcalByFood[f.id] ?? 0}
        <li>
          <button class="pick" class:in={inMenu > 0} disabled={busy} onclick={() => pickFood(f)}>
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
    {@const f = adding}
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
  {@const cur = currents.get(r.id)}
  {@const inMenu = blocksByRecipe[r.id] ?? 0}
  <button class="pick" class:in={inMenu > 0} disabled={busy} onclick={() => pickRecipe(r)}>
    {#if why}
      <span class="emoji" aria-hidden="true">{CATEGORY_EMOJI[r.category]}</span>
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
      {@const rid = detail.version.recipe_id}
      {@const name = detail.name}
      {@const fill = fillRemaining(detail.entry.blocks, summary.remaining_kcal)}
      {#if readOnly}
        <p class="ro num"><strong>{fmtInt(detail.entry.blocks * 100)} kcal</strong></p>
      {:else}
        <div class="stepper">
          <button class="round step" aria-label="Retirer 50 kcal" disabled={busy} onclick={() => changeBlocks(detail.entry, -0.5)}>−</button>
          <KcalField big blocks={detail.entry.blocks} label="kcal de {name}" disabled={busy} oncommit={(r) => commitKcal(detail.entry, r)} />
          <button class="round step" aria-label="Ajouter 50 kcal" disabled={busy} onclick={() => changeBlocks(detail.entry, 0.5)}>+</button>
        </div>
        {#if fill !== null}
          <button class="fill" disabled={busy} onclick={() => fillWithRemaining(detail.entry)}>
            Compléter avec le reste → {fmtInt(fill * 100)} kcal
          </button>
        {/if}
      {/if}

      <h3 class="sub-title">Moment</h3>
      {#if readOnly}
        <p class="ro">{mealLabel(detail.entry.meal)}</p>
      {:else}
        <MealPicker value={detail.entry.meal} disabled={busy} onchange={(m) => setMeal(detail.entry, m)} />
      {/if}

      <h3 class="sub-title">Pour cette portion</h3>
      <PortionTable lines={detail.portion.lines} compact />

      <h3 class="sub-title">Macros</h3>
      <MacroFields
        {name}
        target={detail.entry.macros}
        natural={naturalTarget(detail.version, detail.entry.blocks)}
        achieved={detail.portion.macros}
        exact={detail.portion.solution?.exact ?? true}
        adjustable={detail.adjustable}
        {readOnly}
        disabled={busy}
        oncommit={(t) => setMacros(detail.entry, t)}
      />

      {#if !readOnly}
        {#if detail.outdated}
          <button class="update" onclick={() => updateVersion(detail.entry)}>La recette a changé : utiliser la nouvelle version</button>
        {/if}
        <div class="detail-actions">
          {#if detail.recipe}<button onclick={() => openWithReturn(`/recette/${rid}`, detail.key)}>Voir la recette</button>{/if}
          <button class="ghost danger-text" disabled={busy} onclick={() => removeEntry(detail.entry)}>Retirer du menu</button>
        </div>
      {/if}
  {/if}
</BottomSheet>

<!-- Détail d'un aliment seul (SPEC v1.14 §3) : quantité, unité et moment ; lecture seule une fois validée. -->
{#snippet foodDetail(d: FoodMenuItem)}
  {@const snap = d.entry.food.food_snapshot}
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
        onsubmit={(v) => saveFood(d.entry, v)}
      />
    {/key}
    {#if d.outdated}
      <button class="update" disabled={busy} onclick={() => refreshFood(d.entry)}>L'aliment a changé : utiliser ses valeurs actuelles</button>
    {/if}
    <div class="detail-actions">
      {#if d.food}<button onclick={() => openWithReturn(`/aliment/${d.food!.id}`, d.key)}>Voir l'aliment</button>{/if}
      <button class="ghost danger-text" disabled={busy} onclick={() => removeEntry(d.entry)}>Retirer du menu</button>
    </div>
  {/if}
{/snippet}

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
  /* Onglets de la feuille d'ajout (SPEC v1.14 §3). */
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

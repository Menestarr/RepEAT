/**
 * Interfaces de repository : seul point d'accès de l'UI aux données.
 * Une synchronisation (v2) pourra s'implémenter derrière ces interfaces.
 */
import type { CiqualFood } from '../ciqual/format';
import type { GenericFood } from '../generic/foods';
import type { OffProduct } from '../../supabase/functions/off-product/normalize';
import type { EntityTables } from '../domain/entities';
import type { FoodDraft } from '../domain/validation';
import type { SyncedTable } from './db';
import type {
  Category,
  CookingMode,
  CookingOverride,
  CycleSettings,
  Day,
  DayEntry,
  Food,
  FoodGroup,
  ImageInput,
  PantryItem,
  Phase,
  Recipe,
  RecipeDraft,
  RecipeImage,
  RecipeLine,
  RecipeVersion,
  Settings,
  Stock,
  StoreProduct,
  Template,
  TemplateEntry,
  WeekPlan,
} from '../domain/types';

export type ListOptions = { includeArchived?: boolean };
/** Recettes : pas d'archivage (v1.19) ; `includeDeleted` pour les noms des journées passées. */
export type RecipeListOptions = { includeDeleted?: boolean };

export type LineInput = {
  food_id: string;
  quantity: number;
  unit: RecipeLine['unit'];
  role?: RecipeLine['role'];
  /** Ligne interchangeable (v1.14) : les deux ensemble. */
  group_id?: string;
  slot_id?: string;
};

/** Ligne fixe par portion (cuisson, assaisonnement), instantané relu à l'écriture. */
export type ExtraInput = { food_id: string; quantity: number; unit: RecipeLine['unit'] };

export interface FoodRepo {
  list(opts?: ListOptions): Promise<Food[]>;
  get(id: string): Promise<Food | undefined>;
  /** Plusieurs aliments par id (supprimés compris, avec deleted_at) ; absent = jamais existé. */
  getMany(ids: string[]): Promise<Map<string, Food | undefined>>;
  create(draft: FoodDraft): Promise<Food>;
  /** Copie un aliment Ciqual dans la table foods à sa première utilisation (valeurs figées ensuite). */
  fromCiqual(c: CiqualFood): Promise<Food>;
  /** Idem pour un aliment générique embarqué (SPEC v1.2 §2), repéré par generic_code. */
  fromGeneric(g: GenericFood): Promise<Food>;
  /** Aliment non supprimé portant ce code-barres (forme canonique), sans appel réseau (SPEC v1.5 §4.3). */
  getByBarcode(barcode: string): Promise<Food | undefined>;
  /**
   * Crée l'aliment d'un produit Open Food Facts avec les valeurs vérifiées par l'utilisateur
   * (`edits`) ; les valeurs absentes d'OFF sont signalées (missing_flags). Code déjà présent :
   * l'aliment existant est renvoyé, désarchivé si besoin. `source` : 'custom' pour un produit de la base commune
   * saisi par des utilisateurs (SPEC v1.7 §3), pas par Open Food Facts.
   */
  fromOff(product: OffProduct, edits: FoodDraft, source?: 'off' | 'custom'): Promise<Food>;
  update(id: string, patch: Partial<FoodDraft> & { archived?: boolean }): Promise<Food>;
  /**
   * Recettes dont la version courante utilise cet aliment (lignes ou assaisonnement) avec un instantané différent de
   * ses valeurs actuelles.
   */
  outdatedRecipes(foodId: string): Promise<Recipe[]>;
}

/** Enregistrement complet de l'écran Recette : nom, catégorie et lignes. */
export type RecipeSaveInput = {
  /** Absent : création d'une nouvelle recette. */
  recipeId?: string;
  name: string;
  category: Category;
  lines: LineInput[];
  /** Mode de cuisson (v1.14) ; absent ou null : aucune cuisson. */
  cookingModeId?: string | null;
  /** Assaisonnement par portion (v1.14). */
  extras?: ExtraInput[];
  /** Brouillon supprimé dans la même transaction (SPEC v1.1 §6.1). */
  draftId?: string;
  /** Lien de la préparation (v1.17.1) : absent, inchangé ; null, retiré. */
  sourceUrl?: string | null;
  /** Emoji (v1.25) : absent, inchangé ; null, automatique ; texte, choisi. */
  emoji?: string | null;
  /** Image du plat (v1.25) : absente, inchangée ; null, retirée ; objet, remplacée. */
  image?: ImageInput | null;
};

export type RecipeSaveResult = { recipe: Recipe; version: RecipeVersion; newVersion: boolean };

export interface RecipeRepo {
  list(opts?: RecipeListOptions): Promise<Recipe[]>;
  get(id: string): Promise<Recipe | undefined>;
  create(meta: { name: string; category: Category }, lines: LineInput[]): Promise<{ recipe: Recipe; version: RecipeVersion }>;
  /**
   * Crée ou met à jour une recette en une transaction : métadonnées, nouvelle version
   * si les lignes changent, suppression du brouillon.
   */
  save(input: RecipeSaveInput): Promise<RecipeSaveResult>;
  updateMeta(id: string, patch: Partial<Pick<Recipe, 'name' | 'category'>>): Promise<Recipe>;
  /**
   * Supprime la recette (tombstone) et son brouillon. Les versions restent : les journées et le
   * partage du foyer qui les référencent gardent leurs valeurs et le nom de la recette.
   */
  remove(id: string): Promise<void>;
  /** Annule la suppression (v1.20.2). Sans effet sur une recette non supprimée. */
  restore(id: string): Promise<Recipe>;
  /** Crée une nouvelle version immuable à partir des aliments actuels. Renvoie la version courante si rien n'a changé. */
  addVersion(recipeId: string, lines: LineInput[]): Promise<RecipeVersion>;
  /** Restaurer = nouvelle version aux lignes identiques (instantanés compris). */
  restoreVersion(versionId: string): Promise<RecipeVersion>;
  /** Images du plat non supprimées, par id de recette (v1.25). */
  images(): Promise<Map<string, RecipeImage>>;
  image(recipeId: string): Promise<RecipeImage | undefined>;
  versions(recipeId: string): Promise<RecipeVersion[]>;
  current(recipeId: string): Promise<RecipeVersion | undefined>;
  /** Version courante de chaque recette (non supprimée). */
  currents(): Promise<Map<string, RecipeVersion>>;
  getVersions(ids: string[]): Promise<Map<string, RecipeVersion>>;
  /** Nouvelles versions des recettes données avec les valeurs actuelles de l'aliment. */
  refreshFood(recipeIds: string[], foodId: string): Promise<number>;
  /** Nouvelles versions des recettes données avec le contenu actuel du mode de cuisson (v1.14 §2.1). */
  refreshMode(recipeIds: string[], modeId: string): Promise<number>;
}

/** Groupes d'aliments interchangeables et modes de cuisson (v1.14), catalogue partagé par le foyer. */
export interface CookingRepo {
  groups(opts?: ListOptions): Promise<FoodGroup[]>;
  createGroup(input: { name: string; food_ids: string[] }): Promise<FoodGroup>;
  updateGroup(id: string, patch: Partial<Pick<FoodGroup, 'name' | 'food_ids' | 'archived'>>): Promise<FoodGroup>;
  /** Ajoute un aliment à un groupe (changement partagé) ; sans effet s'il y est déjà. */
  addToGroup(groupId: string, foodId: string): Promise<FoodGroup>;
  modes(opts?: ListOptions): Promise<CookingMode[]>;
  /** Modes non supprimés, archivés compris, par id (lecture des réglages et des recettes). */
  allModes(): Promise<CookingMode[]>;
  createMode(input: { name: string; lines: ExtraInput[] }): Promise<CookingMode>;
  updateMode(id: string, patch: { name?: string; lines?: ExtraInput[]; archived?: boolean }): Promise<CookingMode>;
  /** Recettes dont la version courante utilise ce mode avec un autre contenu. */
  outdatedRecipes(modeId: string): Promise<Recipe[]>;
  /** Réglages personnels non supprimés. */
  overrides(): Promise<CookingOverride[]>;
  /** « Pour moi, {mode} devient {autre mode | aucune cuisson} » ; `undefined` : retire le réglage (tombstone). */
  setOverride(modeId: string, replacementId: string | null | undefined): Promise<void>;
}

/**
 * Brouillons de l'écran Recette. Locaux à l'appareil : hors export, import et fusion.
 * Les écritures ne déclenchent pas onChange (enregistrement à chaque frappe).
 */
export interface DraftRepo {
  list(): Promise<RecipeDraft[]>;
  get(id: string): Promise<RecipeDraft | undefined>;
  put(draft: RecipeDraft): Promise<void>;
  remove(id: string): Promise<void>;
  /** Supprime les brouillons de plus de 30 jours, vides, ou d'une recette supprimée. Renvoie le nombre supprimé. */
  purge(): Promise<number>;
}

export interface PhaseRepo {
  list(): Promise<Phase[]>;
  create(p: { name: string; kcal_target: number; start_date: string; prot_target_g?: number; fat_target_g?: number; tolerance_kcal?: number }): Promise<Phase>;
  /** `prot_target_g`, `fat_target_g` ou `tolerance_kcal` présent à undefined : le champ est retiré. */
  update(id: string, patch: Partial<Pick<Phase, 'name' | 'kcal_target' | 'start_date' | 'prot_target_g' | 'fat_target_g' | 'tolerance_kcal'>>): Promise<Phase>;
  remove(id: string): Promise<void>;
}

export interface DayRepo {
  list(): Promise<Day[]>;
  getByDate(date: string): Promise<Day | undefined>;
  create(date: string, kcal_target: number, entries: DayEntry[]): Promise<Day>;
  update(id: string, patch: Partial<Pick<Day, 'entries' | 'status' | 'kcal_target_snapshot'>>): Promise<Day>;
  remove(id: string): Promise<void>;
}

export interface TemplateRepo {
  /** Récents d'abord (`last_used_at`), puis jamais utilisés, par nom. */
  list(): Promise<Template[]>;
  create(name: string, entries: TemplateEntry[]): Promise<Template>;
  /** Note l'application du modèle à une journée. */
  markUsed(id: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Semaine type (SPEC v1.27 §1). */
export interface WeekPlanRepo {
  get(): Promise<WeekPlan | undefined>;
  /** Crée ou remplace la semaine type : 7 jours, lundi d'abord. */
  save(days: DayEntry[][]): Promise<WeekPlan>;
  /** Remplace un jour (0 = lundi) ; crée la semaine type au besoin. */
  setDay(weekday: number, entries: DayEntry[]): Promise<WeekPlan>;
  /** Arrête la semaine type ; les journées futures générées et non retouchées sont supprimées. */
  remove(today: string): Promise<void>;
  /** Crée et met à jour les journées générées. Sans changement, n'écrit ni ne notifie rien. Renvoie le nombre d'écritures. */
  generate(today: string): Promise<number>;
  /** Journée de la semaine type à une date sans journée, même si une journée y a été supprimée. */
  applyTo(date: string): Promise<Day>;
}

/** Placard et articles cochés (SPEC v1.27 §2), par id d'aliment. */
export interface PantryRepo {
  list(): Promise<Map<string, PantryItem>>;
  /** Reste au placard ; null : plus rien. */
  setStock(foodId: string, stock: Pick<Stock, 'quantity' | 'unit'> | null): Promise<void>;
  /** Coche des articles pour une période ; null : décoche. */
  setBought(foodIds: string[], period: { from: string; to: string } | null): Promise<void>;
  /** Produit Carrefour associé (v1.28) ; null : dissocie. */
  setProduct(foodId: string, product: StoreProduct | null): Promise<void>;
}

/** Début de règles enregistré (tombstones exclus). */
export type PeriodStart = { id: string; start_date: string };

/**
 * Suivi du cycle (SPEC v1.9 §3). Activé = des réglages non supprimés existent ; leur création porte le consentement
 * explicite. Rien ne s'enregistre sans eux.
 */
export interface CycleRepo {
  /** Réglages actifs (le plus récent si deux appareils ont activé le suivi hors ligne), ou undefined. */
  settings(): Promise<CycleSettings | undefined>;
  /** Active le suivi avec le consentement à la version `consentVersion` de la politique, et un premier début de règles. */
  enable(input: { cycle_length: number; consent_version: string; first_start: string; today: string }): Promise<CycleSettings>;
  setLength(cycle_length: number): Promise<CycleSettings>;
  /** Débuts de règles, du plus récent au plus ancien. */
  periods(): Promise<PeriodStart[]>;
  /** Ajoute un début de règles (pas dans le futur, pas en double). */
  addPeriod(start_date: string, today: string): Promise<PeriodStart>;
  /** Supprime un début : tombstone sans la date. */
  removePeriod(id: string): Promise<void>;
  /**
   * Retrait du consentement : tous les débuts et les réglages deviennent des tombstones vidés de leurs données
   * de santé (la date du consentement et celle du retrait restent). Synchronisé comme toute suppression.
   */
  disable(): Promise<void>;
}

export interface SettingsRepo {
  get(): Promise<Settings>;
  set(patch: Partial<Settings>): Promise<void>;
}

/** Entité locale prête à l'envoi. `stamp` : son contenu au moment de la lecture (acquittement). */
export type SyncChange = { table: SyncedTable; id: string; data: EntityTables[SyncedTable][number]; stamp: string };

/** Ligne reçue du compte, non validée. */
export type PulledRow = { kind: string; id: string; data: unknown; seq: number };

export type PullResult = {
  /** Entités écrites localement. */
  applied: number;
  /** Lignes ignorées car invalides (message lisible par ligne). */
  invalid: string[];
  dayDateConflicts: number;
};

export type SyncStatus = {
  /** Compte auquel les données de l'appareil sont rattachées. */
  userId: string | null;
  /** Dernier foyer connu du compte (SPEC v1.6 §3.1). */
  householdId: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  /** Modifications locales pas encore envoyées. */
  pending: number;
  /** Entités jamais envoyables (identifiant non standard, taille), gardées sur l'appareil. */
  rejected: number;
};

/**
 * Côté local de la synchronisation (SPEC v1.5 §3.5 à §3.8). La file d'envoi est alimentée
 * automatiquement par toute écriture des autres repositories (src/data/outbox.ts).
 */
export interface SyncRepo {
  status(): Promise<SyncStatus>;
  /** Au moins une entité (même supprimée) sur l'appareil. */
  hasData(): Promise<boolean>;
  /**
   * Rattache l'appareil au compte. Première liaison avec des données : tout entre dans la file d'envoi.
   * `mismatch` : les données appartiennent à un autre compte, rien n'est modifié.
   */
  link(userId: string): Promise<'linked' | 'mismatch'>;
  /**
   * Foyer du compte, tel que renvoyé par le serveur (SPEC v1.6 §3.2). S'il diffère du dernier connu :
   * tout le catalogue local entre dans la file (il change de propriétaire), le curseur de l'ancien foyer est oublié,
   * celui du nouveau part de 0. Renvoie true en cas de changement.
   */
  setHousehold(userId: string, householdId: string | null): Promise<boolean>;
  /** Curseur de récupération d'un propriétaire (utilisateur ou foyer). */
  cursor(owner: string): Promise<number>;
  /** Prochain lot de la file d'envoi. Les entités impossibles à envoyer en sortent et sont comptées. */
  nextBatch(limit: number): Promise<SyncChange[]>;
  /** Envoi confirmé : retire de la file les entités inchangées depuis la lecture. */
  ack(changes: SyncChange[]): Promise<void>;
  /**
   * Applique un lot reçu d'un propriétaire et avance son curseur, en une transaction. Lève AccountMismatchError
   * si l'appareil a changé de compte. Ignore le catalogue personnel pendant l'appartenance à un foyer (copies périmées),
   * et tout le lot si le propriétaire n'est plus ni l'utilisateur ni son foyer.
   */
  applyPulled(userId: string, owner: string, rows: PulledRow[]): Promise<PullResult>;
  recordResult(result: { ok: true; at: string } | { ok: false; error: string }): Promise<void>;
  /** Efface les données de l'appareil (entités, brouillons, file, état). Les réglages restent. */
  eraseAll(): Promise<void>;
}

export class AccountMismatchError extends Error {}

export type Repos = {
  foods: FoodRepo;
  recipes: RecipeRepo;
  drafts: DraftRepo;
  phases: PhaseRepo;
  days: DayRepo;
  templates: TemplateRepo;
  weekPlan: WeekPlanRepo;
  pantry: PantryRepo;
  cycle: CycleRepo;
  cooking: CookingRepo;
  settings: SettingsRepo;
  sync: SyncRepo;
  /** Notifié après chaque écriture réussie. Renvoie la fonction de désabonnement. */
  onChange(cb: () => void): () => void;
};

export class DataError extends Error {}

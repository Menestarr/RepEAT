import type { CarrefourStore } from '../../supabase/functions/carrefour-cart/carrefour';

export type MacroKey = 'kcal' | 'prot' | 'carb' | 'fat';

/**
 * Rôle d'un ingrédient dans le mode macros (SPEC v1.2 §7) : les ingrédients d'un
 * même rôle varient ensemble. Absent d'une ligne : rôle automatique (macro dominante).
 */
export type MacroRole = 'prot' | 'carb' | 'fat';

export const MACRO_ROLES: readonly MacroRole[] = ['prot', 'carb', 'fat'];

/**
 * Cibles d'une recette du jour en mode macros, en grammes. Les kcal restent
 * celles de l'entrée (blocs) ; les glucides sont déduits.
 */
export type MacroTarget = { prot: number; fat: number };
/**
 * Unités de saisie d'une ligne de recette (v1.1).
 * Conversions et libellés : voir units.ts. Les versions v1 n'utilisent que g et ml.
 */
export type Unit = 'g' | 'ml' | 'cac' | 'cas' | 'u' | 'pincee';

/** Pas d'arrondi d'un aliment saisi à l'unité : ½ fruit, 1 œuf. */
export type UnitStep = 0.5 | 1;

export type Category = 'petit-dejeuner' | 'plat' | 'gouter' | 'collation' | 'autre';

export const CATEGORIES: readonly { id: Category; label: string }[] = [
  { id: 'petit-dejeuner', label: 'Petit-déjeuner' },
  { id: 'plat', label: 'Plat' },
  { id: 'gouter', label: 'Goûter' },
  { id: 'collation', label: 'Collation' },
  { id: 'autre', label: 'Autre' },
];

/** Moment de repas d'une entrée du jour ou d'un modèle (SPEC v1.11 §1). */
export type Meal = 'petit-dejeuner' | 'dejeuner' | 'gouter' | 'diner' | 'collation';

/** Ordre d'affichage des moments ; « Sans moment » vient après. */
export const MEALS: readonly { id: Meal; label: string; emoji: string }[] = [
  { id: 'petit-dejeuner', label: 'Petit-déjeuner', emoji: '☕' },
  { id: 'dejeuner', label: 'Déjeuner', emoji: '🍽️' },
  { id: 'gouter', label: 'Goûter', emoji: '🍪' },
  { id: 'diner', label: 'Dîner', emoji: '🌙' },
  { id: 'collation', label: 'Collation', emoji: '🍎' },
];

export type Timestamps = {
  created_at: string;
  updated_at: string;
  deleted_at?: string;
};

export type Food = {
  id: string;
  name: string;
  /**
   * generic : table d'aliments génériques embarquée (src/generic/foods.ts), v1.2.
   * off : produit Open Food Facts trouvé par code-barres (v1.5), valeurs figées à l'ajout.
   */
  source: 'ciqual' | 'custom' | 'generic' | 'off';
  /**
   * Code-barres EAN/UPC (chiffres, forme canonique de domain/barcode.ts), v1.5. Renseigné pour
   * source = off, et pour un aliment personnalisé créé après un scan sans résultat.
   */
  barcode?: string;
  ciqual_code?: string;
  ciqual_version?: string;
  /** Code de l'aliment générique d'origine (source = generic). */
  generic_code?: string;
  kcal_100g: number | null;
  prot_100g: number | null;
  carb_100g: number | null;
  fat_100g: number | null;
  missing_flags: MacroKey[];
  density_g_ml?: number;
  /** Poids de la partie comestible d'une unité (Ciqual est exprimé pour 100 g comestibles). */
  unit_weight_g?: number;
  /** Libellé singulier de l'unité (« avocat », « œuf »). Défaut : « unité ». */
  unit_label?: string;
  /** Pas d'arrondi en unités. Défaut : 1. */
  unit_step?: UnitStep;
  /** Part comestible d'un aliment acheté au poids, en % (v1.27). Absent : 100. Sert seulement à la liste de courses. */
  edible_pct?: number;
  /** Valeurs d'unité pré-remplies (unitDefaults.ts), pas encore modifiées par l'utilisateur. */
  unit_indicative?: boolean;
  /**
   * Dérivé depuis la v1.1 : vrai si unit_weight_g > 0 (voir hasUnitWeight).
   * Conservé pour la compatibilité des exports, synchronisé à l'écriture.
   */
  is_unit_item: boolean;
  archived: boolean;
} & Timestamps;

export type Recipe = {
  id: string;
  name: string;
  category: Category;
  archived: boolean;
  /** Lien de la préparation (v1.17.1), HTTPS : reel importé ou saisi à la main. */
  source_url?: string;
  /** Emoji choisi (v1.25), un seul graphème. Absent : suggéré d'après le nom, sinon celui de la catégorie. */
  emoji?: string;
} & Timestamps;

/** Format d'une image de recette (v1.25) : WebP, ou JPEG quand le navigateur ne sait pas encoder le WebP. */
export const IMAGE_TYPES = ['image/webp', 'image/jpeg'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
/** Origine d'une image de recette : vidéo importée, page web importée, photo de l'utilisateur. */
export const IMAGE_SOURCES = ['video', 'web', 'photo'] as const;
export type ImageSource = (typeof IMAGE_SOURCES)[number];

/** Vignette prête à enregistrer (redimensionnée, encodée en base64). */
export type ImageInput = { type: ImageType; data: string; width: number; height: number; source: ImageSource };

/**
 * Image du plat (v1.25), catalogue partagé par le foyer. `id` = id de la recette : une image par recette.
 * Supprimée : tombstone sans données (`data` vide), pour libérer l'espace du compte.
 */
export type RecipeImage = { id: string } & ImageInput & Timestamps;

export type FoodSnapshot = Pick<
  Food,
  | 'name'
  | 'kcal_100g'
  | 'prot_100g'
  | 'carb_100g'
  | 'fat_100g'
  | 'density_g_ml'
  | 'unit_weight_g'
  | 'unit_label'
  | 'unit_step'
  | 'is_unit_item'
>;

/** Un aliment, son instantané et une quantité dans une unité de saisie. */
export type FoodLine = {
  food_id: string;
  food_snapshot: FoodSnapshot;
  quantity: number;
  unit: Unit;
};

export type RecipeLine = FoodLine & {
  /** Rôle choisi dans l'écran Recette ; absent = automatique (v1.2). */
  role?: MacroRole;
  /** Groupe d'aliments interchangeables (SPEC v1.14 §2.1) ; toujours avec `slot_id`. */
  group_id?: string;
  /** Identifiant stable de la ligne interchangeable, conservé d'une version à l'autre ; toujours avec `group_id`. */
  slot_id?: string;
};

/**
 * Ligne fixe par portion (SPEC v1.14 §2) : cuisson ou assaisonnement. Quantité telle que saisie, jamais mise à
 * l'échelle, une fois par entrée du jour.
 */
export type ExtraLine = FoodLine;

/** Groupe d'aliments interchangeables (catalogue, partagé par le foyer). */
export type FoodGroup = { id: string; name: string; food_ids: string[]; archived: boolean } & Timestamps;

/** Mode de cuisson (catalogue, partagé par le foyer). `lines` vide : n'ajoute rien. */
export type CookingMode = { id: string; name: string; lines: ExtraLine[]; archived: boolean } & Timestamps;

/**
 * Remplacement personnel d'un mode (personnel, jamais partagé). `id` = id du mode remplacé : un seul par mode et par
 * compte. `replacement_id` : autre mode, ou null (aucune cuisson).
 */
export type CookingOverride = { id: string; replacement_id: string | null } & Timestamps;

/** Instantané d'un mode, figé dans une version ou une entrée du jour. */
export type CookingSnapshot = { mode_id: string; name: string; lines: ExtraLine[] };

/** Immuable : jamais modifié ni supprimé. */
export type RecipeVersion = {
  id: string;
  recipe_id: string;
  created_at: string;
  lines: RecipeLine[];
  /** Cuisson de la recette (v1.14) ; absente : aucune. */
  cooking?: CookingSnapshot;
  /** Assaisonnement par portion (v1.14) ; absent : aucun. */
  extras?: ExtraLine[];
};

/** Remplacement d'une ligne interchangeable dans une entrée du jour (v1.14). */
export type Swap = { slot_id: string; food_id: string; food_snapshot: FoodSnapshot };

export type Phase = {
  id: string;
  name: string;
  kcal_target: number;
  start_date: string;
  /** Cible de protéines de la journée en grammes (v1.5). Absent : pas de cible. */
  prot_target_g?: number;
  /** Cible de lipides de la journée en grammes, multiple de 5 (SPEC v1.10 §3). Absent : pas de cible. */
  fat_target_g?: number;
  /** Marge de réussite en kcal, multiple de 50, 0 à 300 (SPEC v1.10 §3). Absent : DEFAULT_TOLERANCE_KCAL. */
  tolerance_kcal?: number;
} & Timestamps;

/** Recette du jour : une version figée et des kcal en blocs. */
export type RecipeEntry = {
  recipe_version_id: string;
  blocks: number;
  /** Mode macros (v1.2) : cibles P et L ; absent = proportions de la recette. */
  macros?: MacroTarget;
  /** Moment de repas (v1.11) ; absent = sans moment. */
  meal?: Meal;
  /** Lignes interchangeables remplacées (v1.14), au plus une par slot_id. */
  swaps?: Swap[];
  /** Cuisson (v1.14) : absente = celle de la version ; null = aucune ; objet = autre mode. */
  cooking?: CookingSnapshot | null;
  /**
   * Quantités saisies (v1.16) : une par ligne principale après remplacement, dans l'unité de cette ligne. Présentes :
   * les lignes principales prennent ces quantités, les kcal de l'entrée en découlent (arrondies à 50 kcal).
   */
  quantities?: number[];
  /**
   * Lignes libres (v1.22) : indices croissants des lignes principales non saisies, sous-ensemble strict, avec
   * `quantities` seulement. De nouvelles kcal ne changent que ces lignes (même facteur) ; les autres restent figées.
   * Absent : toutes les lignes sont figées (entrée v1.16).
   */
  free?: number[];
};

/**
 * Aliment ajouté seul à une journée ou à un modèle (SPEC v1.15 §1) : quantité saisie (pas de blocs), instantané de
 * l'aliment figé comme dans une version de recette.
 */
export type FoodEntry = {
  food: FoodLine;
  meal?: Meal;
};

export type DayEntry = RecipeEntry | FoodEntry;

export type Day = {
  id: string;
  date: string;
  status: 'draft' | 'validated';
  kcal_target_snapshot: number;
  entries: DayEntry[];
  /** Journée issue de la semaine type (v1.27) : empreinte des entrées générées. Entrées différentes : retouchée. */
  week_hash?: string;
} & Timestamps;

/**
 * Semaine type (v1.27), personnelle : entrées de chaque jour, lundi (0) à dimanche (6). Une seule active, la plus
 * récente si deux appareils en ont créé une hors ligne.
 */
export type WeekPlan = { id: string; days: DayEntry[][] } & Timestamps;

/** Reste au placard, tel qu'acheté (v1.27). `at` : date de la saisie. */
export type Stock = { quantity: number; unit: 'g' | 'ml' | 'u'; at: string };

/**
 * Courses d'un aliment (v1.27), catalogue partagé par le foyer ; `id` = id de l'aliment. `bought` : période de la liste
 * où il est coché.
 */
export type PantryItem = { id: string; stock?: Stock; bought?: { from: string; to: string }; product?: StoreProduct } & Timestamps;

/** Produit Carrefour associé à un aliment (v1.28) : code-barres et contenu du paquet ; nom et format donnés par Carrefour. */
export type StoreProduct = { gtin: string; quantity: number; unit: Stock['unit']; name?: string; packaging?: string };

export type TemplateRecipeEntry = {
  recipe_id: string;
  blocks: number;
  macros?: MacroTarget;
  meal?: Meal;
  /** Remplacements (v1.14), instantanés relus à l'application. */
  swaps?: { slot_id: string; food_id: string }[];
  /** Cuisson (v1.14) : absente = celle de la recette, réglage personnel appliqué ; null = aucune ; texte = ce mode. */
  cooking_mode_id?: string | null;
};

/** Recette (version courante à l'application) ou aliment (valeurs actuelles à l'application, SPEC v1.15 §4). */
export type TemplateEntry = TemplateRecipeEntry | FoodEntry;

export type Template = {
  id: string;
  name: string;
  entries: TemplateEntry[];
  /** Dernière application à une journée (tri « récents d'abord »). Absent : jamais utilisé. */
  last_used_at?: string;
} & Timestamps;

/**
 * Suivi du cycle menstruel (v1.9), personnel, jamais partagé dans un foyer. Sa présence vaut consentement explicite
 * (RGPD art. 9.2.a) : `consent_version` (PRIVACY_VERSION acceptée) et `consented_at`. Tombstone (retrait du
 * consentement) : `cycle_length` retiré, la trace du consentement reste.
 */
export type CycleSettings = {
  id: string;
  /** Durée moyenne du cycle en jours (CYCLE_LENGTH_MIN à CYCLE_LENGTH_MAX). Absente sur un tombstone seulement. */
  cycle_length?: number;
  consent_version: string;
  consented_at: string;
} & Timestamps;

/** Début de règles (v1.9). Tombstone : `start_date` retiré, la donnée de santé ne reste pas sur le serveur. */
export type Period = {
  id: string;
  /** AAAA-MM-JJ. Absente sur un tombstone seulement. */
  start_date?: string;
} & Timestamps;

export type Settings = {
  persist_granted?: boolean;
  /** Succès déjà vus ou annoncés sur cet appareil (SPEC v1.10 §4.1). Absent : jamais calculé ici. */
  seen_achievements?: string[];
  /** Recettes dont la conversion (v1.14 §7) est écartée sur cet appareil (« Ne plus proposer »). */
  convert_dismissed?: string[];
  /** Message envoyé à Claude (v1.27) : code postal de livraison et préférences d'achat. */
  claude_postal_code?: string;
  claude_notes?: string;
  /** Panier Carrefour (v1.28) : magasin ou entrepôt choisi, adresse ou ville saisie. Jamais synchronisés. */
  carrefour_store?: CarrefourStore;
  carrefour_query?: string;
  ciqual_version: string;
};

/** Instantané figé dans une ligne de recette : les versions restent immuables si l'aliment change. */
export function snapshotOf(food: FoodSnapshot): FoodSnapshot {
  const s: FoodSnapshot = {
    name: food.name,
    kcal_100g: food.kcal_100g,
    prot_100g: food.prot_100g,
    carb_100g: food.carb_100g,
    fat_100g: food.fat_100g,
    is_unit_item: food.is_unit_item,
  };
  if (food.density_g_ml !== undefined) s.density_g_ml = food.density_g_ml;
  if (food.unit_weight_g !== undefined) s.unit_weight_g = food.unit_weight_g;
  // Champs v1.1 ajoutés seulement s'ils sont définis : un aliment v1 garde le même
  // instantané (même JSON), donc aucune recette n'apparaît « à mettre à jour ».
  if (food.unit_label !== undefined) s.unit_label = food.unit_label;
  if (food.unit_step !== undefined) s.unit_step = food.unit_step;
  return s;
}

/** Ligne de brouillon : référence l'aliment par id, sans instantané (relu à la restauration). */
export type DraftLine = {
  food_id: string;
  /** Quantité brute, telle que saisie (« 1,5 », « », « 2. »). */
  quantity: string;
  unit: Unit;
  role?: MacroRole;
  /** Groupe interchangeable (v1.14), toujours avec slot_id. */
  group_id?: string;
  slot_id?: string;
};

/** Ligne d'assaisonnement du brouillon (v1.14). */
export type DraftExtraLine = { food_id: string; quantity: string; unit: Unit };

/**
 * Brouillon de l'écran Recette (SPEC v1.1 §6). Local à l'appareil :
 * jamais exporté, importé ni fusionné.
 */
export type RecipeDraft = {
  /** = recipe_id pour une recette existante, uuid sinon. */
  id: string;
  /** Absent pour une nouvelle recette. */
  recipe_id?: string;
  /** Version courante à l'ouverture du brouillon (détection d'un import entre-temps). */
  base_version_id?: string;
  name: string;
  category: Category;
  lines: DraftLine[];
  /** Mode de cuisson (v1.14) : absent = celui de la version de base ; null = aucun. */
  cooking_mode_id?: string | null;
  /** Assaisonnement (v1.14). Absent : celui de la version de base. */
  extras?: DraftExtraLine[];
  /** Lien de la préparation (v1.17.1), texte saisi. Absent : celui de la recette. */
  source_url?: string;
  /** Emoji (v1.25) : absent = celui de la recette ; null = automatique ; texte = choisi. */
  emoji?: string | null;
  /** Image du plat (v1.25) : absente = celle de la recette ; null = retirée ; objet = nouvelle image. */
  image?: ImageInput | null;
  /** Sert à numéroter les brouillons « Sans nom (n) » de façon stable. */
  created_at: string;
  updated_at: string;
};

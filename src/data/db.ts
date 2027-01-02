import Dexie, { type EntityTable } from 'dexie';
import type {
  CookingMode,
  CookingOverride,
  CycleSettings,
  Day,
  Food,
  FoodGroup,
  PantryItem,
  Period,
  Phase,
  Recipe,
  RecipeDraft,
  RecipeImage,
  RecipeVersion,
  Template,
  WeekPlan,
} from '../domain/types';
import { outboxMiddleware } from './outbox';

export type SettingRow = { key: string; value: unknown };

/** Tables synchronisées avec le compte (SPEC v1.5 §3, cycle : v1.9, cuisine : v1.14, images : v1.25, semaine type et courses : v1.27). Brouillons et réglages restent locaux. */
export const SYNCED_TABLES = [
  'foods',
  'recipes',
  'recipeVersions',
  'phases',
  'days',
  'templates',
  'cycleSettings',
  'periods',
  'foodGroups',
  'cookingModes',
  'cookingOverrides',
  'recipeImages',
  'weekPlans',
  'pantry',
] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Catalogue : partagé par le foyer, s'il y en a un (SPEC v1.6 §3.1). Le reste est toujours personnel. */
export const CATALOG_TABLES: readonly SyncedTable[] = ['foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes', 'recipeImages', 'pantry'];

export function isCatalogTable(kind: string): boolean {
  return (CATALOG_TABLES as readonly string[]).includes(kind);
}

/** Élément modifié localement, pas encore envoyé au serveur. Clé : `${table}:${id}`. */
export type OutboxRow = { key: string; table: SyncedTable; id: string };

/** État de la synchronisation, local à l'appareil (jamais exporté). */
export type SyncStateRow = { key: string; value: unknown };

const DB_NAME = 'repeat';

export class RepeatDB extends Dexie {
  foods!: EntityTable<Food, 'id'>;
  recipes!: EntityTable<Recipe, 'id'>;
  recipeVersions!: EntityTable<RecipeVersion, 'id'>;
  phases!: EntityTable<Phase, 'id'>;
  days!: EntityTable<Day, 'id'>;
  templates!: EntityTable<Template, 'id'>;
  /** v1.9 : suivi du cycle (consentement, durée) et débuts de règles. */
  cycleSettings!: EntityTable<CycleSettings, 'id'>;
  periods!: EntityTable<Period, 'id'>;
  /** v1.14 : groupes interchangeables et modes de cuisson (catalogue), réglage personnel de cuisson. */
  foodGroups!: EntityTable<FoodGroup, 'id'>;
  cookingModes!: EntityTable<CookingMode, 'id'>;
  cookingOverrides!: EntityTable<CookingOverride, 'id'>;
  /** v1.25 : image du plat (id = id de la recette), catalogue. */
  recipeImages!: EntityTable<RecipeImage, 'id'>;
  /** v1.27 : semaine type (personnelle) ; placard et articles cochés (id = id de l'aliment), catalogue. */
  weekPlans!: EntityTable<WeekPlan, 'id'>;
  pantry!: EntityTable<PantryItem, 'id'>;
  settings!: EntityTable<SettingRow, 'key'>;
  /** v1.1 : brouillons de l'écran Recette, locaux à l'appareil (jamais exportés). */
  recipeDrafts!: EntityTable<RecipeDraft, 'id'>;
  /** v1.5 : modifications locales à envoyer au compte. */
  outbox!: EntityTable<OutboxRow, 'key'>;
  /** v1.5 : utilisateur lié, curseurs de synchronisation (un par propriétaire depuis la v1.6), foyer connu. */
  syncState!: EntityTable<SyncStateRow, 'key'>;

  constructor(name: string = DB_NAME) {
    super(name);
    // Chaque nouvelle version de schéma ajoute un db.version(n).upgrade() et un test.
    this.version(1).stores({
      foods: 'id, name, ciqual_code',
      recipes: 'id, name, category',
      recipeVersions: 'id, recipe_id, created_at',
      phases: 'id, start_date',
      days: 'id, date',
      templates: 'id',
      settings: 'key',
    });
    // v1.1 : ajout d'une table, aucune donnée existante à transformer.
    // Les champs d'unité des aliments sont optionnels : pas d'upgrade() nécessaire.
    this.version(2).stores({
      recipeDrafts: 'id, recipe_id, updated_at',
    });
    // v1.5 : index du code-barres (aliments Open Food Facts), file d'envoi et état de la synchronisation.
    // Index et tables ajoutés, aucune donnée à transformer.
    this.version(3).stores({
      foods: 'id, name, ciqual_code, barcode',
      outbox: 'key, table',
      syncState: 'key',
    });
    // v1.9 : tables du cycle. Une app v1.8 sur un autre appareil du compte a pu recevoir des lignes cycleSettings ou
    // periods, les ignorer (type inconnu) et avancer ses curseurs au-delà : ils repartent de 0 pour les récupérer.
    // La nouvelle récupération complète ne réécrit rien d'identique (applyPulled compare le contenu).
    this.version(4)
      .stores({
        cycleSettings: 'id',
        periods: 'id, start_date',
      })
      .upgrade(async (tx) => {
        await tx
          .table('syncState')
          .filter((r: SyncStateRow) => r.key === 'cursor' || r.key.startsWith('cursor:'))
          .delete();
      });
    // v1.14 : tables de la cuisine. Même raison que la version 4 : une app v1.13 a pu recevoir ces types, les ignorer
    // et avancer ses curseurs ; ils repartent de 0.
    this.version(5)
      .stores({
        foodGroups: 'id',
        cookingModes: 'id',
        cookingOverrides: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table('syncState')
          .filter((r: SyncStateRow) => r.key === 'cursor' || r.key.startsWith('cursor:'))
          .delete();
      });
    // v1.25 : images des recettes. Même raison que la version 4 : une app v1.24 a pu recevoir ce type, l'ignorer et
    // avancer ses curseurs ; ils repartent de 0.
    this.version(6)
      .stores({
        recipeImages: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table('syncState')
          .filter((r: SyncStateRow) => r.key === 'cursor' || r.key.startsWith('cursor:'))
          .delete();
      });
    // v1.27 : semaine type et courses. Même raison que la version 4 : les curseurs repartent de 0.
    this.version(7)
      .stores({
        weekPlans: 'id',
        pantry: 'id',
      })
      .upgrade(async (tx) => {
        await tx
          .table('syncState')
          .filter((r: SyncStateRow) => r.key === 'cursor' || r.key.startsWith('cursor:'))
          .delete();
      });
    this.use(outboxMiddleware);
  }
}

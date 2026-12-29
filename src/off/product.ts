/** Produit Open Food Facts normalisé : types et nom proposé, partagés avec l'Edge Function. */
export type {
  CommunityInfo,
  OffErrorBody,
  OffLookup,
  OffPer,
  OffProduct,
  ProductStatus,
  ProductTrust,
} from '../../supabase/functions/off-product/normalize';
export { offFoodName, productFromRow } from '../../supabase/functions/off-product/normalize';

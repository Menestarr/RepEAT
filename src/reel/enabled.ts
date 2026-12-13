/**
 * Import d'un reel (SPEC v1.17 §1) : construit avec `VITE_REEL_IMPORT=1` quand l'Edge Function `reel-recipe` est
 * déployée avec ses clés. Absent : bouton masqué, route sans formulaire.
 */
export const reelImportBuilt = import.meta.env.VITE_REEL_IMPORT?.trim() === '1';

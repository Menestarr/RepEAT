import type { MacroRole } from '../domain/types';

/** Emoji des rôles (SPEC v1.14 §4) : sections de l'écran Recette, puces de l'écran Jour. */
export const ROLE_EMOJI: Readonly<Record<MacroRole, string>> = { prot: '🥩', fat: '🥑', carb: '🍚' };

/** Ordre des sections de l'écran Recette : protéines, lipides, glucides. */
export const ROLE_ORDER: readonly MacroRole[] = ['prot', 'fat', 'carb'];

/** Lecture de l'export TSV d'Open Food Facts (SPEC v1.26 §5) : lignes → produits normalisés comme au scan. Module pur. */
import { normalizeOff, type OffProduct } from '../supabase/functions/off-product/normalize';

/** `popularity` : scans dans OFF ; `modified` : date de modification dans OFF, en secondes. */
export type ImportedProduct = OffProduct & { popularity: number; modified: number };

const REQUIRED = [
  'code', 'product_name', 'brands', 'quantity', 'countries_tags', 'unique_scans_n', 'last_modified_t', 'energy_100g',
  'energy-kcal_100g', 'proteins_100g', 'carbohydrates_100g', 'fat_100g',
] as const;
type Column = (typeof REQUIRED)[number];

/** En-tête de l'export → lecteur de lignes. Une colonne absente est une erreur : le format a changé. */
export function columnsOf(header: string): { product(line: string): ImportedProduct | null } {
  const names = header.split('\t');
  const index = Object.fromEntries(REQUIRED.map((c) => [c, names.indexOf(c)])) as Record<Column, number>;
  const missing = REQUIRED.filter((c) => index[c] < 0);
  if (missing.length) throw new Error(`Colonnes absentes de l'export : ${missing.join(', ')}`);
  return {
    product(line) {
      // Écarte vite les neuf dixièmes de l'export.
      if (!line.includes('en:france')) return null;
      const cells = line.split('\t');
      const get = (c: Column) => cells[index[c]] ?? '';
      if (!get('countries_tags').split(',').includes('en:france')) return null;
      const popularity = Math.floor(Number(get('unique_scans_n')));
      if (!(popularity > 0)) return null;
      const code = get('code');
      if (!/^(\d{8}|\d{13})$/.test(code)) return null;
      const r = normalizeOff(code, {
        status: 1,
        product: {
          product_name: get('product_name'),
          brands: get('brands'),
          quantity: get('quantity'),
          nutriments: {
            energy_100g: get('energy_100g'),
            'energy-kcal_100g': get('energy-kcal_100g'),
            proteins_100g: get('proteins_100g'),
            carbohydrates_100g: get('carbohydrates_100g'),
            fat_100g: get('fat_100g'),
          },
        },
      });
      // Sans kcal, rien à proposer : le scan demandera à OFF.
      if (!r.found || !r.product.name || r.product.kcal_100g === null) return null;
      const kept: ImportedProduct = { ...r.product, popularity, modified: Math.floor(Number(get('last_modified_t'))) || 0 };
      // Copie : pour V8, un morceau de texte garde en mémoire toute la ligne dont il vient (plusieurs Go sur l'export).
      return JSON.parse(JSON.stringify(kept)) as ImportedProduct;
    },
  };
}

/** Les plus scannés, un par code-barres. */
export function topProducts(products: ImportedProduct[], max: number): ImportedProduct[] {
  const seen = new Set<string>();
  return [...products]
    .sort((a, b) => b.popularity - a.popularity || a.barcode.localeCompare(b.barcode))
    .filter((p) => !seen.has(p.barcode) && seen.add(p.barcode))
    .slice(0, max);
}

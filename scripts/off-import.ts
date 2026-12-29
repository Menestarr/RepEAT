/**
 * Import d'Open Food Facts dans la base commune (SPEC v1.26 §5) : lit l'export TSV compressé sur l'entrée standard,
 * garde les produits vendus en France les plus scannés et écrit un OffProduct JSON par ligne.
 *
 *   curl -sSf <export> | npx tsx scripts/off-import.ts sortie.ndjson
 */
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { columnsOf, topProducts, type ImportedProduct } from './off-export';

/** Offre gratuite de Supabase : 500 Mo pour toute la base (SPEC v1.26 §5). */
const MAX_PRODUCTS = 60_000;
/** En dessous, l'export est tronqué ou son format a changé : rien n'est écrit. */
const MIN_PRODUCTS = 20_000;

async function main(out: string) {
  const gunzip = createGunzip();
  // Export coupé en route : erreur, jamais un import partiel.
  process.stdin.on('error', (e) => gunzip.destroy(e));
  const lines = createInterface({ input: process.stdin.pipe(gunzip), crlfDelay: Infinity });
  const failed = once(gunzip, 'error').then(([e]) => Promise.reject(e as Error));
  failed.catch(() => undefined);

  const read = async () => {
    let columns: ReturnType<typeof columnsOf> | undefined;
    const kept: ImportedProduct[] = [];
    let total = 0;
    for await (const line of lines) {
      if (!columns) {
        columns = columnsOf(line);
        continue;
      }
      total++;
      const p = columns.product(line);
      if (p) kept.push(p);
    }
    return { total, kept };
  };
  const { total, kept } = await Promise.race([read(), failed]);
  const products = topProducts(kept, MAX_PRODUCTS);
  console.log(`${total} produits lus, ${kept.length} retenus, ${products.length} à importer (au moins ${products.at(-1)?.popularity ?? 0} scans).`);
  if (products.length < MIN_PRODUCTS) throw new Error(`Moins de ${MIN_PRODUCTS} produits : export incomplet ou format modifié.`);
  const file = createWriteStream(out);
  for (const p of products) file.write(`${JSON.stringify(p)}\n`);
  file.end();
  await once(file, 'finish');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = process.argv[2];
  if (!out) throw new Error('Fichier de sortie attendu.');
  await main(out);
}

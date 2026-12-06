import { test as base, expect, type Page } from '@playwright/test';

/** Échoue sur toute exception non rattrapée de la page (le toast d'erreur ne suffit pas à la voir). */
export const test = base.extend<{ pageErrors: void }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await use();
      expect(errors, 'exceptions de la page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** Lundi 7 décembre 2026, 10 h à Paris : date et moment de repas par défaut stables. */
export const TODAY = '2026-12-07';
export const NOW = new Date('2026-12-07T10:00:00+01:00');

/** Horloge figée au départ puis libre (minuteries réelles), base vide (contexte neuf). */
export async function open(page: Page, path = ''): Promise<void> {
  await page.clock.install({ time: NOW });
  await page.goto(`./#/${path}`);
}

export async function go(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => (location.hash = `#/${p}`), path);
}

/** Phase commencée le 1er décembre : la veille d'aujourd'hui a déjà une cible. */
export async function createPhase(page: Page, name: string, kcal: number, start = '2026-12-01'): Promise<void> {
  await go(page, 'phases');
  await page.getByLabel('Nom').fill(name);
  await page.getByLabel('Cible (kcal)').fill(String(kcal));
  await page.getByLabel('Début').fill(start);
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page.locator('ul.list li', { hasText: name }).getByText('Active')).toBeVisible();
}

export type Line = { search: string; pick: string; grams: number };

/** Recette depuis Ciqual ; `pick` : nom exact du résultat. Revient sur la recette enregistrée. */
export async function createRecipe(page: Page, name: string, lines: Line[], category = 'Plat'): Promise<void> {
  await go(page, 'recette/new');
  await page.getByLabel('Nom', { exact: true }).fill(name);
  await page.getByLabel('Catégorie').selectOption({ label: category });
  for (const l of lines) await addLine(page, l);
  await page.getByRole('button', { name: 'Créer la recette' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enregistrer', exact: true })).toBeDisabled();
}

export async function addLine(page: Page, l: Line): Promise<void> {
  await page.locator('#food-q').fill(l.search);
  await page.locator('.results').getByRole('button', { name: new RegExp(`^${escape(l.pick)} Ciqual`) }).click();
  await page.getByLabel(`Quantité de ${l.pick}`).fill(String(l.grams));
}

export const RICE: Line = { search: 'riz blanc cuit', pick: 'Riz blanc, cuit, sans sel ajouté', grams: 150 };
export const CHICKEN: Line = { search: 'poulet filet cru', pick: 'Poulet, filet sans peau cru', grams: 120 };

export function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Feuille du bas ouverte (une seule à la fois). */
export function sheet(page: Page) {
  return page.locator('dialog[open]');
}

/** « 1 650 kcal restantes » : espaces insécables de fr-FR. */
export function left(kcal: number): RegExp {
  return new RegExp(`${String(kcal).replace(/\B(?=(\d{3})+$)/g, '\\s')}\\s*kcal restantes`);
}

export function hero(page: Page) {
  return page.locator('section.hero');
}

/** Lignes d'une table IndexedDB (base `repeat`, src/data/db.ts), lues sans passer par l'app. */
export async function storedRows<T = Record<string, unknown>>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (t) =>
      new Promise<T[]>((resolve, reject) => {
        const req = indexedDB.open('repeat');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction(t, 'readonly').objectStore(t).getAll();
          get.onsuccess = () => {
            db.close();
            resolve(get.result as T[]);
          };
          get.onerror = () => reject(get.error);
        };
      }),
    table,
  );
}

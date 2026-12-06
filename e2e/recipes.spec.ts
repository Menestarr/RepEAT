import { CHICKEN, RICE, addLine, createPhase, createRecipe, expect, go, open, sheet, storedRows, test } from './helpers';

test.beforeEach(async ({ page }) => {
  await open(page);
});

test('modifier les quantités crée une version ; la journée propose de la suivre', async ({ page }) => {
  await createPhase(page, 'Sèche', 2000);
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);
  await go(page, 'jour');
  await page.getByRole('button', { name: 'Partir de zéro' }).click();
  await page.getByRole('button', { name: 'Ajouter une recette' }).click();
  await sheet(page).getByRole('button', { name: 'Riz poulet 350 kcal' }).click();
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: 'Recettes' }).click();
  await page.getByRole('link', { name: /Riz poulet/ }).click();
  await page.getByLabel(`Quantité de ${RICE.pick}`).fill('200');
  await page.getByRole('button', { name: 'Enregistrer une nouvelle version' }).click();
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Historique des versions' }) });
  await expect(history.getByText(/Version 2\s*courante/)).toBeVisible();
  await expect(history.getByRole('button', { name: 'Restaurer' })).toHaveCount(1);

  // La journée garde sa version jusqu'à l'action explicite (SPEC §14).
  await go(page, 'jour');
  const entry = page.getByRole('button', { name: 'Riz poulet, 350 kcal : détails' });
  await expect(entry.getByText('nouvelle version')).toBeVisible();
  await entry.click();
  await sheet(page).getByRole('button', { name: 'La recette a changé : utiliser la nouvelle version' }).click();
  await page.keyboard.press('Escape');
  await expect(entry.getByText('nouvelle version')).toHaveCount(0);

  // Restaurer la version 1 en crée une troisième, identique à la première.
  await page.getByRole('link', { name: 'Recettes' }).click();
  await page.getByRole('link', { name: /Riz poulet/ }).click();
  await history.getByRole('button', { name: 'Restaurer' }).click();
  await expect(history.getByText(/Version 3\s*courante/)).toBeVisible();
  await expect(page.getByLabel(`Quantité de ${RICE.pick}`)).toHaveValue('150');
});

test('une nouvelle recette est gardée en brouillon jusqu’à sa création', async ({ page }) => {
  await go(page, 'recette/new');
  await expect(page).toHaveURL(/brouillon=/);
  await page.getByLabel('Nom', { exact: true }).fill('Porridge');
  await addLine(page, { search: 'flocons avoine', pick: "Flocons d'avoine", grams: 60 });
  // Enregistrement différé (DRAFT_SAVE_DELAY_MS) : attendre l'écriture avant de « tuer » la page.
  await expect
    .poll(async () => (await storedRows<{ name: string; lines: unknown[] }>(page, 'recipeDrafts')).map((d) => [d.name, d.lines.length]))
    .toEqual([['Porridge', 1]]);
  await page.reload();
  await expect(page.getByText(/Brouillon restauré/)).toBeVisible();
  await expect(page.getByLabel('Nom', { exact: true })).toHaveValue('Porridge');
  await expect(page.getByLabel("Quantité de Flocons d'avoine")).toHaveValue('60');

  await page.getByRole('link', { name: '‹ Recettes' }).click();
  const drafts = page.locator('ul', { has: page.getByText('brouillon') });
  await expect(drafts.getByRole('link', { name: /Porridge/ })).toBeVisible();
  await drafts.getByRole('link', { name: /Porridge/ }).click();
  await page.getByRole('button', { name: 'Créer la recette' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Porridge' })).toBeVisible();
  await page.getByRole('link', { name: '‹ Recettes' }).click();
  await expect(page.getByRole('heading', { name: /Brouillons/ })).toHaveCount(0);
});

test('une recette incomplète n’est pas créée', async ({ page }) => {
  await go(page, 'recette/new');
  await page.getByRole('button', { name: 'Créer la recette' }).click();
  await expect(page.getByText('Le nom est requis.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle recette' })).toBeVisible();
});

test('archiver retire la recette de la liste', async ({ page }) => {
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);
  await page.getByRole('button', { name: 'Archiver' }).click();
  await expect(page.locator('main').getByText('Archivée', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '‹ Recettes' }).click();
  await expect(page.getByText('Aucune recette pour l’instant.')).toBeVisible();
  await page.getByLabel('Afficher les recettes archivées').check();
  await expect(page.getByRole('link', { name: /Riz poulet\s*Archivée/ })).toBeVisible();
});

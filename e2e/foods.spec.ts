import { CHICKEN, RICE, createRecipe, expect, go, open, test } from './helpers';

test.beforeEach(async ({ page }) => {
  await open(page);
});

test('aliment personnalisé : signalé sans kcal, utilisable une fois complété', async ({ page }) => {
  await go(page, 'aliments');
  await expect(page.getByText('Aucun aliment. Ils arrivent ici à leur première utilisation.')).toBeVisible();
  await page.getByRole('link', { name: '+ Personnalisé' }).click();
  await page.getByLabel('Nom').fill('Skyr maison');
  await page.getByRole('button', { name: 'Créer' }).click();
  // Créé sans kcal (SPEC §8.1) : signalé, refusé dans une recette tant qu'il n'est pas complété.
  await expect(page.getByRole('heading', { level: 1, name: 'Skyr maison' })).toBeVisible();
  await expect(page.getByText('Valeur kcal manquante : complétez-la pour utiliser cet aliment dans une recette.')).toBeVisible();
  await page.getByRole('link', { name: '‹ Aliments' }).click();
  await expect(page.getByRole('link', { name: /Skyr maison\s*Perso\s*kcal manquant/ })).toBeVisible();

  await page.getByRole('link', { name: /Skyr maison/ }).click();
  await page.getByLabel('kcal').fill('62');
  await page.getByLabel('Protéines (g)').fill('11');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Valeur kcal manquante')).toHaveCount(0);
  await page.getByRole('link', { name: '‹ Aliments' }).click();
  await expect(page.getByRole('link', { name: /Skyr maison\s*Perso\s*62 kcal \/ 100 g/ })).toBeVisible();

  await go(page, 'recette/new');
  await page.locator('#food-q').fill('skyr');
  await page.locator('.results').getByRole('button', { name: /^Skyr maison\s*62 kcal$/ }).click();
  await expect(page.getByLabel('Quantité de Skyr maison')).toBeVisible();
});

test('un aliment Ciqual sans kcal bloque la recette', async ({ page }) => {
  const precooked = 'Riz blanc, précuit, cuit, sans sel ajouté';
  await go(page, 'recette/new');
  await page.getByLabel('Nom', { exact: true }).fill('Riz minute');
  await page.locator('#food-q').fill('riz blanc precuit');
  await page.locator('.results').getByRole('button', { name: new RegExp(`^${precooked} Ciqual\\s*kcal manquant`) }).click();
  await page.getByLabel(`Quantité de ${precooked}`).fill('100');
  await expect(page.getByRole('button', { name: 'kcal manquant : compléter' })).toBeVisible();
  await page.getByRole('button', { name: 'Créer la recette' }).click();
  await expect(page.locator('ul.errors')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle recette' })).toBeVisible();
});

test('modifier un aliment propose de nouvelles versions des recettes concernées', async ({ page }) => {
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);
  await go(page, 'aliments');
  await page.getByRole('link', { name: new RegExp(RICE.pick.replace(/[,()]/g, '.')) }).click();
  await page.getByLabel('kcal').fill('160');
  await page.getByRole('button', { name: 'Enregistrer' }).click();

  const box = page.locator('.card', { has: page.getByRole('heading', { name: 'Recettes concernées' }) });
  await expect(box.getByLabel('Riz poulet')).toBeVisible();
  await box.getByLabel('Riz poulet').check();
  await box.getByRole('button', { name: 'Créer les nouvelles versions' }).click();
  await expect(box).toHaveCount(0);

  await go(page, 'catalogue');
  // 150 g × 160 + 120 g × 110 = 372 kcal.
  await expect(page.getByRole('link', { name: /Riz poulet\s*372 kcal · 3,7 blocs/ })).toBeVisible();
  await page.getByRole('link', { name: /Riz poulet/ }).click();
  await expect(page.getByText(/Version 2\s*courante/)).toBeVisible();
});

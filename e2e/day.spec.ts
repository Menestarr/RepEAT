import { CHICKEN, RICE, createPhase, createRecipe, expect, go, hero, left, open, sheet, test } from './helpers';

// Riz 150 g (155 kcal/100 g) + poulet 120 g (110 kcal/100 g) = 364,5 kcal.

test.beforeEach(async ({ page }) => {
  await open(page);
});

test('sans phase, la journée demande une cible', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Fixe ton objectif' })).toBeVisible();
  await page.getByRole('link', { name: 'Créer une phase' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Phases' })).toBeVisible();
});

test('composer, peser, valider puis rouvrir une journée', async ({ page }) => {
  await createPhase(page, 'Sèche', 2000);
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);
  await expect(page.getByText('365 kcal · 3,6 blocs')).toBeVisible();

  await go(page, 'jour');
  await expect(hero(page)).toContainText(left(2000));
  await page.getByRole('button', { name: 'Partir de zéro' }).click();
  await page.getByRole('button', { name: 'Ajouter une recette' }).click();
  // Premier ajout : la recette entière, au demi-bloc près (364,5 → 350 kcal).
  await sheet(page).getByRole('button', { name: 'Riz poulet 350 kcal' }).click();
  await expect(sheet(page).getByRole('button', { name: /Riz poulet ✓ 350 kcal/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(hero(page)).toContainText(left(1650));
  // Plat ajouté à 10 h : déjeuner.
  await expect(page.getByRole('heading', { level: 3, name: /Déjeuner/ })).toBeVisible();

  await page.getByRole('button', { name: 'Riz poulet, 350 kcal : détails' }).click();
  await expect(sheet(page).getByRole('row', { name: /Riz blanc, cuit, sans sel ajouté\s+145 g/ })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Ajouter 50 kcal' }).click();
  await expect(sheet(page).getByText('4 blocs')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hero(page)).toContainText(left(1600));

  await page.getByRole('link', { name: /Feuille/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Feuille du lundi 7 décembre 2026' })).toBeVisible();
  // 400 kcal : riz 164,6 g → 165 g (pas de 5 g dès 100 g), poulet 131,7 g → 130 g.
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Riz poulet' }) });
  await expect(card).toContainText('4 bl · 400 kcal');
  await expect(card.getByRole('row', { name: /Riz blanc, cuit, sans sel ajouté\s+165 g/ })).toBeVisible();
  await expect(card.getByRole('row', { name: /Poulet, filet sans peau cru\s+130 g/ })).toBeVisible();

  await page.getByRole('link', { name: '‹ Jour' }).click();
  await page.getByRole('button', { name: '✓ Valider' }).click();
  await expect(page.getByText('✓ Validée')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ajouter une recette' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Riz poulet, 400 kcal : détails' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Ajouter 50 kcal' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: '🔓 Rouvrir' }).click();
  await expect(page.getByRole('button', { name: 'Ajouter une recette' })).toBeVisible();

  // Tout est en base : un rechargement retrouve la journée.
  await page.reload();
  await expect(hero(page)).toContainText(left(1600));
  await expect(page.getByRole('heading', { level: 1, name: '7 déc. 2026' })).toBeVisible();
});

test('une journée future se prévoit mais ne se valide pas', async ({ page }) => {
  await createPhase(page, 'Maintien', 2500);
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);
  await go(page, 'jour');
  await page.getByRole('button', { name: 'Jour suivant' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /8 déc\. 2026/ })).toBeVisible();
  await page.getByRole('button', { name: 'Partir de zéro' }).click();
  await page.getByRole('button', { name: 'Ajouter une recette' }).click();
  await sheet(page).getByRole('button', { name: 'Riz poulet 350 kcal' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '✓ Valider' })).toBeDisabled();
  await expect(page.getByText('Tu pourras la valider le jour venu.')).toBeVisible();
});

test('comme hier et modèle', async ({ page }) => {
  await createPhase(page, 'Sèche', 2000);
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);
  await go(page, 'jour');
  await page.getByRole('button', { name: 'Jour précédent' }).click();
  await page.getByRole('button', { name: 'Partir de zéro' }).click();
  await page.getByRole('button', { name: 'Ajouter une recette' }).click();
  await sheet(page).getByRole('button', { name: 'Riz poulet 350 kcal' }).click();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: "Plus d'actions" }).click();
  await sheet(page).getByRole('button', { name: 'Enregistrer comme modèle' }).click();
  await sheet(page).getByLabel('Nom du modèle').fill('Semaine');
  await sheet(page).getByRole('button', { name: 'OK' }).click();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Jour suivant' }).click();
  await page.getByRole('button', { name: 'Comme hier' }).click();
  await expect(page.getByRole('button', { name: 'Riz poulet, 350 kcal : détails' })).toBeVisible();

  await page.getByRole('button', { name: 'Jour suivant' }).click();
  await page.getByRole('button', { name: 'Modèle', exact: true }).click();
  await sheet(page).getByRole('button', { name: /^Semaine/ }).click();
  await expect(page.getByRole('button', { name: 'Riz poulet, 350 kcal : détails' })).toBeVisible();
});

import { CHICKEN, RICE, createPhase, createRecipe, expect, go, open, sheet, test } from './helpers';
import type { Page } from '@playwright/test';

async function planDay(page: Page, date: string) {
  await go(page, `jour?date=${date}`);
  await page.getByRole('button', { name: 'Partir de zéro' }).click();
  await page.getByRole('button', { name: 'Ajouter une recette' }).click();
  await sheet(page).getByRole('button', { name: 'Riz poulet 350 kcal' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Riz poulet, 350 kcal : détails' })).toBeVisible();
}

test('la liste de courses additionne les journées prévues, pas les validées', async ({ page }) => {
  await open(page);
  await createPhase(page, 'Sèche', 2000);
  await createRecipe(page, 'Riz poulet', [RICE, CHICKEN]);

  await go(page, 'jour');
  await page.getByRole('button', { name: 'Partir de zéro' }).click();
  await page.getByRole('button', { name: 'Ajouter une recette' }).click();
  await sheet(page).getByRole('button', { name: 'Riz poulet 350 kcal' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '✓ Valider' }).click();
  await expect(page.getByText('✓ Validée')).toBeVisible();

  await planDay(page, '2026-12-08');
  await planDay(page, '2026-12-09');

  await go(page, 'jour');
  await page.getByRole('button', { name: "Plus d'actions" }).click();
  await sheet(page).getByRole('link', { name: 'Liste de courses' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Liste de courses' })).toBeVisible();
  await expect(page.getByLabel('Du', { exact: true })).toHaveValue('2026-12-07');
  await expect(page.getByLabel('Au', { exact: true })).toHaveValue('2026-12-13');
  await expect(page.getByText(/1 validée non comptée/)).toBeVisible();
  await expect(page.getByRole('heading', { name: '2 articles' })).toBeVisible();
  // Par journée : riz 144 g → 145 g, poulet 115 g ; sommes des quantités arrondies.
  await expect(page.getByText(/Riz blanc, cuit, sans sel ajouté\s*2 journées\s*290 g/)).toBeVisible();
  await expect(page.getByText(/Poulet, filet sans peau cru\s*2 journées\s*230 g/)).toBeVisible();

  await page.getByRole('checkbox', { name: /Poulet/ }).check();
  await expect(page.getByRole('heading', { name: '1 article' })).toBeVisible();
  await page.getByRole('button', { name: 'Tout décocher' }).click();
  await expect(page.getByRole('heading', { name: '2 articles' })).toBeVisible();
});

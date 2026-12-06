import { devices } from '@playwright/test';
import { expect, open, test } from './helpers';

test('navigation principale et attribution Ciqual', async ({ page }) => {
  await open(page);
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  for (const [link, heading] of [
    ['Recettes', 'Recettes'],
    ['Aliments', 'Aliments'],
    ['Progrès', 'Progrès'],
    ['Réglages', 'Réglages'],
  ] as const) {
    await nav.getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(nav.getByRole('link', { name: link })).toHaveAttribute('aria-current', 'page');
  }
  await expect(page.getByText(/Anses\. 2025\. Table de composition nutritionnelle des aliments Ciqual/)).toBeVisible();
  await page.getByRole('link', { name: 'Politique de confidentialité' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test.describe('iPhone, dans Safari', () => {
  test.use({ userAgent: devices['iPhone 15'].userAgent });

  test('demande l’installation sur l’écran d’accueil', async ({ page }) => {
    await open(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Installez RepEAT' })).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
  });
});

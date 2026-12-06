import { defineConfig, devices } from '@playwright/test';

/**
 * Tests de parcours (e2e/) : app locale, sans compte (variables Supabase vidées), sur le serveur de dev.
 * Chaque test a son propre contexte, donc sa propre base IndexedDB.
 * PW_CHROMIUM_PATH : Chromium déjà installé (sinon `npx playwright install chromium`).
 * Ni retries (un test instable se corrige, il ne se rejoue pas) ni traces par défaut (`--trace on` pour déboguer).
 */
const port = 5174;
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://localhost:${port}/RepEAT/`,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    trace: 'off',
    launchOptions: { executablePath },
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}/RepEAT/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    // Les variables d'environnement priment sur .env.local : app locale même si un .env.local existe.
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '', VITE_VAPID_PUBLIC_KEY: '' },
  },
});

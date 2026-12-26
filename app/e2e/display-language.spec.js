import { test, expect, sidebar } from './fixtures.js';
import ja from '../web/src/locales/ja.js';

test('switching the display language to Japanese turns the UI text Japanese and keeps it Japanese after a reload', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(sidebar(page).getByText('All articles')).toBeVisible();

  await page.getByLabel('Display language').selectOption('ja');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('heading', { name: ja['settings.title'], exact: true })).toBeVisible();
  await expect(sidebar(page).getByText(ja['nav.all_articles'])).toBeVisible();
  await expect(sidebar(page).getByText('All articles')).toHaveCount(0);
  await expect(page.getByLabel(ja['settings.language.title'])).toHaveValue('ja');
  await expect(page.getByLabel(ja['settings.language.title']).locator('option:checked')).toHaveText(ja['language.ja']);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: ja['nav.home'] })).toBeVisible();

  await page.goto('/settings');
  await page.getByLabel(ja['settings.display_language.title']).selectOption({ label: 'English' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

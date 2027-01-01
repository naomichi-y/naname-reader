import { test, expect } from './fixtures.js';

const paragraphs = (text) => `<div>${Array.from({ length: 30 }, (_, i) => `<p>${text} ${i}. ${'word '.repeat(60)}</p>`).join('')}</div>`;
// A saved translation, so that opening it does not call the translation engine
const translated = (app, id) =>
  app.db
    .prepare("UPDATE articles SET source_lang = 'en', translation_lang = 'ja', url = 'http://127.0.0.1/a', full_html = ?, translated_title = 'Translated title', translated_full_html = ? WHERE id = ?")
    .run(paragraphs('Original'), paragraphs('Translated'), id);
const show = (root) => root.getByRole('button', { name: 'Show Japanese translation' }).click();
const only = (root) => root.getByRole('button', { name: 'Show translation only' });
const both = (root) => root.getByRole('button', { name: 'Show original too' });
const firstVisible = (pane) => pane.evaluate((el) => [...el.querySelectorAll('.content p')].findIndex((p) => p.getBoundingClientRect().bottom > el.getBoundingClientRect().top + 1));
const shot = (page, name) => process.env.E2E_SHOT_DIR && page.screenshot({ path: `${process.env.E2E_SHOT_DIR}/${name}.png` });

test('"show translation only" hides the original and keeps the icons of the article; the choice is kept for the next article and after a reload, and can be undone', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  translated(app, app.ids.budget);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await show(preview);
  await expect(preview.locator('.pane')).toHaveCount(2);
  await shot(page, 'both');
  await only(preview).click();
  await expect(preview.locator('.pane')).toHaveCount(1);
  await expect(preview.locator('.pane-divider')).toHaveCount(0);
  await expect(preview.locator('h1')).toHaveText('Translated title');
  await expect(preview.getByText('Original 0.')).toHaveCount(0);
  for (const name of ['Open the full article in a dialog', 'Show original only']) await expect(preview.getByRole('button', { name })).toHaveCount(1);
  await expect(preview.locator('.article-meta')).toContainText('Alpha News');
  await shot(page, 'only');

  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await expect(preview.locator('h1')).toHaveText('Budget plan for next year');
  await expect(preview.getByText('Original 0.')).toBeVisible();
  await show(preview);
  await expect(preview.locator('h1')).toHaveText('Translated title');
  await expect(preview.locator('.pane')).toHaveCount(1);

  await page.reload();
  await expect(preview.locator('h1')).toHaveText('Budget plan for next year');
  await show(preview);
  await expect(preview.locator('.pane')).toHaveCount(1);
  await both(preview).click();
  await expect(preview.locator('.pane')).toHaveCount(2);
});

test('switching keeps the paragraph being read, and the original comes back at the same paragraph', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await show(preview);
  const pane = preview.locator('.pane.translation');
  const offset = () => pane.evaluate((el) => Math.round(el.querySelectorAll('.content p')[12].getBoundingClientRect().top - el.getBoundingClientRect().top));
  await pane.evaluate((el) => (el.scrollTop = el.querySelectorAll('.content p')[12].getBoundingClientRect().top - el.getBoundingClientRect().top - 20));
  const settle = () => page.waitForTimeout(200);
  await settle();
  const before = await offset();
  await only(preview).click();
  await settle();
  expect(Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
  await both(preview).click();
  await settle();
  expect(Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
  expect(await firstVisible(preview.locator('.pane').first())).toBe(await firstVisible(pane));
});

test('the full-text dialog follows the same choice; × returns to the original, which also shows an article that needs no translation', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await page.locator('.preview').getByRole('button', { name: 'Open the full article in a dialog' }).click();
  const reader = page.locator('dialog.reader');
  await show(reader);
  await expect(reader.locator('.pane')).toHaveCount(1);
  await expect(reader.locator('h1')).toHaveText('Translated title');
  await expect(reader.locator('.article-meta')).toContainText('Alpha News');
  await reader.getByRole('button', { name: 'Close Japanese translation' }).click();
  await expect(reader.locator('h1')).toHaveText('AWS Lambda update');

  await page.goto(`/feeds/articles/${app.ids.weather}`);
  await show(page.locator('.preview'));
  await expect(page.locator('.preview h1')).toHaveText('Weekend weather');
  await expect(page.locator('.preview .pane.translation')).toHaveCount(0);
});

test('while the translation is being made, or when it fails, the title of the original and the way back to it are shown', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  app.db.prepare('UPDATE articles SET translated_title = NULL, translated_full_html = NULL WHERE id = ?').run(app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  let answer;
  const asked = new Promise((resolve) => (answer = resolve));
  await page.route('**/api/articles/*/translate', async (route) => {
    await asked;
    await route.fulfill({ status: 502, json: { error: 'Could not translate (Anthropic 529)' } });
  });
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await show(preview);
  await expect(preview.locator('.pane')).toHaveCount(1);
  await expect(preview.locator('h1')).toHaveText('AWS Lambda update');
  await expect(preview.getByText('Translating…')).toBeVisible();
  answer();
  await expect(preview.locator('.dialog-error')).toHaveText('Could not translate (Anthropic 529)');
  await both(preview).click();
  await expect(preview.getByText('Original 0.')).toBeVisible();
});

test('on a narrow screen the buttons of the translation pane do not cover its title or push the page sideways', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await show(preview);
  await only(preview).click();
  await expect(preview.locator('.pane')).toHaveCount(1);
  const [buttons, title] = await Promise.all([both(preview).boundingBox(), preview.locator('h1').boundingBox()]);
  expect(buttons.y + buttons.height).toBeLessThanOrEqual(title.y + 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, 'narrow');
});

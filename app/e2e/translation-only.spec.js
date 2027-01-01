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
    await route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ error: 'Could not translate (Anthropic 529)' })}\n` });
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

test('closing a translation that was read alone brings the original back at the same paragraph, with × and with "show original only"', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  const close = [() => preview.getByRole('button', { name: 'Close Japanese translation' }), () => preview.getByRole('button', { name: 'Show original only' })];
  for (const button of close) {
    await show(preview);
    const pane = preview.locator('.pane.translation');
    await expect(preview.locator('.pane')).toHaveCount(1);
    await pane.evaluate((el) => (el.scrollTop = el.querySelectorAll('.content p')[12].getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 20));
    await page.waitForTimeout(200);
    expect(await firstVisible(pane)).toBe(11);
    await button().click();
    await expect(preview.locator('.pane.translation')).toHaveCount(0);
    await expect.poll(() => firstVisible(preview.locator('.pane'))).toBe(11);
    await preview.locator('.pane').evaluate((el) => (el.scrollTop = 0));
  }
});

test('the button is not shown where the original is shown anyway, so that the saved choice does not change unseen', async ({ page, app }) => {
  app.db
    .prepare("UPDATE articles SET source_lang = 'en', translation_lang = 'ja', url = NULL, content_html = '', full_html = NULL, translated_title = 'Translated title' WHERE id = ?")
    .run(app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await expect(preview.getByText('Could not get the text.')).toBeVisible();
  await show(preview);
  await expect(preview.locator('.pane')).toHaveCount(2);
  await expect(both(preview)).toHaveCount(0);
  await expect(only(preview)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('translationOnly'))).toBe('1');
});

test('with the keyboard, the focus stays on the translation icon when it moves to the other pane, and returns to the button that opened the dialog', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await preview.getByRole('button', { name: 'Show Japanese translation' }).focus();
  await page.keyboard.press('Enter');
  await expect(preview.locator('.pane.translation')).toHaveCount(1);
  await expect(preview.getByRole('button', { name: 'Show original only' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(preview.locator('.pane.translation')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Show Japanese translation' })).toBeFocused();

  await page.keyboard.press('Enter');
  await preview.getByRole('button', { name: 'Close Japanese translation' }).focus();
  await page.keyboard.press('Enter');
  await expect(preview.locator('.pane.translation')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Show Japanese translation' })).toBeFocused();

  await page.keyboard.press('Enter');
  await preview.getByRole('button', { name: 'Open the full article in a dialog' }).focus();
  await page.keyboard.press('Enter');
  const reader = page.locator('dialog.reader');
  await both(reader).click();
  await expect(reader.locator('.pane')).toHaveCount(2);
  await reader.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(reader).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Open the full article in a dialog' })).toBeFocused();
});

test('a translation that opens alone starts at the paragraph of the original that was being read, and closing it unread brings the original back there', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  await expect(preview.getByText('Original 0.')).toBeVisible();
  await preview.locator('.pane').evaluate((el) => (el.scrollTop = el.querySelectorAll('.content p')[12].getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 20));
  await page.waitForTimeout(200);
  expect(await firstVisible(preview.locator('.pane'))).toBe(11);
  await show(preview);
  await expect(preview.locator('.pane.translation')).toHaveCount(1);
  await expect(preview.locator('.pane')).toHaveCount(1);
  await expect.poll(() => firstVisible(preview.locator('.pane.translation'))).toBe(11);
  await preview.getByRole('button', { name: 'Close Japanese translation' }).click();
  await expect(preview.locator('.pane.translation')).toHaveCount(0);
  await expect.poll(() => firstVisible(preview.locator('.pane'))).toBe(11);
});

test('an article that was closed and is opened again starts from the top, not where it was read before', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const pane = page.locator('.preview .pane');
  await expect(pane.getByText('Original 0.')).toBeVisible();
  await pane.evaluate((el) => (el.scrollTop = el.querySelectorAll('.content p')[12].getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 20));
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: '← Back to list' }).click();
  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
  await expect(pane.getByText('Original 0.')).toBeVisible();
  await page.waitForTimeout(200);
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);
});

test('only the translated title and text are marked with the translation language; the icons, the date and the title of the original are in the display language', async ({ page, app }) => {
  translated(app, app.ids.lambda);
  await page.addInitScript(() => localStorage.setItem('translationOnly', '1'));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  const preview = page.locator('.preview');
  const language = (locator) => locator.evaluate((el) => el.closest('[lang]').lang);
  await show(preview);
  await expect(preview.locator('h1')).toHaveText('Translated title');
  for (const selector of ['h1', '.content']) expect(await language(preview.locator(selector)), selector).toBe('ja');
  for (const selector of ['.title-actions', '.article-meta', '.pane-close-row', '.pane-label']) expect(await language(preview.locator(selector)), selector).toBe('en');

  app.db.prepare('UPDATE articles SET translated_title = NULL, translated_full_html = NULL WHERE id = ?').run(app.ids.lambda);
  await page.route('**/api/articles/*/translate', (route) => route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ error: 'Could not translate (Anthropic 529)' })}\n` }));
  await page.reload();
  await show(preview);
  await expect(preview.locator('.dialog-error')).toBeVisible();
  await expect(preview.locator('h1')).toHaveText('AWS Lambda update');
  for (const selector of ['h1', '.dialog-error']) expect(await language(preview.locator(selector)), selector).toBe('en');
});

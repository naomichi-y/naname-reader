import { test, expect } from './fixtures.js';

// Make it an English article with a saved translation so that opening it does not call the translation engine
const translated = (app, id = app.ids.lambda) =>
  app.db
    .prepare("UPDATE articles SET source_lang = 'en', translation_lang = 'ja', translated_title = ?, translated_html = ? WHERE id = ?")
    .run('Translated title', '<p>Translated body.</p>', id);

const showTranslation = (page) => page.locator('.preview').getByRole('button', { name: 'Show Japanese translation' }).click();

const heights = async (page) => {
  const [top, bottom] = await page.locator('.preview .pane').evaluateAll((panes) => panes.map((p) => p.getBoundingClientRect().height));
  return top / (top + bottom);
};

test('dragging the divider between the top and bottom panes changes the split, and the split is kept after a reload', async ({ page, app }) => {
  translated(app);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await showTranslation(page);

  const divider = page.locator('.preview .pane-divider');
  await expect(page.locator('.preview .pane.translation h1')).toHaveText('Translated title');
  expect(await heights(page)).toBeCloseTo(0.5, 1);

  const box = await divider.boundingBox();
  const panes = await page.locator('.preview .pane').first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, panes.y + (box.y - panes.y) * 0.6, { steps: 5 });
  await page.mouse.up();
  expect(await heights(page)).toBeCloseTo(0.3, 1);

  await page.reload();
  await showTranslation(page);
  await expect(divider).toBeVisible();
  expect(await heights(page)).toBeCloseTo(0.3, 1);

  await divider.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, 0, { steps: 5 });
  await page.mouse.up();
  expect(await heights(page)).toBeCloseTo(0.2, 1);

  await divider.dblclick();
  expect(await heights(page)).toBeCloseTo(0.5, 1);
});

test('no divider is shown when only the original is displayed', async ({ page, app }) => {
  translated(app);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview .pane')).toHaveCount(1);
  await expect(page.locator('.preview .pane-divider')).toHaveCount(0);
});

test('"show translation too" applies only to the selected article; moving to another article returns to original-only', async ({ page, app }) => {
  translated(app);
  translated(app, app.ids.budget);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await showTranslation(page);
  await expect(page.locator('.preview .pane')).toHaveCount(2);

  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await expect(page.locator('.preview h1').first()).toContainText('Budget plan for next year');
  await expect(page.locator('.preview .pane')).toHaveCount(1);

  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
  await expect(page.locator('.preview h1').first()).toContainText('AWS Lambda update');
  await expect(page.locator('.preview .pane')).toHaveCount(1);

  await showTranslation(page);
  await expect(page.locator('.preview .pane')).toHaveCount(2);
  await page.reload();
  await expect(page.locator('.preview h1').first()).toContainText('AWS Lambda update');
  await expect(page.locator('.preview .pane')).toHaveCount(1);
});

test('the close button at the top right of the translation pane returns to original-only, and stays in place while the pane is scrolled', async ({ page, app }) => {
  app.db
    .prepare("UPDATE articles SET source_lang = 'en', translation_lang = 'ja', translated_title = ?, translated_html = ? WHERE id = ?")
    .run('Translated title', '<p>Translated body.</p>'.repeat(80), app.ids.lambda);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await showTranslation(page);
  const pane = page.locator('.preview .pane.translation');
  const close = pane.getByRole('button', { name: 'Close Japanese translation' });
  const offset = async () => {
    const [p, b] = await Promise.all([pane.boundingBox(), close.boundingBox()]);
    return [Math.round(b.y - p.y), Math.round(p.x + p.width - (b.x + b.width))];
  };
  const before = await offset();
  expect(before[0]).toBeLessThan(20);
  expect(before[1]).toBeLessThan(40);

  await pane.evaluate((el) => el.scrollTo(0, 600));
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  expect(await offset()).toEqual(before);

  await close.click();
  await expect(page.locator('.preview .pane')).toHaveCount(1);
  await expect(page.locator('.preview').getByRole('button', { name: 'Show Japanese translation' })).toHaveAttribute('aria-pressed', 'true');
});

test('a translation that was cut partway says so above it and where it ends; a complete one does not', async ({ page, app }) => {
  const notice = page.locator('.preview .pane.translation').getByText('only its first part was translated');
  translated(app);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await showTranslation(page);
  await expect(page.locator('.preview .pane.translation .content')).toHaveText('Translated body.');
  await expect(notice).toHaveCount(0);

  app.db.prepare('UPDATE articles SET translated_cut = 1 WHERE id = ?').run(app.ids.lambda);
  await page.reload();
  await showTranslation(page);
  await expect(notice).toHaveCount(2);
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT });
});

import { readFileSync } from 'node:fs';
import { test, expect, sidebar, categoryNames, feedNames, feedRow } from './fixtures.js';

async function openFeedSettings(page) {
  await page.goto('/');
  await sidebar(page).locator('.account-button').click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Feeds' }).click();
  await expect(page.getByRole('heading', { name: 'Feeds', exact: true })).toBeVisible();
}

async function openFeedSettingsNarrow(page) {
  await page.goto('/settings/feeds');
  await expect(page.getByRole('heading', { name: 'Feeds', exact: true })).toBeVisible();
}

const categorySelect = (page) => page.getByLabel('Category to show');

test('adding a category also shows it in the sidebar', async ({ page }) => {
  await openFeedSettings(page);
  await page.getByRole('button', { name: '+ Add category' }).click();
  await page.getByLabel('Category name').fill('Reading');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(categoryNames(page)).toHaveText(['Engineering', 'News', 'Later', 'Reading', 'Uncategorized']);
});

test('a category with an existing name cannot be added', async ({ page }) => {
  await openFeedSettings(page);
  await page.getByRole('button', { name: '+ Add category' }).click();
  await page.getByLabel('Category name').fill('News');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.locator('.dialog-error')).toHaveText('The category "News" already exists');
});

test('lists only the feeds of the category chosen in the select box, whose options show feed counts', async ({ page }) => {
  await openFeedSettings(page);
  await expect(categorySelect(page).locator('option')).toHaveText(['Engineering (40)', 'News (2)', 'Later (0)', 'Uncategorized (1)']);

  await categorySelect(page).selectOption({ label: 'News (2)' });
  await expect(page.locator('.settings-row .settings-label > span:first-child')).toHaveText(['Alpha News', 'Beta News']);

  await categorySelect(page).selectOption({ label: 'Later (0)' });
  await expect(page.locator('.settings .empty')).toHaveText('No feeds in this category.');
});

test('renaming a category also renames it in the sidebar', async ({ page }) => {
  await openFeedSettings(page);
  await categorySelect(page).selectOption({ label: 'News (2)' });
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Category name').fill('Headlines');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(categoryNames(page)).toHaveText(['Engineering', 'Headlines', 'Later', 'Uncategorized']);
});

test('deleting a category moves its feeds to "Uncategorized"', async ({ page }) => {
  await openFeedSettings(page);
  await categorySelect(page).selectOption({ label: 'News (2)' });
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Its feeds (2) will move to "Uncategorized".');
    dialog.accept();
  });
  await page.getByRole('button', { name: 'Delete category' }).click();

  await expect(categoryNames(page)).toHaveText(['Engineering', 'Later', 'Uncategorized']);
  await expect(feedNames(page, 'Uncategorized')).toContainText(['Alpha News', 'Beta News', 'Gamma']);
});

test('rename and delete are not offered for "Uncategorized"', async ({ page }) => {
  await openFeedSettings(page);
  await categorySelect(page).selectOption({ label: 'Uncategorized (1)' });

  await expect(page.locator('.settings-row')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Rename' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete category' })).toHaveCount(0);
});

test('editing a feed changes its name and category', async ({ page }) => {
  await openFeedSettings(page);
  await categorySelect(page).selectOption({ label: 'Uncategorized (1)' });
  await page.getByRole('button', { name: 'Edit "Gamma"' }).click();
  await page.getByLabel('Title').fill('Gamma Times');
  await page.getByRole('dialog').getByLabel('Category').selectOption({ label: 'Later' });
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(feedNames(page, 'Later')).toHaveText(['Gamma Times']);
  await expect(categoryNames(page)).toHaveText(['Engineering', 'News', 'Later']);
});

test('deleting a feed asks for confirmation and removes it from the sidebar too', async ({ page }) => {
  await openFeedSettings(page);
  await categorySelect(page).selectOption({ label: 'News (2)' });
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Its fetched articles will be deleted too.');
    dialog.accept();
  });
  await page.getByRole('button', { name: 'Delete "Beta News"' }).click();

  await expect(feedRow(page, 'Beta News')).toHaveCount(0);
  await expect(feedNames(page, 'News')).toHaveText(['Alpha News']);
});

test('retention period for articles is chosen in the General tab of settings; it starts at 90 days and is saved as soon as it is chosen', async ({ page, app }) => {
  await page.goto('/settings');
  const select = page.getByLabel('Keep articles for');
  await expect(select).toHaveValue('90');
  await select.selectOption({ label: 'Never delete' });
  await expect(select).toHaveValue('0');
  await expect.poll(() => app.db.prepare("SELECT value FROM settings WHERE key = 'article_retention_days'").get()?.value).toBe('0');
  await page.reload();
  await expect(page.getByLabel('Keep articles for')).toHaveValue('0');
});

test('the error of a setting that could not be saved goes away when saving it succeeds afterwards', async ({ page }) => {
  let failing = true;
  await page.route('**/api/settings', (route) =>
    failing && route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: 'Could not save the setting' } }) : route.fallback(),
  );
  await page.goto('/settings');
  const select = page.getByLabel('Keep articles for');
  const error = page.getByRole('alert');
  await select.selectOption({ label: 'Never delete' });
  await expect(error).toContainText('Could not save the setting');
  failing = false;
  await select.selectOption({ label: 'Never delete' });
  await select.selectOption({ index: 1 });
  await expect(error).toHaveCount(0);
});

test('"Export OPML" downloads a file that lists the feeds under their categories', async ({ page }) => {
  await openFeedSettings(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Export OPML' }).click()]);

  expect(download.suggestedFilename()).toBe('naname-reader-feeds.opml');
  const xml = readFileSync(await download.path(), 'utf8');
  expect(xml).toMatch(/<outline text="News" title="News">\s*<outline type="rss" text="Alpha News" title="Alpha News" xmlUrl="http:\/\/127\.0\.0\.1\/alpha\.xml"\/>/);
  expect(xml).toMatch(/\n {4}<outline type="rss" text="Gamma" title="Gamma" xmlUrl="http:\/\/127\.0\.0\.1\/gamma\.xml"\/>/);
  expect(xml).not.toContain('"Later"');
});

test('at a narrow width the buttons beside the "Feeds" heading stay inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await openFeedSettingsNarrow(page);
  for (const item of [page.getByRole('link', { name: 'Export OPML' }), page.locator('.settings-head').getByRole('button', { name: '+ Add feed' })]) {
    const box = await item.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/feeds-narrow.png` : undefined });
});

const WIDE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII=', 'base64');
const sidebarPhoto = (page) => page.locator('.account-button .account-photo');

test('a profile icon chosen in the Account tab is cropped to a 256px square, shown in the sidebar and kept after a reload; removing it brings back the initial', async ({ page }) => {
  await page.goto('/settings/account');
  await expect(sidebarPhoto(page)).toHaveText('M');
  await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(0);

  await page.getByLabel('Profile icon image').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: WIDE_PNG });
  await expect(page.getByText('Profile icon saved.')).toBeVisible();
  const size = () => sidebarPhoto(page).evaluate((img) => [img.tagName, img.naturalWidth, img.naturalHeight]);
  await expect.poll(size).toEqual(['IMG', 256, 256]);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/account-icon.png` });

  await page.reload();
  await expect.poll(size).toEqual(['IMG', 256, 256]);

  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Profile icon removed.')).toBeVisible();
  await expect(sidebarPhoto(page)).toHaveText('M');
});

test('a file that is not an image is not saved as the profile icon, and the reason is shown', async ({ page }) => {
  await page.goto('/settings/account');
  await page.getByLabel('Profile icon image').setInputFiles({ name: 'note.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByText('Could not read this image. Choose a PNG, JPEG, or WebP image.')).toBeVisible();
  await expect(sidebarPhoto(page)).toHaveText('M');
});

test('saved summaries are deleted from the "…" menu of the LLM model section and saved translations from the one of the Translation engine section, each after a confirmation and without touching the other', async ({ page, app }) => {
  app.db.prepare("UPDATE articles SET translated_title = 'T', translated_html = '<p>t</p>', translation_lang = 'ja' WHERE id IN (SELECT id FROM articles ORDER BY id LIMIT 2)").run();
  app.db.prepare("UPDATE articles SET summary = 'S', summary_lang = 'ja' WHERE id = (SELECT id FROM articles ORDER BY id LIMIT 1)").run();
  const saved = () => {
    const row = app.db.prepare('SELECT COUNT(translated_title) AS translations, COUNT(summary) AS summaries, COUNT(*) AS articles FROM articles').get();
    return [row.translations, row.summaries];
  };
  const articles = app.db.prepare('SELECT COUNT(*) AS n FROM articles').get().n;
  await page.goto('/settings');
  const pick = async (menu, item) => {
    await page.getByRole('button', { name: menu }).click();
    await page.getByRole('menuitem', { name: item }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
  };
  const summaries = { click: () => pick('Saved summaries and chats', 'Delete saved summaries') };
  const translations = { click: () => pick('Saved translations', 'Delete saved translations') };
  const accept = () => {
    const asked = { message: '' };
    page.once('dialog', (dialog) => {
      asked.message = dialog.message();
      dialog.accept();
    });
    return asked;
  };

  page.once('dialog', (dialog) => dialog.dismiss());
  await summaries.click();
  expect(saved()).toEqual([2, 1]);

  const askedSummaries = accept();
  await summaries.click();
  await expect(page.getByText('Deleted saved summaries. Articles that had one: 1.')).toBeVisible();
  expect(askedSummaries.message).toContain('A summary is created again when you summarize an article');
  expect(saved()).toEqual([2, 0]);

  const askedTranslations = accept();
  await translations.click();
  await expect(page.getByText('Deleted saved translations. Articles that had one: 2.')).toBeVisible();
  expect(askedTranslations.message).toContain('A translation is created again when you translate an article');
  expect(saved()).toEqual([0, 0]);
  expect(app.db.prepare('SELECT COUNT(*) AS n FROM articles').get().n).toBe(articles);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/cache.png`, fullPage: true });
});

test('each section has "Test" and one "…" button; the menu lists the delete actions, closes with Escape or a click outside, and fits a narrow screen, in Japanese too', async ({ page, app }) => {
  for (const [language, llm, translate, items] of [
    ['en', 'Saved summaries and chats', 'Saved translations', ['Delete saved summaries', 'Delete saved chats', 'Delete saved translations']],
    ['ja', '保存済みの要約とチャット', '保存済みの訳', ['保存済みの要約を削除', '保存済みのチャットを削除', '保存済みの訳を削除']],
  ]) {
    app.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('display_language', ?)").run(language);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/settings');
    await expect(page.getByRole('menuitem')).toHaveCount(0);

    await page.getByRole('button', { name: llm }).click();
    await expect(page.getByRole('menuitem')).toHaveText(items.slice(0, 2));
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/settings-menu-${language}.png` });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem')).toHaveCount(0);

    await page.getByRole('button', { name: translate }).click();
    await expect(page.getByRole('menuitem')).toHaveText(items.slice(2));
    await page.locator('.account-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(page.getByRole('menuitem')).toHaveCount(0);

    await page.setViewportSize({ width: 360, height: 700 });
    for (const [menu, names] of [[llm, items.slice(0, 2)], [translate, items.slice(2)]]) {
      await page.getByRole('button', { name: menu }).click();
      for (const name of names) {
        const box = await page.getByRole('menuitem', { name }).boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(360);
      }
      await page.keyboard.press('Escape');
    }
  }
});

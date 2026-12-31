import { test, expect, sidebar, group, categoryRow, feedRow, categoryNames, feedNames, savedCategories } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(categoryNames(page)).toHaveText(['Engineering', 'News', 'Later', 'Uncategorized']);
});

test('dropping a category on a visible feed of a long category above moves it before that category', async ({ page, app }) => {
  await categoryRow(page, 'News').scrollIntoViewIfNeeded();
  await expect(categoryRow(page, 'Engineering')).not.toBeInViewport();

  await categoryRow(page, 'News').dragTo(feedRow(page, 'Eng Feed 38'));

  await expect(categoryNames(page)).toHaveText(['News', 'Engineering', 'Later', 'Uncategorized']);
  await expect.poll(() => savedCategories(app.db)).toEqual(['News', 'Engineering', 'Later']);
  await page.reload();
  await expect(categoryNames(page)).toHaveText(['News', 'Engineering', 'Later', 'Uncategorized']);
});

test('the whole group is highlighted as the drop target for a category', async ({ page }) => {
  await categoryRow(page, 'News').hover();
  await page.mouse.down();
  await feedRow(page, 'Eng Feed 38').hover();
  await feedRow(page, 'Eng Feed 38').hover(); // Move once more to make sure dragover fires

  await expect(group(page, 'Engineering')).toHaveClass(/drop-before/);
  await page.mouse.up();
  await expect(group(page, 'Engineering')).not.toHaveClass(/drop-/);
});

test('dropping a category on a category below moves it after that category', async ({ page, app }) => {
  await categoryRow(page, 'News').scrollIntoViewIfNeeded();
  await categoryRow(page, 'News').dragTo(categoryRow(page, 'Later'));

  await expect(categoryNames(page)).toHaveText(['Engineering', 'Later', 'News', 'Uncategorized']);
  await expect.poll(() => savedCategories(app.db)).toEqual(['Engineering', 'Later', 'News']);
});

test('dropping a category on "Uncategorized" places it just before Uncategorized, which stays last', async ({ page, app }) => {
  await categoryRow(page, 'News').scrollIntoViewIfNeeded();
  await categoryRow(page, 'News').dragTo(feedRow(page, 'Gamma'));

  await expect(categoryNames(page)).toHaveText(['Engineering', 'Later', 'News', 'Uncategorized']);
  await expect.poll(() => savedCategories(app.db)).toEqual(['Engineering', 'Later', 'News']);
});

test('"Uncategorized" cannot be dragged', async ({ page }) => {
  await expect(categoryRow(page, 'Uncategorized')).toHaveAttribute('draggable', 'false');
  await expect(categoryRow(page, 'News')).toHaveAttribute('draggable', 'true');
});

test('dragging near the top edge of the sidebar scrolls the list up', async ({ page }) => {
  const nav = sidebar(page).locator('.nav');
  await categoryRow(page, 'News').scrollIntoViewIfNeeded();
  const before = await nav.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(0);

  await categoryRow(page, 'News').hover();
  await page.mouse.down();
  const box = await nav.boundingBox();
  // Keep moving just inside the top edge (each dragover scrolls a little)
  for (let i = 0; i < 200 && (await nav.evaluate((el) => el.scrollTop)) > 0; i++) {
    await page.mouse.move(box.x + box.width / 2 + (i % 2), box.y + 10);
  }
  expect(await nav.evaluate((el) => el.scrollTop)).toBe(0);

  await categoryRow(page, 'Engineering').hover();
  await categoryRow(page, 'Engineering').hover();
  await page.mouse.up();
  await expect(categoryNames(page)).toHaveText(['News', 'Engineering', 'Later', 'Uncategorized']);
});

test('feeds can be reordered within the same category', async ({ page, app }) => {
  await expect(feedNames(page, 'News')).toHaveText(['Alpha News', 'Beta News']);

  await feedRow(page, 'Beta News').dragTo(feedRow(page, 'Alpha News'), { targetPosition: { x: 60, y: 4 } });

  await expect(feedNames(page, 'News')).toHaveText(['Beta News', 'Alpha News']);
  await page.reload();
  await expect(feedNames(page, 'News')).toHaveText(['Beta News', 'Alpha News']);
  const row = app.db.prepare('SELECT category_id FROM feeds WHERE id = ?').get(app.ids.beta);
  expect(row.category_id).toBe(app.ids.news);
});

test('dropping a feed on another category name moves it to the end of that category', async ({ page, app }) => {
  await feedRow(page, 'Gamma').dragTo(categoryRow(page, 'Later'));

  await expect(feedNames(page, 'Later')).toHaveText(['Gamma']);
  await expect(categoryNames(page)).toHaveText(['Engineering', 'News', 'Later']);
  await expect.poll(() => app.db.prepare('SELECT category_id FROM feeds WHERE id = ?').get(app.ids.gamma).category_id).toBe(app.ids.later);
});

test('dropping a feed on a feed in another category moves it to that position in that category', async ({ page }) => {
  await feedRow(page, 'Gamma').dragTo(feedRow(page, 'Beta News'), { targetPosition: { x: 60, y: 4 } });

  await expect(feedNames(page, 'News')).toHaveText(['Alpha News', 'Gamma', 'Beta News']);
});

test('dragging a feed does not change the category order', async ({ page }) => {
  await feedRow(page, 'Alpha News').dragTo(feedRow(page, 'Eng Feed 38'), { targetPosition: { x: 60, y: 4 } });

  await expect(categoryNames(page)).toHaveText(['Engineering', 'News', 'Later', 'Uncategorized']);
  await expect(feedNames(page, 'News')).toHaveText(['Beta News']);
});

test('reordering also works from the keyboard: Alt + ↓ / ↑ moves a feed one step within its category', async ({ page, app }) => {
  const order = () => app.db.prepare('SELECT title FROM feeds WHERE category_id = ? ORDER BY position IS NULL, position, title').all(app.ids.news).map((f) => f.title);
  await expect(feedNames(page, 'News')).toHaveText(['Alpha News', 'Beta News']);

  await feedRow(page, 'Alpha News').getByRole('button').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(feedNames(page, 'News')).toHaveText(['Beta News', 'Alpha News']);
  await expect.poll(order).toEqual(['Beta News', 'Alpha News']);

  await page.keyboard.press('Alt+ArrowUp');
  await expect(feedNames(page, 'News')).toHaveText(['Alpha News', 'Beta News']);
  await expect.poll(order).toEqual(['Alpha News', 'Beta News']);

  await categoryRow(page, 'News').locator('.nav-main').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(categoryNames(page)).toHaveText(['News', 'Engineering', 'Later', 'Uncategorized']);
  await expect.poll(() => savedCategories(app.db)).toEqual(['News', 'Engineering', 'Later']);
});

test('a category is collapsed and opened with its button, stays collapsed after a reload, and still takes a feed dropped on it', async ({ page, app }) => {
  const engineering = group(page, 'Engineering');
  await expect(feedNames(page, 'Engineering')).toHaveCount(40);
  await expect(categoryRow(page, 'Later').locator('button.group-toggle')).toHaveCount(0);

  await engineering.getByRole('button', { name: 'Collapse Engineering' }).click();
  await expect(feedNames(page, 'Engineering')).toHaveCount(0);
  await expect(categoryRow(page, 'Engineering').locator('.count')).toHaveText('1');
  await expect(feedNames(page, 'News')).toHaveText(['Alpha News', 'Beta News']);

  await page.reload();
  const expand = engineering.getByRole('button', { name: 'Expand Engineering' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expect(feedNames(page, 'Engineering')).toHaveCount(0);

  await feedRow(page, 'Gamma').dragTo(categoryRow(page, 'Engineering'));
  await expect.poll(() => app.db.prepare('SELECT category_id FROM feeds WHERE id = ?').get(app.ids.gamma).category_id).toBe(app.ids.engineering);

  await expand.focus();
  await page.keyboard.press('Enter');
  await expect(feedNames(page, 'Engineering')).toHaveCount(41);
  await expect(feedNames(page, 'Engineering').last()).toHaveText('Gamma');
  expect(await page.evaluate(() => localStorage.getItem('collapsedCategories'))).toBe('[]');
});

test('the collapsed state of a category that no longer exists or has no feeds is forgotten, so that a feed put into it later is not hidden', async ({ page, app }) => {
  await page.evaluate((keys) => localStorage.setItem('collapsedCategories', JSON.stringify(keys)), ['99999', String(app.ids.later), String(app.ids.news), 'none']);
  await page.reload();

  await expect(feedNames(page, 'News')).toHaveCount(0);
  await expect(feedNames(page, 'Uncategorized')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('collapsedCategories'))).toBe(JSON.stringify([String(app.ids.news), 'none']));
});

test('the button that collapses a category is at least 24px square and does not overlap the category name', async ({ page }) => {
  const toggle = await group(page, 'News').locator('button.group-toggle').boundingBox();
  const name = await categoryRow(page, 'News').locator('.nav-main').boundingBox();
  expect(toggle.width).toBeGreaterThanOrEqual(24);
  expect(toggle.height).toBeGreaterThanOrEqual(24);
  expect(toggle.x + toggle.width).toBeLessThanOrEqual(name.x);
});

test('a collapsed category whose feed is open is marked as the open place, and a change is applied to what another tab saved', async ({ page, app }) => {
  await feedRow(page, 'Alpha News').locator('.nav-main').click();
  await expect(categoryRow(page, 'News')).not.toHaveClass(/active/);
  await page.evaluate((keys) => localStorage.setItem('collapsedCategories', JSON.stringify(keys)), [String(app.ids.engineering)]);

  await group(page, 'News').getByRole('button', { name: 'Collapse News' }).click();
  await expect(categoryRow(page, 'News')).toHaveClass(/active/);
  expect(await page.evaluate(() => localStorage.getItem('collapsedCategories'))).toBe(JSON.stringify([String(app.ids.engineering), String(app.ids.news)]));
});

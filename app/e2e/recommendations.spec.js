import { test, expect, chooseLlm, sidebar } from './fixtures.js';

const RESULT = {
  at: Date.now() - 60_000,
  based_on: 6,
  candidates: 3,
  feeds: [
    { url: 'http://127.0.0.1/suggested.xml', title: 'Suggested Blog', site_url: 'http://127.0.0.1/suggested/', icon_url: 'http://127.0.0.1/suggested/icon.png', reason: 'You often open articles about Kubernetes.', articles: [
      { title: 'Sample with a thumbnail', url: 'http://127.0.0.1/suggested/1', image_url: 'http://127.0.0.1/suggested/1.png', published_at: Date.UTC(2026, 0, 15, 12) },
      { title: 'Sample without one', url: 'http://127.0.0.1/suggested/2', image_url: null },
    ] },
    { url: 'http://127.0.0.1/alpha.xml', title: 'Alpha News', site_url: null, reason: 'Already yours.' },
  ],
};
const save = (db, result) => db.prepare("INSERT INTO settings (key, value) VALUES ('feed_recommendations', ?)").run(JSON.stringify(result));
const open = (db, n) => db.prepare("UPDATE articles SET read_at = id, read_by = 'article' WHERE id IN (SELECT id FROM articles ORDER BY id LIMIT ?)").run(n);

test('"Recommended" in the sidebar opens the saved result with the reason of each feed; "Add" opens the add dialog with the URL filled in, and a feed already subscribed shows "Added"', async ({ page, app }) => {
  save(app.db, RESULT);
  open(app.db, 5);
  await page.goto('/');
  await sidebar(page).getByRole('button', { name: 'Recommended' }).click();
  await expect(page).toHaveURL('/recommendations');
  await expect(page.getByRole('heading', { level: 1, name: 'Recommended feeds' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  await expect(page.getByText(/^Last updated: .+$/)).toBeVisible();

  const rows = page.locator('.recommendations .settings-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByRole('link', { name: 'Suggested Blog' })).toHaveAttribute('href', 'http://127.0.0.1/suggested/');
  await expect(rows.nth(0).locator('.favicon')).toHaveCount(1);
  await expect(rows.nth(0)).toContainText('You often open articles about Kubernetes.');
  const samples = page.getByRole('list', { name: 'Recent articles of "Suggested Blog"' }).getByRole('listitem');
  await expect(samples).toHaveCount(2);
  await expect(samples.nth(0).getByRole('link', { name: 'Sample with a thumbnail' })).toHaveAttribute('href', 'http://127.0.0.1/suggested/1');
  await expect(samples.nth(0).getByRole('link')).toHaveAttribute('target', '_blank');
  await expect(samples.nth(0).locator('.recommend-sample-date')).toHaveText('1/15/2026');
  await expect(samples.nth(1).locator('.recommend-sample-date')).toHaveCount(0);
  await expect(samples.nth(0)).toContainText('Image could not be loaded');
  await expect(samples.nth(1)).toContainText('No image');
  await expect(page.locator('.recommend-samples')).toHaveCount(1);
  await expect(rows.nth(1)).toContainText('Added');
  await expect(rows.nth(1).getByRole('button')).toHaveCount(0);

  await rows.nth(0).getByRole('button', { name: 'Add "Suggested Blog"' }).click();
  await expect(page.getByRole('dialog').getByLabel('Site or feed URL')).toHaveValue('http://127.0.0.1/suggested.xml');
});

test('the search button is disabled until enough articles have been opened, and nothing is searched by opening the screen', async ({ page }) => {
  await page.goto('/recommendations');
  await expect(page.getByRole('button', { name: 'Search for recommended feeds' })).toBeDisabled();
  await expect(page.getByText('You have opened 0 articles so far. At least 5 are needed.')).toBeVisible();
});

test('with no LLM model chosen, "Recommended" is not in the sidebar and the screen asks to choose a model', async ({ page, app }) => {
  chooseLlm(app.db, 'none', 'none');
  await page.goto('/recommendations');
  await expect(page.getByText('No LLM model is chosen. Choose one under "LLM model" in the settings')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Search for recommended feeds' })).toHaveCount(0);
  await expect(sidebar(page).getByRole('button', { name: 'Recommended' })).toHaveCount(0);
});

test('on a narrow screen the result fits the width', async ({ page, app }) => {
  save(app.db, RESULT);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/recommendations');
  await expect(page.locator('.recommendations .settings-row')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the number of articles to use is chosen in the General tab of settings; it starts at 50 and is saved as soon as it is chosen', async ({ page, app }) => {
  await page.goto('/settings');
  const select = page.getByLabel('Opened articles used for recommended feeds');
  await expect(select).toHaveValue('50');
  expect(await select.locator('option').allTextContents()).toEqual(['Latest 20 articles', 'Latest 50 articles', 'Latest 100 articles', 'Latest 200 articles']);
  // The app reloads the page itself after saving, and a reload of the test at the same time is aborted
  const reloaded = page.waitForEvent('load');
  await select.selectOption('100');
  await reloaded;
  await expect.poll(() => app.db.prepare("SELECT value FROM settings WHERE key = 'recommend_articles'").get()?.value).toBe('100');
  await page.reload();
  await expect(page.getByLabel('Opened articles used for recommended feeds')).toHaveValue('100');
});

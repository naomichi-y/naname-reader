import { test, expect, chooseLlm } from './fixtures.js';

const SUMMARY = 'You have been opening articles about containers. The picks cover Kubernetes and AWS Lambda.';
const save = (db, ids) =>
  db
    .prepare("INSERT INTO settings (key, value) VALUES ('article_recommendations', ?)")
    .run(JSON.stringify({ at: Date.now(), based_on: 6, candidates: 5, ids, summary: SUMMARY, language: 'fr' }));
const open = (db, n) => db.prepare("UPDATE articles SET read_at = id, read_by = 'article' WHERE id IN (SELECT id FROM articles ORDER BY id LIMIT ?)").run(n);
const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

test('Home opens with the latest articles and switches to the AI picks and back; the picks are in the saved order and each view has its URL', async ({ page, app }) => {
  save(app.db, [app.ids.k8s, app.ids.lambda]);
  await page.goto('/');
  const latest = page.getByRole('tab', { name: 'Latest', exact: true });
  const picks = page.getByRole('tab', { name: 'AI picks' });
  await expect(latest).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.tile')).toHaveCount(4);
  await shot(page, 'home-latest');

  await picks.click();
  await expect(page).toHaveURL('/recommended');
  await expect(picks).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.tile-title')).toHaveText(['Kubernetes tips', 'AWS Lambda update']);
  await expect(page.getByText(/^Last updated: .+$/)).toBeVisible();
  await expect(page.locator('.home-summary')).toHaveText(SUMMARY);
  await expect(page.locator('.home-summary')).toHaveAttribute('lang', 'fr');
  await shot(page, 'home-picks');
  await page.reload();
  await expect(page.locator('.tile')).toHaveCount(2);

  await latest.click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('.tile')).toHaveCount(4);
  await page.goBack();
  await expect(page.locator('.tile')).toHaveCount(2);
});

test('nothing is chosen by opening the AI picks; the button asks the server once and lays out the answer', async ({ page, app }) => {
  open(app.db, 5);
  let posts = 0;
  await page.route('**/api/home/recommended', async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    posts++;
    save(app.db, [app.ids.notice]);
    const saved = await page.request.get('/api/home/recommended');
    return route.fulfill({ json: await saved.json() });
  });
  await page.goto('/recommended');
  const choose = page.getByRole('button', { name: 'Choose articles' });
  await expect(choose).toBeEnabled();
  await expect(page.locator('.tile')).toHaveCount(0);
  await expect(page.locator('.home-summary')).toHaveCount(0);
  expect(posts).toBe(0);
  await choose.click();
  await expect(page.locator('.tile-title')).toHaveText(['News from Gamma']);
  await expect(page.locator('.home-summary')).toHaveText(SUMMARY);
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
  expect(posts).toBe(1);
});

test('the button is disabled until enough articles have been opened', async ({ page }) => {
  await page.goto('/recommended');
  await expect(page.getByRole('button', { name: 'Choose articles' })).toBeDisabled();
  await expect(page.getByText('You have opened 0 articles so far. At least 5 are needed.')).toBeVisible();
});

test('with no LLM model chosen, Home has no tabs, and the AI picks opened by URL ask to choose a model', async ({ page, app }) => {
  chooseLlm(app.db, 'none', 'none');
  await page.goto('/');
  await expect(page.locator('.tile')).toHaveCount(4);
  await expect(page.locator('.tabs')).toHaveCount(0);
  await shot(page, 'home-no-model');
  await page.goto('/recommended');
  await expect(page.getByText('No LLM model is chosen.')).toBeVisible();
  await expect(page.locator('.tabs')).toHaveCount(0);
  await shot(page, 'home-picks-no-model');
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('.tile')).toHaveCount(4);
});

test('on a narrow screen the AI picks fit the width', async ({ page, app }) => {
  save(app.db, [app.ids.k8s, app.ids.lambda]);
  app.db.exec("INSERT INTO settings (key, value) VALUES ('display_language', 'ja') ON CONFLICT (key) DO UPDATE SET value = 'ja'");
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/recommended');
  await expect(page.locator('.tile')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole('tab', { name: 'AI のおすすめ' })).toBeInViewport({ ratio: 1 });
  await shot(page, 'home-picks-narrow');
});

test('until the settings arrive, the tabs are not shown but keep their place, so the tiles do not move', async ({ page }) => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/settings', async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto('/');
  const picks = page.getByRole('tab', { name: 'AI picks' });
  await expect(page.locator('.tile')).toHaveCount(4);
  await expect(picks).toHaveCount(0);
  const top = async () => (await page.locator('.home-body').boundingBox()).y;
  const before = await top();
  release();
  await expect(picks).toBeVisible();
  expect(await top()).toBe(before);
  await picks.click();
  await expect(page).toHaveURL('/recommended');
});

for (const path of ['/recommended', '/recommendations']) {
  test(`until the settings arrive, ${path} shows that it is loading, not that no LLM model is chosen`, async ({ page }) => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route('**/api/settings', async (route) => {
      await held;
      await route.fallback();
    });
    const loaded = page.waitForResponse((r) => /\/api\/(home\/recommended|recommendations)$/.test(r.url()));
    await page.goto(path);
    await loaded;
    await expect(page.locator('.page').getByText('Loading…')).toBeVisible();
    await expect(page.getByText('No LLM model is chosen.')).toHaveCount(0);
    release();
    await expect(page.getByText('You have opened 0 articles so far.')).toBeVisible();
  });
}

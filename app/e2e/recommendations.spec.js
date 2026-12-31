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

test('"Recommended feeds" in the sidebar opens the saved result with the reason of each feed; "Add" opens the add dialog with the URL filled in, and a feed already subscribed shows "Added"', async ({ page, app }) => {
  save(app.db, RESULT);
  open(app.db, 5);
  await page.goto('/');
  await sidebar(page).getByRole('button', { name: 'Recommended feeds' }).click();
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

test('with no LLM model chosen, "Recommended feeds" is not in the sidebar and the screen asks to choose a model', async ({ page, app }) => {
  chooseLlm(app.db, 'none', 'none');
  await page.goto('/recommendations');
  await expect(page.getByText('No LLM model is chosen. Choose one under "LLM model" in the settings')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Search for recommended feeds' })).toHaveCount(0);
  await expect(sidebar(page).getByRole('button', { name: 'Recommended feeds' })).toHaveCount(0);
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

test('a late response from before a feed was added does not turn "Added" back into "Add"', async ({ page, app }) => {
  save(app.db, RESULT);
  open(app.db, 5);
  const answer = (subscribed) => ({ ...RESULT, hidden: [], opened: 5, min_opened: 5, running: false, feeds: [{ ...RESULT.feeds[0], subscribed }] });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let added = 0;
  const loads = [0, 0, 0];
  await page.route('**/api/recommendations', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const after = added;
    loads[after] += 1;
    // What was asked for after the first feed was added is answered last
    if (after === 1) await held;
    await route.fulfill({ json: answer(after === 2) });
  });
  await page.route('**/api/feeds', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    added += 1;
    app.db.prepare('INSERT INTO feeds (url, title, created_at) VALUES (?, ?, 0)').run(`http://127.0.0.1/added-${added}.xml`, `Added ${added}`);
    await route.fulfill({ status: 201, json: { feed: { id: 0, title: `Added ${added}` }, added: 0 } });
  });
  await page.goto('/recommendations');
  const row = page.locator('.recommendations .settings-row');
  const addButton = row.getByRole('button', { name: 'Add "Suggested Blog"' });
  for (const count of [1, 2]) {
    await addButton.click();
    await page.getByRole('dialog').getByLabel('Site or feed URL').press('Enter');
    await expect.poll(() => loads[count]).toBeGreaterThan(0);
  }
  await expect(row).toContainText('Added');
  const late = page.waitForResponse((res) => res.url().endsWith('/api/recommendations'));
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(addButton).toHaveCount(0);
  await expect(row).toContainText('Added');
});

test('a late response of the wait for a running search does not turn "Added" back into "Add"', async ({ page, app }) => {
  save(app.db, RESULT);
  open(app.db, 5);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let hold = false;
  let waiting = 0;
  let added = false;
  await page.route('**/api/recommendations', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const subscribed = added;
    const late = hold && !added;
    if (late) {
      waiting += 1;
      await held;
    }
    await route.fulfill({ json: { ...RESULT, hidden: [], opened: 5, min_opened: 5, running: !subscribed && !late, feeds: [{ ...RESULT.feeds[0], subscribed }] } });
  });
  await page.route('**/api/feeds', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    added = true;
    app.db.prepare("INSERT INTO feeds (url, title, created_at) VALUES ('http://127.0.0.1/added.xml', 'Added', 0)").run();
    await route.fulfill({ status: 201, json: { feed: { id: 0, title: 'Added' }, added: 0 } });
  });
  await page.goto('/recommendations');
  const row = page.locator('.recommendations .settings-row');
  const addButton = row.getByRole('button', { name: 'Add "Suggested Blog"' });
  await expect(addButton).toBeVisible();
  await page.waitForLoadState('networkidle');
  hold = true;
  await expect.poll(() => waiting).toBeGreaterThan(0);
  await addButton.click();
  await page.getByRole('dialog').getByLabel('Site or feed URL').press('Enter');
  await expect(row).toContainText('Added');
  const late = page.waitForResponse((res) => res.url().endsWith('/api/recommendations'));
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(addButton).toHaveCount(0);
});

test('"Hide" moves a feed to the hidden feeds, where it stays after a reload; "Show again" brings it back', async ({ page, app }) => {
  save(app.db, { ...RESULT, feeds: RESULT.feeds.slice(0, 1) });
  open(app.db, 5);
  await page.goto('/recommendations');
  const hidden = page.locator('.recommend-hidden');
  await expect(page.getByRole('button', { name: 'Hide "Suggested Blog"' })).toBeVisible();
  await expect(hidden).toHaveCount(0);

  await page.getByRole('button', { name: 'Hide "Suggested Blog"' }).click();
  await expect(page.locator('.recommend-feed')).toHaveCount(0);
  await expect(page.getByText('All of the feeds found are hidden.')).toBeVisible();
  await page.reload();
  await expect(page.locator('.recommend-feed')).toHaveCount(0);

  await hidden.getByText('Hidden feeds (1)').click();
  await expect(hidden.getByRole('link', { name: 'Suggested Blog' })).toBeVisible();
  await hidden.getByRole('button', { name: 'Show "Suggested Blog" again' }).click();
  await expect(page.locator('.recommend-feed')).toHaveCount(1);
  await expect(hidden).toHaveCount(0);
});

test('on a narrow screen the hidden feeds fit the width', async ({ page, app }) => {
  save(app.db, RESULT);
  app.db.prepare("INSERT INTO hidden_feeds (url, title, hidden_at) VALUES (?, 'A hidden feed with a rather long name', 1)").run(`http://127.0.0.1/${'long-path/'.repeat(20)}feed.xml`);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/recommendations');
  await page.getByText('Hidden feeds (1)').click();
  await expect(page.getByRole('button', { name: /^Show "A hidden feed/ })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('hiding a feed that a newer search replaced shows the reason and loads the newer result', async ({ page, app }) => {
  save(app.db, { ...RESULT, feeds: RESULT.feeds.slice(0, 1) });
  open(app.db, 5);
  await page.route('**/api/recommendations/hidden', async (route) => {
    app.db.prepare("UPDATE settings SET value = ? WHERE key = 'feed_recommendations'").run(JSON.stringify({ ...RESULT, feeds: [{ ...RESULT.feeds[0], url: 'http://127.0.0.1/newer.xml', title: 'Newer Blog' }] }));
    await route.continue();
  });
  await page.goto('/recommendations');
  await page.getByRole('button', { name: 'Hide "Suggested Blog"' }).click();
  await expect(page.getByText(/no longer among the recommended feeds/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide "Newer Blog"' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide "Suggested Blog"' })).toHaveCount(0);
});

test('with the keyboard, the focus moves on to the next feed after "Hide" and "Show again", and stays on the page when none is left', async ({ page, app }) => {
  const feed = (n) => ({ ...RESULT.feeds[0], url: `http://127.0.0.1/${n}.xml`, title: `Blog ${n}`, articles: [] });
  save(app.db, { ...RESULT, feeds: [1, 2, 3].map(feed) });
  open(app.db, 5);
  await page.goto('/recommendations');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Hide "Blog 2"').focus();
  await page.keyboard.press('Enter');
  await expect(button('Hide "Blog 3"')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Hide "Blog 1"')).toBeFocused();
  await page.keyboard.press('Enter');
  const summary = page.locator('.recommend-hidden summary');
  await expect(summary).toBeFocused();

  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  for (let left = 2; left >= 0; left--) {
    await page.locator('.recommend-hidden button').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.recommend-hidden button')).toHaveCount(left);
    await expect(left ? page.locator('.recommend-hidden button').first() : page.locator('.recommendations .page-body')).toBeFocused();
  }
});

test('the answer of a search that was made before a feed was hidden does not bring the feed back', async ({ page, app }) => {
  save(app.db, { ...RESULT, feeds: RESULT.feeds.slice(0, 1) });
  open(app.db, 5);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/recommendations', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    await route.fulfill({ json: { ...RESULT, hidden: [], all_hidden: false, opened: 5, min_opened: 5, running: false, feeds: [{ ...RESULT.feeds[0], subscribed: false }] } });
  });
  await page.goto('/recommendations');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('button', { name: 'Hide "Suggested Blog"' }).click();
  await expect(page.getByText('Hidden feeds (1)')).toBeVisible();
  release();
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
  await expect(page.locator('.recommend-feed')).toHaveCount(0);
  await expect(page.getByText('Hidden feeds (1)')).toBeVisible();
});

test('with the keyboard, hiding the second of two feeds of one site, which removes both, moves the focus to the feed after them', async ({ page, app }) => {
  const feed = (path, title, site) => ({ ...RESULT.feeds[0], url: `http://127.0.0.1/${path}.xml`, title, site_url: `http://127.0.0.1/${site}/`, articles: [] });
  save(app.db, { ...RESULT, feeds: [feed('a-rss', 'Blog A', 'a'), feed('a-atom', 'Blog A', 'a'), feed('b', 'Blog B', 'b'), feed('c', 'Blog C', 'c')] });
  open(app.db, 5);
  await page.goto('/recommendations');
  await page.getByRole('button', { name: 'Hide "Blog A"' }).nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.recommend-feed')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Hide "Blog B"' })).toBeFocused();
});

test('after "Hide" failed, a later search that drops the feed does not move the focus to another feed', async ({ page, app }) => {
  const feed = (n) => ({ ...RESULT.feeds[0], url: `http://127.0.0.1/${n}.xml`, title: `Blog ${n}`, articles: [] });
  save(app.db, { ...RESULT, feeds: [1, 2].map(feed) });
  open(app.db, 5);
  await page.route('**/api/recommendations/hidden', (route) => route.abort());
  await page.route('**/api/recommendations', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fulfill({ json: { ...RESULT, hidden: [], all_hidden: false, opened: 5, min_opened: 5, running: false, feeds: [{ ...feed(2), subscribed: false }] } });
  });
  await page.goto('/recommendations');
  const failed = page.waitForEvent('requestfailed');
  await page.getByRole('button', { name: 'Hide "Blog 1"' }).focus();
  await page.keyboard.press('Enter');
  await failed;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('.recommend-feed')).toHaveCount(1);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('button', { name: 'Hide "Blog 2"' })).not.toBeFocused();
});

test('hiding a feed with the mouse does not move the focus, which would scroll the page', async ({ page, app }) => {
  save(app.db, { ...RESULT, feeds: [1, 2].map((n) => ({ ...RESULT.feeds[0], url: `http://127.0.0.1/${n}.xml`, title: `Blog ${n}`, articles: [] })) });
  open(app.db, 5);
  await page.goto('/recommendations');
  await page.getByRole('button', { name: 'Hide "Blog 1"' }).click();
  await expect(page.locator('.recommend-feed')).toHaveCount(1);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('button', { name: 'Hide "Blog 2"' })).not.toBeFocused();
});

test('the result of a search is shown even when the reload after it fails', async ({ page, app }) => {
  save(app.db, { ...RESULT, feeds: RESULT.feeds.slice(0, 1) });
  open(app.db, 5);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let offline = false;
  await page.route('**/api/recommendations', async (route) => {
    if (route.request().method() !== 'POST') return offline ? route.abort() : route.fallback();
    await held;
    offline = true;
    await route.fulfill({ json: { ...RESULT, hidden: [], all_hidden: false, opened: 5, min_opened: 5, running: false, feeds: [{ ...RESULT.feeds[0], url: 'http://127.0.0.1/newer.xml', title: 'Newer Blog', subscribed: false }] } });
  });
  await page.goto('/recommendations');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('button', { name: 'Hide "Suggested Blog"' }).click();
  await expect(page.getByText('Hidden feeds (1)')).toBeVisible();
  release();
  await expect(page.getByRole('button', { name: 'Hide "Newer Blog"' })).toBeVisible();
});

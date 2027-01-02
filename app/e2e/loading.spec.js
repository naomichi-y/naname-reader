import { test, expect } from './fixtures.js';

// Holds the answer of an API until release() is called
async function hold(page, url) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await held;
    await route.fallback();
  });
  return release;
}

// Records every text that is drawn, also for a single frame. A hidden text is left out
const watch = (page) =>
  page.addInitScript(() => {
    window.drawn = new Set();
    const record = () => {
      for (const el of document.querySelectorAll('.empty, .hint, .chat-status, h1')) {
        if (getComputedStyle(el).visibility === 'visible') window.drawn.add(el.textContent);
      }
      requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
const drawn = (page) => page.evaluate(() => [...window.drawn]);

const SIDEBAR_HINT = /Feeds you add with/;
const FEEDS = /\/api\/feeds$/;

test('the sidebar and the feed settings do not say that there is no feed before the feeds arrive', async ({ page }) => {
  const release = await hold(page, FEEDS);
  await page.goto('/settings/feeds');
  await expect(page.locator('.page').getByText('Loading…')).toBeVisible();
  await expect(page.getByText('No feeds yet.')).toHaveCount(0);
  await expect(page.getByText(SIDEBAR_HINT)).toHaveCount(0);
  release();
  await expect(page.locator('.sidebar').getByText('Alpha News')).toBeVisible();
});

test('without any feed, the sidebar and the feed settings say so', async ({ page, app }) => {
  app.db.exec('DELETE FROM articles; DELETE FROM feeds; DELETE FROM categories');
  await page.goto('/settings/feeds');
  await expect(page.getByText(SIDEBAR_HINT)).toBeVisible();
  await expect(page.getByText('No feeds yet.')).toBeVisible();
});

test('the heading of a feed and of a category shows no other name before the feeds arrive', async ({ page, app }) => {
  await watch(page);
  for (const [path, name, wrong] of [
    [`/feeds/${app.ids.alpha}`, 'Alpha News', 'Feeds'],
    [`/categories/${app.ids.news}`, 'News', 'Uncategorized'],
  ]) {
    const release = await hold(page, FEEDS);
    await page.goto(path);
    await expect(page.locator('.list .item').first()).toBeVisible();
    release();
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
    expect(await drawn(page)).not.toContain(wrong);
  }
});

test('a list that is opened is not called empty before its articles arrive', async ({ page }) => {
  await watch(page);
  await page.goto('/');
  await expect(page.locator('.tile').first()).toBeVisible();
  const release = await hold(page, /\/api\/articles\?/);
  const sent = page.waitForRequest(/\/api\/articles\?/);
  await page.locator('.sidebar').getByRole('button', { name: /^All articles/ }).click();
  await sent;
  release();
  await expect(page.locator('.list .item').first()).toBeVisible();
  expect((await drawn(page)).filter((text) => /^No /.test(text))).toEqual([]);
});

test('an empty list waits for the feeds, which decide what it says', async ({ page, app }) => {
  app.db.exec('UPDATE articles SET read_at = 1');
  await watch(page);
  const release = await hold(page, FEEDS);
  const listed = page.waitForResponse(/\/api\/articles\?/);
  await page.goto('/all');
  await listed;
  release();
  await expect(page.getByText('No unread articles.')).toBeVisible();
  await expect.poll(async () => (await drawn(page)).filter((text) => /^No /.test(text))).toEqual(['No unread articles.']);
});

test('the URL of an article does not ask to select one before the article arrives', async ({ page, app }) => {
  await watch(page);
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await expect(page.getByText('Body of AWS Lambda update.')).toBeVisible();
  expect(await drawn(page)).not.toContain('Select an article to preview it here.');
});

test('until the settings arrive, the row "Recommended feeds" is not shown but keeps its place', async ({ page }) => {
  const release = await hold(page, '**/api/settings');
  await page.goto('/');
  const category = page.locator('.sidebar').getByText('Engineering', { exact: true });
  await expect(category).toBeVisible();
  const row = page.locator('.sidebar').getByRole('button', { name: 'Recommended feeds' });
  await expect(row).toHaveCount(0);
  const before = (await category.boundingBox()).y;
  release();
  await expect(row).toBeVisible();
  expect((await category.boundingBox()).y).toBe(before);
});

test('"Loading…" stays hidden at first, so that a short load does not flash it', async ({ page }) => {
  const release = await hold(page, /\/api\/home/);
  await page.goto('/');
  const loading = page.locator('.page .loading');
  await expect(loading).toBeAttached();
  const { delay, from } = await loading.evaluate((el) => {
    const [animation] = el.getAnimations();
    animation.currentTime = 0;
    animation.pause();
    return { delay: animation.effect.getTiming().delay, from: getComputedStyle(el).visibility };
  });
  expect({ delay, from }).toEqual({ delay: 300, from: 'hidden' });
  await loading.evaluate((el) => el.getAnimations()[0].play());
  await expect(loading).toBeVisible();
  release();
  await expect(page.locator('.tile').first()).toBeVisible();
});

test('Back leads to the list after the URL of an article was opened directly', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await expect(page.getByText('Body of AWS Lambda update.')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`/feeds/${app.ids.alpha}`);
  await expect(page.getByText('Select an article to preview it here.')).toBeVisible();
});

test('empty bookmarks say so without waiting for the feeds', async ({ page }) => {
  const release = await hold(page, FEEDS);
  await page.goto('/bookmarks');
  await expect(page.getByText(/^No bookmarked articles/)).toBeVisible();
  release();
});

test('a list that could not be loaded is not called empty', async ({ page }) => {
  await page.route(/\/api\/articles\?/, (route) => route.fulfill({ status: 500, json: { error: 'Out of order' } }));
  await page.goto('/feeds');
  await expect(page.getByText('Out of order')).toBeVisible();
  await expect(page.locator('.sidebar').getByText('Alpha News')).toBeVisible();
  await expect(page.getByText('No unread articles.')).toHaveCount(0);
});

test('"Mark all read" cannot be pressed before the name it asks about is known', async ({ page, app }) => {
  const release = await hold(page, FEEDS);
  await page.goto(`/categories/${app.ids.news}`);
  await expect(page.locator('.list .item').first()).toBeVisible();
  const button = page.getByRole('button', { name: 'Mark all read' });
  await expect(button).toBeDisabled();
  release();
  await expect(button).toBeEnabled();
});

test('a list that could not be loaded is loaded again when a refresh of the feeds ends', async ({ page, app }) => {
  app.db.exec('UPDATE articles SET read_at = 1');
  let failing = true;
  let refreshing = true;
  await page.route(/\/api\/articles\?/, (route) => (failing ? route.fulfill({ status: 500, json: { error: 'Out of order' } }) : route.fallback()));
  await page.route(FEEDS, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), refreshing } });
  });
  await page.goto('/feeds');
  await expect(page.getByText('Out of order')).toBeVisible();
  failing = false;
  refreshing = false;
  await expect(page.getByText('No unread articles.')).toBeVisible();
  await expect(page.getByText('Out of order')).toHaveCount(0);
});

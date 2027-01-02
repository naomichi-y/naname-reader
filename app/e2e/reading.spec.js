import { test, expect, sidebar, categoryRow, feedRow } from './fixtures.js';

const items = (page) => page.locator('.list .item .item-title');

test('redirects to login when not logged in', async ({ playwright, app }) => {
  const request = await playwright.request.newContext();
  const res = await request.get(`${app.url}/feeds`, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toBe('/auth/login?next=%2Ffeeds');
  await request.dispose();
});

test('a page that the browser brings back after logout goes to the login page at once', async ({ page, context }) => {
  await page.goto('/feeds');
  await expect(items(page).first()).toBeVisible();
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page).toHaveURL(/\/auth\/login\?next=%2Ffeeds$/);
});

test('a search for only dots is opened again after logging in when the session has ended', async ({ page, context }) => {
  await page.goto('/search?q=..');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page).toHaveURL(/\/auth\/login\?next=%2Fsearch%3Fq%3D\.\.$/);
});

test('home shows recent articles as tiles', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.tile .tile-title').first()).toHaveText('AWS Lambda update');
  await expect(page.locator('.tile .tile-title')).toHaveText(['AWS Lambda update', 'Budget plan for next year', 'Weekend weather', 'Kubernetes tips']);
  await expect(page.locator('.list-head h1')).toHaveText('Home');
});

test('the period of articles shown on Home is chosen in the General tab of settings; it starts at 1 day and applies when Home is opened next', async ({ page }) => {
  await page.goto('/settings');
  const select = page.getByLabel('Articles shown on Home');
  await expect(select).toHaveValue('1');
  await expect(select.locator('option')).toHaveText(['Last 1 day', 'Last 2 days', 'Last 3 days', 'Last 7 days']);
  await select.selectOption({ label: 'Last 7 days' });
  await expect(select).toHaveValue('7');
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/home-days.png`, fullPage: true });

  await page.getByRole('link', { name: 'Naname Reader (back to Home)' }).click();
  await expect(page.locator('.tile .tile-title')).toHaveText(['AWS Lambda update', 'Budget plan for next year', 'Weekend weather', 'Kubernetes tips', 'News from Gamma', 'Last week in review']);
  await expect(page.locator('.list-head h1')).toHaveText('Home');
});

test('the categories shown on Home are chosen in the General tab of settings; all are checked at first, and an unchecked one is left out of Home only', async ({ page }) => {
  await page.goto('/settings');
  const group = page.getByRole('group', { name: 'Categories shown on Home' });
  await expect(group.getByRole('checkbox')).toHaveCount(4);
  for (const name of ['Engineering', 'News', 'Later', 'Uncategorized']) await expect(group.getByLabel(name)).toBeChecked();
  const left = async (locator) => Math.round((await locator.boundingBox()).x);
  expect(await left(group)).toBe(await left(page.getByRole('heading', { name: 'Categories', exact: true })));

  await group.getByLabel('News').uncheck();
  await expect(group.getByLabel('News')).not.toBeChecked();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/home-categories.png`, fullPage: true });
  await page.getByRole('link', { name: 'Naname Reader (back to Home)' }).click();
  await expect(page.locator('.tile .tile-title')).toHaveText(['Kubernetes tips']);

  await page.goto('/settings');
  await expect(group.getByLabel('News')).not.toBeChecked();
  await group.getByLabel('News').check();
  await group.getByLabel('Engineering').focus();
  await page.keyboard.press('Space');
  await expect(group.getByLabel('Engineering')).not.toBeChecked();
  await page.getByRole('link', { name: 'Naname Reader (back to Home)' }).click();
  await expect(page.locator('.tile .tile-title')).toHaveText(['AWS Lambda update', 'Budget plan for next year', 'Weekend weather']);
});

test('selecting a category lists its unread articles newest first and changes the URL', async ({ page, app }) => {
  await page.goto('/');
  await categoryRow(page, 'News').locator('.nav-main').click();

  await expect(page).toHaveURL(`/categories/${app.ids.news}`);
  await expect(page.locator('.list h1')).toHaveText('News');
  await expect(items(page)).toHaveText(['AWS Lambda update', 'Budget plan for next year', 'Weekend weather']);
});

test('selecting a feed lists only the articles of that feed', async ({ page, app }) => {
  await page.goto('/');
  await feedRow(page, 'Beta News').locator('.nav-main').click();

  await expect(page).toHaveURL(`/feeds/${app.ids.beta}`);
  await expect(items(page)).toHaveText(['Weekend weather']);
});

test('opening an article shows the preview, marks it read and lowers the unread count; the same article opens after a reload', async ({ page, app }) => {
  await page.goto(`/categories/${app.ids.news}`);
  await expect(feedRow(page, 'Alpha News').locator('.count')).toHaveText('2');

  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();

  await expect(page).toHaveURL(`/categories/${app.ids.news}/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1').first()).toHaveText('AWS Lambda update');
  await expect(page.locator('.preview')).toContainText('Body of AWS Lambda update.');
  await expect(feedRow(page, 'Alpha News').locator('.count')).toHaveText('1');
  await expect(page.locator('.list .item', { hasText: 'AWS Lambda update' })).toHaveClass(/read/);

  await page.reload();
  await expect(page.locator('.preview h1').first()).toHaveText('AWS Lambda update');
});

test('unchecking "unread only" also lists read articles', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  await expect(items(page)).toHaveText(['AWS Lambda update', 'Budget plan for next year']);

  await page.getByLabel('Unread only').uncheck();

  await expect(items(page)).toHaveText(['AWS Lambda update', 'Budget plan for next year', 'Last week in review']);
});

test('"mark all as read" asks for confirmation and marks only the displayed scope as read', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  await expect(items(page)).toHaveCount(2);
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Mark all articles in "Alpha News" as read?');
    dialog.accept();
  });

  await page.getByRole('button', { name: 'Mark all read' }).click();

  await expect(page.locator('.list .empty')).toHaveText('No unread articles.');
  await expect(feedRow(page, 'Alpha News').locator('.count')).toHaveCount(0);
  await expect(feedRow(page, 'Beta News').locator('.count')).toHaveText('1');
});

test('a bookmarked article appears under "Bookmarks" and disappears when the bookmark is removed', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.budget}`);
  await page.getByRole('button', { name: 'Add bookmark' }).click();
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();

  await sidebar(page).getByRole('button', { name: /^Bookmarks/ }).click();
  await expect(page).toHaveURL('/bookmarks');
  await expect(items(page)).toHaveText(['Budget plan for next year']);

  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await page.getByRole('button', { name: 'Remove bookmark' }).click();
  await page.goto('/bookmarks');
  await expect(page.locator('.list .empty')).toContainText('No bookmarked articles.');
});

test('"Recently read" lists the opened articles, the last one read first, and an article opened again moves to the top', async ({ page, app }) => {
  await page.goto('/history');
  await expect(page.locator('.list .empty')).toHaveText('No articles read yet. An article you open is listed here, the last one read first.');

  await page.goto(`/feeds/${app.ids.alpha}`);
  for (const title of ['Budget plan for next year', 'AWS Lambda update']) {
    const marked = page.waitForResponse((res) => /\/api\/articles\/\d+\/read$/.test(res.url()));
    await page.locator('.list .item', { hasText: title }).click();
    await marked;
  }

  await sidebar(page).getByRole('button', { name: 'Recently read' }).click();
  await expect(page).toHaveURL('/history');
  await expect(page.getByRole('heading', { level: 1, name: 'Recently read' })).toBeVisible();
  await expect(items(page)).toHaveText(['AWS Lambda update', 'Budget plan for next year']);
  await expect(page.locator('.list .item .item-meta').first()).toContainText('Read just now');
  await expect(page.getByRole('button', { name: 'Mark all read' })).toHaveCount(0);
  await expect(page.getByText('Unread only')).toHaveCount(0);

  const opened = page.waitForResponse((res) => /\/api\/articles\/\d+\/read$/.test(res.url()));
  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await expect(page).toHaveURL(`/history/articles/${app.ids.budget}`);
  await opened;
  await expect(items(page)).toHaveText(['AWS Lambda update', 'Budget plan for next year']);
  await expect(feedRow(page, 'Alpha News').locator('.count')).toHaveCount(0);
  await page.reload();
  await expect(items(page)).toHaveText(['Budget plan for next year', 'AWS Lambda update']);
});

test('"Recently read" in Japanese: the empty state, and a time of reading that is natural also for a day that has a word of its own', async ({ page, app }) => {
  app.db.exec("INSERT INTO settings (key, value) VALUES ('display_language', 'ja') ON CONFLICT (key) DO UPDATE SET value = 'ja'");
  await page.goto('/history');
  await expect(page.locator('.list .empty')).toHaveText('まだ読んだ記事はありません。開いた記事が、最後に読んだものから順にここに並びます。');

  const read = app.db.prepare("UPDATE articles SET read_at = ?, read_by = 'article' WHERE id = ?");
  read.run(Date.now(), app.ids.lambda);
  read.run(Date.now() - 24 * 60 * 60 * 1000, app.ids.budget);

  await page.goto('/history');
  await expect(page.locator('.list .item .item-meta span:last-child')).toHaveText(['閲覧: たった今', '閲覧: 昨日']);
});

test('an article that is already read can be marked as unread while the time of opening it is still being recorded, and a failure to record it is not reported', async ({ page, app }) => {
  let failing = false;
  let answered = 0;
  await page.route('**/api/articles/*/read', async (route) => {
    if (failing) return route.fulfill({ status: 500, json: { error: 'Could not save' } });
    if (route.request().postDataJSON().read) await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fallback();
  });
  page.on('response', (res) => {
    if (/\/api\/articles\/\d+\/read$/.test(res.url())) answered++;
  });
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.old}`);
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await page.keyboard.press('m');
  await expect(page.locator('.preview').getByRole('button', { name: 'Mark as read' })).toBeVisible();
  await expect.poll(() => answered).toBe(2);
  expect(app.db.prepare('SELECT read_at FROM articles WHERE id = ?').get(app.ids.old).read_at).toBeNull();

  app.db.prepare("UPDATE articles SET read_at = ?, read_by = 'article' WHERE id = ?").run(Date.now(), app.ids.old);
  failing = true;
  const refused = page.waitForResponse((res) => /\/api\/articles\/\d+\/read$/.test(res.url()) && res.status() === 500);
  await page.reload();
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await refused;
  await page.waitForTimeout(200);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an article marked as unread stays unread when it was opened twice before and the first opening is recorded late, and when it is opened again while the toggle is on its way', async ({ page, app }) => {
  const readAt = () => app.db.prepare('SELECT read_at FROM articles WHERE id = ?').get(app.ids.old).read_at;
  const row = page.locator('.list .item', { hasText: 'Last week in review' });
  const unread = page.locator('.preview').getByRole('button', { name: 'Mark as read' });
  let slow = (body, n) => body.read && n === 1;
  let asked = 0;
  let answered = 0;
  await page.route('**/api/articles/*/read', async (route) => {
    if (slow(route.request().postDataJSON(), ++asked)) await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fallback();
  });
  page.on('response', (res) => {
    if (/\/api\/articles\/\d+\/read$/.test(res.url())) answered++;
  });
  await page.addInitScript(() => localStorage.setItem('unreadOnly', '0'));
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.old}`);
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await row.click();
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await page.keyboard.press('m');
  await expect(unread).toBeVisible();
  await expect.poll(() => answered).toBe(3);
  expect(readAt()).toBeNull();

  app.db.prepare("UPDATE articles SET read_at = ?, read_by = 'article' WHERE id = ?").run(Date.now(), app.ids.old);
  slow = (body) => !body.read;
  await page.reload();
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await expect.poll(() => answered).toBe(4);
  await page.keyboard.press('m');
  await row.click();
  await expect(unread).toBeVisible();
  await expect.poll(() => answered).toBe(6);
  expect(readAt()).toBeNull();
});

test('an article marked as unread stays unread when it is opened again and loaded as it was before that: the preview shows it as read and the list as unread, and marking it as unread there does not count it twice', async ({ page, app }) => {
  let stale = false;
  let recorded = 0;
  await page.route(`**/api/articles/${app.ids.old}`, async (route) => {
    if (!stale) return route.fallback();
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fulfill({ response });
  });
  await page.route('**/api/articles/*/read', async (route) => {
    if (!route.request().postDataJSON().read) await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fallback();
  });
  page.on('response', (res) => {
    if (/\/api\/articles\/\d+\/read$/.test(res.url()) && res.request().postDataJSON().read) recorded++;
  });
  await page.addInitScript(() => localStorage.setItem('unreadOnly', '0'));
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.old}`);
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await expect.poll(() => recorded).toBe(1);

  stale = true;
  await page.keyboard.press('m');
  await page.locator('.list .item', { hasText: 'Last week in review' }).click();
  await expect(page.locator('.preview h1')).toHaveText('Last week in review');
  await expect.poll(() => recorded).toBe(2);
  await expect(page.locator('.preview').getByRole('button', { name: 'Mark as unread' })).toBeVisible();
  await expect(page.locator('.list .item', { hasText: 'Last week in review' })).not.toHaveClass(/\bread\b/);
  expect(app.db.prepare('SELECT read_at FROM articles WHERE id = ?').get(app.ids.old).read_at).toBeNull();
  await expect(feedRow(page, 'Alpha News').locator('.count')).toHaveText('3');

  await page.keyboard.press('m');
  await expect(page.locator('.preview').getByRole('button', { name: 'Mark as read' })).toBeVisible();
  await expect(feedRow(page, 'Alpha News').locator('.count')).toHaveText('3');
});

test('marking as read an article that was read elsewhere since the counts were loaded loads the unread counts again', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  const count = feedRow(page, 'Alpha News').locator('.count');
  const before = Number(await count.textContent());
  const title = await items(page).first().textContent();
  await items(page).first().click();
  await expect(count).toHaveText(String(before - 1));
  await page.keyboard.press('m');
  await expect(count).toHaveText(String(before));
  app.db.prepare("UPDATE articles SET read_at = ?, read_by = 'article' WHERE title = ?").run(Date.now(), title);

  await page.keyboard.press('m');
  await expect(page.locator('.preview').getByRole('button', { name: 'Mark as unread' })).toBeVisible();
  await expect(count).toHaveText(String(before - 1));
});

test('the read state and the bookmark shown are kept when the full text arrives with the state the article had before they were changed', async ({ page, app }) => {
  const preview = page.locator('.preview');
  app.db.prepare("UPDATE articles SET url = 'http://127.0.0.1/a', full_html = NULL WHERE id = ?").run(app.ids.old);
  let loaded;
  let release;
  const toggled = new Promise((resolve) => (release = resolve));
  await page.route(`**/api/articles/${app.ids.old}`, async (route) => {
    const response = await route.fetch();
    loaded = (await response.json()).article;
    await route.fulfill({ response });
  });
  await page.route('**/api/articles/*/fulltext', async (route) => {
    await toggled;
    await route.fulfill({ json: { article: { ...loaded, full_html: '<p>The full text of the week</p>' } } });
  });
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.old}`);
  await expect(preview.locator('h1')).toHaveText('Last week in review');
  await page.keyboard.press('m');
  await expect(preview.getByRole('button', { name: 'Mark as read' })).toBeVisible();
  await page.keyboard.press('b');
  await expect(preview.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
  release();
  await expect(preview).toContainText('The full text of the week');
  await expect(preview.getByRole('button', { name: 'Mark as read' })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
});

test('"Remove all" on the Bookmarks screen asks for confirmation and removes every bookmark; it is disabled when there are none', async ({ page, app }) => {
  await page.goto('/bookmarks');
  await expect(page.getByRole('button', { name: 'Remove all' })).toBeDisabled();

  app.db.prepare('UPDATE articles SET bookmarked_at = ? WHERE id IN (?, ?)').run(Date.now(), app.ids.budget, app.ids.weather);
  await page.goto(`/bookmarks/articles/${app.ids.budget}`);
  await expect(items(page)).toHaveCount(2);

  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Remove all' }).click();
  await expect(items(page)).toHaveCount(2);

  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Remove all bookmarks (2)?');
    dialog.accept();
  });
  await page.getByRole('button', { name: 'Remove all' }).click();
  await expect(page.locator('.list .empty')).toContainText('No bookmarked articles.');
  await expect(page).toHaveURL('/bookmarks');
  await expect(page.locator('.preview h1')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove all' })).toBeDisabled();
  const kept = app.db.prepare('SELECT COUNT(*) AS n FROM articles WHERE id IN (?, ?) AND bookmarked_at IS NULL').get(app.ids.budget, app.ids.weather);
  expect(kept.n).toBe(2);
});

test('searching from the sidebar opens the search results page with the matching articles', async ({ page }) => {
  await page.goto('/');
  const input = sidebar(page).getByRole('searchbox');
  await input.fill('Lambda');
  await input.press('Enter');

  await expect(page).toHaveURL('/search/Lambda');
  await expect(page.locator('.tile .tile-title')).toHaveText(['AWS Lambda update']);
  await expect(page.getByRole('searchbox')).toHaveCount(1);
  await expect(input).toHaveValue('Lambda');
});

test('clicking a home tile opens the full-text modal in place, and closing it marks the tile as read', async ({ page, context, app }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  app.db.prepare('UPDATE articles SET url = ? WHERE title = ?').run('http://127.0.0.1/lambda', 'AWS Lambda update');
  await page.goto('/');
  const tile = page.locator('.tile', { hasText: 'AWS Lambda update' });
  await expect(tile).not.toHaveClass(/read/);
  await tile.click();

  const reader = page.locator('dialog.reader');
  await expect(reader.locator('h1').first()).toHaveText('AWS Lambda update');
  await expect(page).toHaveURL(`/articles/${app.ids.lambda}`);
  await expect(reader.locator('.content')).toContainText('Body of AWS Lambda update.');
  await expect(reader).toContainText('The full text could not be fetched, so the feed content is shown.');

  await expect(reader.getByRole('button', { name: 'Summarize in Japanese' })).toBeVisible();
  await reader.getByRole('button', { name: 'Copy URL' }).click();
  await expect(reader.getByRole('button', { name: 'Copied' })).toBeVisible();
  await reader.getByRole('button', { name: 'Add bookmark' }).click();
  await expect(reader.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('http://127.0.0.1/lambda');

  await reader.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await expect(tile).toHaveClass(/read/);
});

test('clicking the logo returns to home', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  await page.getByRole('link', { name: 'Naname Reader (back to Home)' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('.tile').first()).toBeVisible();
});

test('an article without a source URL still shows the feed body in the modal, without the open and copy buttons', async ({ page }) => {
  await page.goto('/');
  await page.locator('.tile', { hasText: 'Kubernetes tips' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader.locator('.content')).toContainText('Body of Kubernetes tips.');
  await expect(reader.getByRole('link', { name: 'Open the original in a new tab' })).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Copy URL' })).toHaveCount(0);
});

test('a late response for the previous article does not replace the preview when articles are selected in quick succession', async ({ page, app }) => {
  // Delay only the response for the first article so that it arrives after the one selected later
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(`**/api/articles/${app.ids.lambda}`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/categories/${app.ids.news}`);
  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
  await page.locator('.list .item', { hasText: 'Weekend weather' }).click();
  await expect(page.locator('.preview h1').first()).toHaveText('Weekend weather');

  const late = page.waitForResponse(`**/api/articles/${app.ids.lambda}`);
  release();
  await late;
  await expect(page.locator('.preview h1').first()).toHaveText('Weekend weather');
  await expect(page).toHaveURL(`/categories/${app.ids.news}/articles/${app.ids.weather}`);
});

test('double-clicking "load more" does not list the same articles twice', async ({ page, app }) => {
  const now = Date.now();
  const insert = app.db.prepare(
    "INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at, image_checked_at, source_lang) VALUES (?, ?, ?, '', ?, ?, ?, 'ja')",
  );
  for (let i = 0; i < 120; i++) insert.run(app.ids.gamma, `bulk-${i}`, `Bulk ${i}`, now - 40 * 3600_000 - i * 1000, now, now);
  // Delay the next-page response so that the second click arrives before the first response
  await page.route('**/api/articles?*before=*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await page.goto(`/feeds/${app.ids.gamma}`);
  await expect(page.locator('.list .item')).toHaveCount(50);

  await page.getByRole('button', { name: 'Load more' }).dblclick();
  await expect(page.locator('.list .item')).toHaveCount(100);
  await page.waitForTimeout(600);
  await expect(page.locator('.list .item')).toHaveCount(100);
});

test('a dots-only term like ".." can be searched and the search results remain after a reload', async ({ page }) => {
  await page.goto('/');
  const input = sidebar(page).getByRole('searchbox');
  await input.fill('..');
  await input.press('Enter');
  await expect(page).toHaveURL('/search?q=..');
  await expect(page.getByRole('heading', { name: 'Results for ".."' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Results for ".."' })).toBeVisible();
});

test('with no feeds, Home shows a guide with buttons to add a feed and to import OPML, and the guide goes away once a feed exists', async ({ page, app }) => {
  app.db.exec('DELETE FROM feeds');
  await page.goto('/');
  const start = page.locator('.home-start');
  await expect(start).toContainText('There are no feeds yet.');
  await expect(page.getByText('No recent articles.')).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/home-start.png` });

  await start.getByRole('button', { name: '+ Add feed' }).click();
  await expect(page.getByLabel('Site or feed URL')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  const opml = '<?xml version="1.0"?><opml version="2.0"><body><outline type="rss" text="Local" xmlUrl="http://127.0.0.1:9/feed.xml"/></body></opml>';
  await expect(start.getByRole('button', { name: 'Import OPML' })).toBeVisible();
  await start.locator('input[type="file"]').setInputFiles({ name: 'feeds.opml', mimeType: 'text/xml', buffer: Buffer.from(opml) });
  await expect(page.getByText('Added 1 of 1 feeds.')).toBeVisible();
  await expect(start).toHaveCount(0);
  await expect(page.getByText('No recent articles.')).toBeVisible();
});

const fetching = (page) =>
  page.route('**/api/feeds', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), refreshing: true } });
  });

test('Home opened while feeds are being fetched shows the articles already saved', async ({ page }) => {
  await fetching(page);
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Fetching articles…' })).toBeVisible();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.locator('.tile .tile-title').first()).toHaveText('AWS Lambda update');
});

test('while feeds are being fetched and Home has nothing to show, it says so and shows the articles once they arrive', async ({ page }) => {
  let arrived = false;
  await fetching(page);
  await page.route('**/api/home', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: arrived ? body : { ...body, articles: [] } });
  });
  await page.goto('/');
  await expect(page.locator('.empty')).toHaveText('Fetching articles…');
  await expect(page.getByText('No recent articles.')).toHaveCount(0);
  arrived = true;
  await expect(page.locator('.tile .tile-title').first()).toHaveText('AWS Lambda update');
});

test('when a summary fails, the reason is shown with a gap below the "Summary" label', async ({ page, app }) => {
  await page.route('**/api/articles/*/summarize', (route) => route.fulfill({ status: 502, json: { error: 'The model did not answer' } }));
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await page.locator('.preview').getByRole('button', { name: 'Summarize in Japanese' }).click();
  const reason = page.locator('.summary').getByText('The model did not answer');
  await expect(reason).toBeVisible();
  const label = await page.locator('.summary-label').boundingBox();
  expect((await reason.boundingBox()).y - (label.y + label.height)).toBeCloseTo(8, 0);
});

test('the browser\'s Back closes the full-text modal of a home tile and stays on Home; closing it with × leaves Back for the previous screen', async ({ page }) => {
  await page.goto('/feeds');
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  await expect(page).toHaveURL('/');
  const reader = page.locator('dialog.reader');

  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  await expect(reader).toBeVisible();
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await expect(page.locator('.tile').first()).toBeVisible();

  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(reader.locator('h1').first()).toHaveText('Weekend weather');
  await reader.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  await page.goBack();
  await expect(page).toHaveURL('/feeds');
  await expect(reader).toHaveCount(0);
});

test('j on the last listed article loads the next page and opens its first article', async ({ page, app }) => {
  const now = Date.now();
  const insert = app.db.prepare(
    "INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at, image_checked_at, source_lang) VALUES (?, ?, ?, '', ?, ?, ?, 'ja')",
  );
  for (let i = 0; i < 60; i++) insert.run(app.ids.gamma, `bulk-${i}`, `Bulk ${String(i).padStart(2, '0')}`, now - 40 * 3600_000 - i * 1000, now, now);
  await page.goto(`/feeds/${app.ids.gamma}`);
  await expect(page.locator('.list .item')).toHaveCount(50);

  await page.locator('.list .item').last().click();
  await expect(page.locator('.preview h1')).toHaveText('Bulk 48');
  await page.keyboard.press('j');
  await expect(page.locator('.preview h1')).toHaveText('Bulk 49');
  await expect(page.locator('.list .item')).toHaveCount(61);
  await expect(page.locator('.list .item.selected')).toContainText('Bulk 49');
});

test('an error notice stays until it is closed, while other notices go away by themselves', async ({ page, app }) => {
  await page.clock.install();
  await page.route('**/api/articles/*/read', (route) => route.fulfill({ status: 500, json: { error: 'Could not save' } }));
  await page.goto(`/feeds/${app.ids.alpha}`);
  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
  const error = page.getByRole('alert');
  await expect(error).toContainText('Could not save');
  await page.clock.fastForward(60_000);
  await expect(error).toBeVisible();
  await error.getByRole('button', { name: 'Close' }).click();
  await expect(error).toHaveCount(0);

  await page.goto('/settings/feeds');
  await page.route('**/api/feeds', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ json: { feed: { id: 999, title: 'Added feed' }, added: 3 } }) : route.fallback(),
  );
  await page.locator('.settings-head').getByRole('button', { name: '+ Add feed' }).click();
  await page.locator('dialog.dialog input[type="text"]').fill('https://example.com/');
  await page.locator('dialog.dialog button[type="submit"]').click();
  const info = page.getByRole('status').filter({ hasText: 'Added feed' });
  await expect(info).toBeVisible();
  await page.clock.fastForward(6_000);
  await expect(info).toHaveCount(0);
});

test('hovering a feed or a category in the sidebar shows its full name above the reordering hint', async ({ page }) => {
  await page.goto('/feeds');
  await expect(page.locator('.sidebar .nav-row.feed', { hasText: 'Alpha News' })).toHaveAttribute('title', 'Alpha News\nDrag, or press Alt + ↑ / ↓, to reorder');
  await expect(page.locator('.sidebar .nav-row.category', { hasText: 'Engineering' })).toHaveAttribute('title', 'Engineering\nDrag, or press Alt + ↑ / ↓, to reorder');
  await expect(page.locator('.sidebar .nav-row.category', { hasText: 'Uncategorized' })).toHaveAttribute('title', 'Uncategorized');
});

test('Forward after the full-text modal of a tile was closed with Back leaves no entry that does nothing, and a tile pressed right after × opens with Back still closing it', async ({ page }) => {
  await page.goto('/feeds');
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  const reader = page.locator('dialog.reader');

  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  await expect(reader).toBeVisible();
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await page.goForward();
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  await expect(page).toHaveURL('/');

  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(reader.locator('h1').first()).toHaveText('Weekend weather');
  await page.evaluate(() => {
    document.querySelector('dialog.reader .reader-head .reader-close').click();
    [...document.querySelectorAll('.tile')].find((tile) => tile.textContent.includes('Budget plan for next year')).click();
  });
  await expect(reader.locator('h1').first()).toHaveText('Budget plan for next year');
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await page.goBack();
  await expect(page).toHaveURL('/feeds');
});

test('j pressed while "load more" is loading opens the first article of that page', async ({ page, app }) => {
  const now = Date.now();
  const insert = app.db.prepare(
    "INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at, image_checked_at, source_lang) VALUES (?, ?, ?, '', ?, ?, ?, 'ja')",
  );
  for (let i = 0; i < 60; i++) insert.run(app.ids.gamma, `bulk-${i}`, `Bulk ${String(i).padStart(2, '0')}`, now - 40 * 3600_000 - i * 1000, now, now);
  await page.route('**/api/articles?*before=*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await page.goto(`/feeds/${app.ids.gamma}`);
  await page.locator('.list .item').last().click();
  await expect(page.locator('.preview h1')).toHaveText('Bulk 48');

  await page.getByRole('button', { name: 'Load more' }).click();
  await page.locator('.preview').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('j');
  await expect(page.locator('.preview h1')).toHaveText('Bulk 49');
  await expect(page.locator('.list .item')).toHaveCount(61);
});

test('an error notice raised while the full-text modal is open is shown inside the modal and can be closed there; one left open stays on the screen after the modal is closed, as the same element', async ({ page }) => {
  await page.route('**/api/articles/*/bookmark', (route) => route.fulfill({ status: 500, json: { error: 'Could not save the bookmark' } }));
  await page.goto('/');
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  const reader = page.locator('dialog.reader');
  const error = page.getByRole('alert');

  await reader.getByRole('button', { name: 'Add bookmark' }).click();
  await expect(reader.getByRole('alert')).toContainText('Could not save the bookmark');
  await error.getByRole('button', { name: 'Close' }).click();
  await expect(error).toHaveCount(0);
  await expect(reader).toBeVisible();

  await reader.getByRole('button', { name: 'Add bookmark' }).click();
  await expect(reader.getByRole('alert')).toBeVisible();
  await error.evaluate((node) => (node.dataset.kept = 'yes'));
  await reader.locator('.reader-head .reader-close').click();
  await expect(reader).toHaveCount(0);
  await expect(error).toContainText('Could not save the bookmark');
  await expect(error).toHaveAttribute('data-kept', 'yes');
  await error.getByRole('button', { name: 'Close' }).click();
  await expect(error).toHaveCount(0);
});

test('after a reload with the full-text modal of a tile open, the modal is open again, closing it returns to the tiles, and Forward still reaches the screen opened after it', async ({ page, app }) => {
  await page.goto('/feeds');
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader).toBeVisible();
  await page.reload();
  await expect(reader.locator('h1').first()).toHaveText('AWS Lambda update');
  await expect(page).toHaveURL(`/articles/${app.ids.lambda}`);
  await reader.locator('.reader-head .reader-close').click();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await expect(page.locator('.tile').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();

  await page.locator('.sidebar .nav-row', { hasText: 'All articles' }).click();
  await expect(page).toHaveURL('/feeds');
  await page.goBack();
  await expect(page).toHaveURL('/');
  await page.goBack();
  await expect(page).toHaveURL('/feeds');
  await page.goForward();
  await page.goForward();
  await expect(page).toHaveURL('/feeds');
});

test('the URL of an article opened from a tile opens it again over the same tiles, on Home and in a search; closing it leaves the tiles, and Back does not open it again', async ({ page, app }) => {
  const reader = page.locator('dialog.reader');
  for (const [tiles, query] of [
    ['/', ''],
    ['/search/Lambda', ''],
    ['/search', '?q=..'],
  ]) {
    const opened = query ? `${tiles}${query}&article=${app.ids.lambda}` : `${tiles === '/' ? '' : tiles}/articles/${app.ids.lambda}`;
    await page.goto(opened);
    await expect(reader.locator('h1').first()).toHaveText('AWS Lambda update');
    await expect(page).toHaveURL(opened);
    await reader.locator('.reader-head .reader-close').click();
    await expect(reader).toHaveCount(0);
    await expect(page).toHaveURL(tiles + query);
    await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  }

  await page.goto('/search/Lambda');
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  await expect(page).toHaveURL(`/search/Lambda/articles/${app.ids.lambda}`);
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await expect(page).toHaveURL('/search/Lambda');
  await expect(page.locator('.tile', { hasText: 'AWS Lambda update' })).toBeVisible();
});

test('another screen opened, or the list of keyboard shortcuts shown, while the article of a reloaded tile modal is still loading leaves no entry that Forward cannot get past', async ({ page }) => {
  await page.goto('/feeds');
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader).toBeVisible();

  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\/api\/articles\/\d+$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await page.locator('.sidebar .nav-row', { hasText: 'Bookmarks' }).click();
  await expect(page).toHaveURL('/bookmarks');
  release();
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(reader).toHaveCount(0);
  await page.goForward();
  await expect(page).toHaveURL('/bookmarks');
  await page.unroute(/\/api\/articles\/\d+$/);

  await page.goBack();
  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(reader).toBeVisible();
  let release2;
  const held2 = new Promise((resolve) => (release2 = resolve));
  await page.route(/\/api\/articles\/\d+$/, async (route) => {
    await held2;
    await route.continue();
  });
  await page.reload();
  await expect(page.locator('.tile').first()).toBeVisible();
  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts).toBeVisible();
  release2();
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  await expect(page).toHaveURL('/');
  await expect(reader).toHaveCount(0);
});

test('the URL of an article that no longer exists opens the tiles with an error, and the URL becomes the one of the tiles, with one Back leading to the screen before; the same after a reload with the modal of an article deleted since', async ({ page, app }) => {
  const error = page.locator('.notice.error');
  await page.goto('/feeds');
  await page.goto('/search/Lambda/articles/999999');
  await expect(error).toBeVisible();
  await expect(page).toHaveURL('/search/Lambda');
  await expect(page.locator('dialog.reader')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  await expect(error).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/feeds');

  await page.goto('/search/weather');
  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(page.locator('dialog.reader')).toBeVisible();
  app.db.prepare('DELETE FROM articles WHERE id = ?').run(app.ids.weather);
  await page.reload();
  await expect(error).toBeVisible();
  await expect(page).toHaveURL('/search/weather');
  await expect(page.locator('dialog.reader')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  await expect(error).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/feeds');
});

test('the tile of an article opened from its URL takes the read appearance, before the tiles are loaded again', async ({ page, app }) => {
  // The tiles never learn from the server that the article was read
  await page.route('**/api/articles/*/read', (route) => route.fulfill({ json: { read_at: Date.now() } }));
  const reader = page.locator('dialog.reader');
  for (const tiles of ['/', '/search/Lambda']) {
    await page.goto(`${tiles === '/' ? '' : tiles}/articles/${app.ids.lambda}`);
    await expect(reader).toBeVisible();
    await reader.locator('.reader-head .reader-close').click();
    await expect(reader).toHaveCount(0);
    await expect(page.locator('.tile', { hasText: 'AWS Lambda update' })).toHaveClass(/read/);
  }
});

test('the same tiles pressed in the sidebar, or an article that fails after another screen was opened, while a reloaded tile modal is still loading: one Back leads to the screen before, and no error is shown on the other screen', async ({ page, app }) => {
  await page.goto('/feeds');
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader).toBeVisible();
  let release;
  let held = new Promise((resolve) => (release = resolve));
  await page.route(/\/api\/articles\/\d+$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  await expect(page).toHaveURL('/');
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null)).toBeNull();
  release();
  await expect(page.locator('.tile').first()).toBeVisible();
  await expect(reader).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL('/feeds');

  await page.goForward();
  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(reader).toBeVisible();
  app.db.prepare('DELETE FROM articles WHERE id = ?').run(app.ids.weather);
  held = new Promise((resolve) => (release = resolve));
  await page.reload();
  await page.locator('.sidebar .nav-row', { hasText: 'Bookmarks' }).click();
  await expect(page).toHaveURL('/bookmarks');
  const answered = page.waitForResponse(/\/api\/articles\/\d+$/);
  release();
  await answered;
  await expect(page.locator('.notice.error')).toHaveCount(0);
  await expect(page).toHaveURL('/bookmarks');
});

test('the URL of an article of a tile stays in the address bar while the article loads', async ({ page, app }) => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\/api\/articles\/\d+$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/search/Lambda/articles/${app.ids.lambda}`);
  await expect(page.locator('.tile').first()).toBeVisible();
  await expect(page).toHaveURL(`/search/Lambda/articles/${app.ids.lambda}`);
  release();
  await expect(page.locator('dialog.reader h1').first()).toHaveText('AWS Lambda update');
  await expect(page).toHaveURL(`/search/Lambda/articles/${app.ids.lambda}`);
});

test('"load more" works in a list opened while the next page of another list was still loading, and j pressed twice while a page loads opens its first article once', async ({ page, app }) => {
  const now = Date.now();
  const insert = app.db.prepare(
    "INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at, image_checked_at, source_lang) VALUES (?, ?, ?, '', ?, ?, ?, 'ja')",
  );
  for (let i = 0; i < 60; i++) insert.run(app.ids.gamma, `bulk-${i}`, `Bulk ${String(i).padStart(2, '0')}`, now - 40 * 3600_000 - i * 1000, now, now);
  let slowMs = 3000;
  await page.route('**/api/articles?*before=*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, slowMs));
    await route.continue().catch(() => {});
  });
  await page.goto(`/feeds/${app.ids.gamma}`);
  await expect(page.locator('.list .item')).toHaveCount(50);
  await page.getByRole('button', { name: 'Load more' }).click();

  slowMs = 300;
  await page.locator('.sidebar .nav-row', { hasText: 'All articles' }).click();
  await expect(page).toHaveURL('/feeds');
  await expect(page.locator('.list .item')).toHaveCount(50);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect.poll(() => page.locator('.list .item').count(), { timeout: 2000 }).toBeGreaterThan(50);

  await page.goto(`/feeds/${app.ids.gamma}`);
  await page.locator('.list .item').last().click();
  await expect(page.locator('.preview h1')).toHaveText('Bulk 48');
  const opened = [];
  page.on('request', (request) => /\/api\/articles\/\d+$/.test(request.url()) && request.method() === 'GET' && opened.push(request.url()));
  await page.locator('.preview').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(page.locator('.preview h1')).toHaveText('Bulk 49');
  await page.waitForTimeout(300);
  expect(opened).toHaveLength(1);
});

test('an error notice goes away when the same action succeeds afterwards, and when another list is opened', async ({ page, app }) => {
  let failing = true;
  await page.route('**/api/articles/*/bookmark', (route) => (failing ? route.fulfill({ status: 500, json: { error: 'Could not save the bookmark' } }) : route.fallback()));
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
  const error = page.getByRole('alert');
  const bookmark = page.locator('.preview').getByRole('button', { name: 'Add bookmark' });

  await bookmark.click();
  await expect(error).toContainText('Could not save the bookmark');
  failing = false;
  await bookmark.click();
  await expect(error).toHaveCount(0);

  failing = true;
  await page.locator('.preview').getByRole('button', { name: 'Remove bookmark' }).click();
  await expect(error).toBeVisible();
  await page.locator('.sidebar .nav-row', { hasText: 'All articles' }).click();
  await expect(page).toHaveURL('/feeds');
  await expect(error).toHaveCount(0);
});

test('the error of a failed "load more" goes away when "Unread only" is changed and when a retry succeeds; marking as read on opening that fails after another list was opened is not reported there', async ({ page, app }) => {
  const now = Date.now();
  const insert = app.db.prepare(
    "INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at, image_checked_at, source_lang) VALUES (?, ?, ?, '', ?, ?, ?, 'ja')",
  );
  for (let i = 0; i < 60; i++) insert.run(app.ids.gamma, `bulk-${i}`, `Bulk ${String(i).padStart(2, '0')}`, now - 40 * 3600_000 - i * 1000, now, now);
  let failing = true;
  await page.route('**/api/articles?*before=*', (route) => (failing ? route.fulfill({ status: 500, json: { error: 'Could not load more' } }) : route.fallback()));
  await page.goto(`/feeds/${app.ids.gamma}`);
  const error = page.getByRole('alert');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(error).toContainText('Could not load more');
  await page.getByLabel('Unread only').uncheck();
  await expect(error).toHaveCount(0);
  await page.getByLabel('Unread only').check();
  await expect(page.locator('.list .item')).toHaveCount(50);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(error).toContainText('Could not load more');
  failing = false;
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator('.list .item')).toHaveCount(61);
  await expect(error).toHaveCount(0);

  let answered = false;
  await page.route('**/api/articles/*/read', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    answered = true;
    await route.fulfill({ status: 500, json: { error: 'Could not mark as read' } });
  });
  await page.locator('.list .item', { hasText: 'Bulk 10' }).click();
  await expect(page.locator('.preview h1')).toHaveText('Bulk 10');
  await page.locator('.sidebar .nav-row', { hasText: 'All articles' }).click();
  await expect(page).toHaveURL('/feeds');
  await expect.poll(() => answered).toBe(true);
  await page.waitForTimeout(200);
  await expect(error).toHaveCount(0);
});

test('when the browser does not report the Back that closes the full-text modal of a tile, its entry is no longer marked and tiles open again', async ({ page }) => {
  await page.goto('/');
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader).toBeVisible();
  await page.evaluate(() => {
    window.history.back = () => {};
  });
  await reader.locator('.reader-head .reader-close').click();
  await expect(reader).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.history.state?.tile ?? null), { timeout: 3000 }).toBeNull();
  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(reader.locator('h1').first()).toHaveText('Weekend weather');
});

test('? shows the list of keyboard shortcuts; while it is open the keys do not act on the list behind it, and Escape, the button and the browser\'s Back close it', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  await page.locator('.list .item').first().click();
  const title = await page.locator('.preview h1').innerText();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });

  await page.locator('.preview').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('?');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('tr')).toHaveText([/^j\s*Open the next article$/, /^k/, /^v/, /^m/, /^b/, /^Alt \+ ↑ \/ ↓/, /^\?\s*Show this list$/]);
  await page.keyboard.press('j');
  await expect(page.locator('.preview h1')).toHaveText(title);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('j');
  await expect(page.locator('.preview h1')).not.toHaveText(title);

  await page.keyboard.press('?');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press('?');
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
});

test('? typed into the search field does not show the list of keyboard shortcuts', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Search articles' }).first().pressSequentially('what?');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('? does nothing while the account menu is open, a tile pressed just before ? does not open over the list of keyboard shortcuts, and the keys do not act on the list behind the dialog of a feed', async ({ page, app }) => {
  await page.goto('/');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await page.locator('.account-button').click();
  await page.keyboard.press('?');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(shortcuts).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.route('**/api/articles/*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  await page.keyboard.press('?');
  await expect(shortcuts).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page.locator('dialog.reader')).toHaveCount(0);
  await expect(shortcuts).toBeVisible();
  await shortcuts.getByRole('button', { name: 'Close' }).click();
  await page.unroute('**/api/articles/*');

  await page.goto(`/feeds/${app.ids.alpha}`);
  await page.locator('.list .item').first().click();
  const title = await page.locator('.preview h1').innerText();
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    dialog.innerHTML = '<button>ok</button>';
    document.body.append(dialog);
    dialog.showModal();
  });
  await page.keyboard.press('j');
  await page.waitForTimeout(300);
  await expect(page.locator('.preview h1')).toHaveText(title);
});

test('? does not show the list of keyboard shortcuts while the full-text dialog waits for the next article after j', async ({ page, app }) => {
  app.db.prepare("UPDATE articles SET url = 'http://127.0.0.1/lambda' WHERE id = ?").run(app.ids.lambda);
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await page.locator('.preview').getByRole('button', { name: 'Open the full article in a dialog' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader).toBeVisible();
  const title = await reader.locator('h1').first().innerText();

  await page.route('**/api/articles/*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  await page.keyboard.press('j');
  await page.keyboard.press('?');
  await expect(reader.locator('h1').first()).not.toHaveText(title);
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
});

test('after another screen is opened while the full-text dialog waits for its next article, the dialog does not come back with a later article and ? shows the list of keyboard shortcuts', async ({ page, app }) => {
  app.db.prepare("UPDATE articles SET url = 'http://127.0.0.1/lambda' WHERE id = ?").run(app.ids.lambda);
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await page.locator('.preview').getByRole('button', { name: 'Open the full article in a dialog' }).click();
  const reader = page.locator('dialog.reader');
  await expect(reader).toBeVisible();

  await page.route('**/api/articles/*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fallback();
  });
  await page.keyboard.press('j');
  await expect(reader).toHaveCount(0);
  await page.locator('.sidebar .nav-row', { hasText: 'Home' }).click();
  await expect(page).toHaveURL('/');
  await page.unroute('**/api/articles/*');
  await page.waitForTimeout(800);

  await page.locator('.home-body, .page-body').first().click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('.sidebar .nav-row', { hasText: 'All articles' }).click();
  await page.locator('.list .item').first().click();
  await expect(page.locator('.preview h1')).toBeVisible();
  await expect(reader).toHaveCount(0);
});

test('"+ Add feed" in the footer of the sidebar opens the dialog from any screen, with the open category chosen', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  const add = page.locator('.sidebar-foot').getByRole('button', { name: '+ Add feed' });
  const dialog = page.getByRole('dialog');

  await add.click();
  await expect(dialog.getByRole('heading', { name: 'Add feed' })).toBeVisible();
  await expect(dialog.getByLabel('Category')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();

  await page.goto(`/categories/${app.ids.news}`);
  await add.click();
  await expect(dialog.getByLabel('Category')).toHaveValue(String(app.ids.news));
});

// The last thing the app does when adding ends is to load the feeds again
const feedsReloaded = (page) => page.waitForResponse((res) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/feeds');

const holdAddFeed = async (page, app) => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/feeds', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    const now = Date.now();
    app.db
      .prepare("INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at, image_checked_at, source_lang) VALUES (?, ?, ?, '', ?, ?, ?, 'ja')")
      .run(app.ids.gamma, 'just-added', 'Article of the added feed', now, now, now);
    return route.fulfill({ json: { feed: { id: app.ids.gamma, title: 'Gamma' }, added: 1 } });
  });
  await page.locator('.sidebar-foot').getByRole('button', { name: '+ Add feed' }).click();
  await page.locator('dialog.dialog input[type="text"]').fill('https://example.com/');
  await page.locator('dialog.dialog button[type="submit"]').click();
  return release;
};

test('a feed added from the sidebar is opened, with its articles, and the article that was open is closed', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}`);
  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');

  (await holdAddFeed(page, app))();

  await expect(page).toHaveURL(`/feeds/${app.ids.gamma}`);
  await expect(page.locator('.notice')).toContainText('Gamma');
  await expect(items(page).first()).toHaveText('Article of the added feed');
  await expect(page.locator('.preview h1')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a feed whose adding ends after its dialog was dismissed leaves the screen that is open, and a dialog opened since', async ({ page, app }) => {
  await page.goto('/feeds');
  await expect(items(page).first()).toBeVisible();
  const release = await holdAddFeed(page, app);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await feedRow(page, 'Beta News').locator('.nav-main').click();
  await expect(items(page)).toHaveText(['Weekend weather']);
  await page.locator('.sidebar-foot').getByRole('button', { name: '+ Add feed' }).click();

  const reloaded = feedsReloaded(page);
  release();
  await expect(page.locator('.notice')).toContainText('Gamma');
  await reloaded;
  await expect(page).toHaveURL(`/feeds/${app.ids.beta}`);
  await expect(items(page)).toHaveText(['Weekend weather']);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Add feed' })).toBeVisible();
});

test('a feed added on the settings page leaves the settings page open', async ({ page }) => {
  await page.goto('/settings/feeds');
  await page.route('**/api/feeds', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ json: { feed: { id: 999, title: 'Added feed' }, added: 3 } }) : route.fallback(),
  );
  await page.locator('.settings-head').getByRole('button', { name: '+ Add feed' }).click();
  await page.locator('dialog.dialog input[type="text"]').fill('https://example.com/');
  await page.locator('dialog.dialog button[type="submit"]').click();
  await expect(page.locator('.notice')).toContainText('Added feed');
  await expect(page).toHaveURL('/settings/feeds');
});

test('the browser\'s Back while a feed is being added from the sidebar closes the dialog, and the feed that is added then does not open itself', async ({ page, app }) => {
  await page.goto('/feeds');
  await feedRow(page, 'Beta News').locator('.nav-main').click();
  await expect(page).toHaveURL(`/feeds/${app.ids.beta}`);
  const release = await holdAddFeed(page, app);

  await page.goBack();
  await expect(page).toHaveURL('/feeds');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const reloaded = feedsReloaded(page);
  release();
  await expect(page.locator('.notice')).toContainText('Gamma');
  await reloaded;
  await expect(page).toHaveURL('/feeds');
  await page.goForward();
  await expect(page).toHaveURL(`/feeds/${app.ids.beta}`);
});

test('"+ Add feed" while a category that no longer exists is open starts with "Uncategorized"', async ({ page }) => {
  await page.goto('/categories/99999');
  await page.locator('.sidebar-foot').getByRole('button', { name: '+ Add feed' }).click();
  await expect(page.getByRole('dialog').getByLabel('Category')).toHaveValue('');
});

test('adding a feed that fails after its dialog was dismissed is reported as a notice', async ({ page }) => {
  await page.goto('/feeds');
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/feeds', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    return route.fulfill({ status: 409, json: { error: 'This feed could not be added' } });
  });
  await page.locator('.sidebar-foot').getByRole('button', { name: '+ Add feed' }).click();
  await page.locator('dialog.dialog input[type="text"]').fill('https://example.com/');
  await page.locator('dialog.dialog button[type="submit"]').click();
  await page.getByRole('button', { name: 'Cancel' }).click();

  release();
  await expect(page.getByRole('alert')).toContainText('This feed could not be added');
});

test('an OPML import that ends after its dialog was dismissed does not close a dialog opened since', async ({ page }) => {
  await page.goto('/feeds');
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/opml', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    return route.fulfill({ json: { total: 1, added: 1 } });
  });
  const add = page.locator('.sidebar-foot').getByRole('button', { name: '+ Add feed' });
  await add.click();
  await page.locator('dialog.dialog input[type="file"]').setInputFiles({ name: 'feeds.opml', mimeType: 'text/xml', buffer: Buffer.from('<opml/>') });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await add.click();
  await page.locator('dialog.dialog input[type="text"]').fill('https://typed.example/');

  release();
  await expect(page.locator('.notice')).toContainText('Added 1 of 1 feeds');
  await expect(page.locator('dialog.dialog input[type="text"]')).toHaveValue('https://typed.example/');
});

test('the browser\'s Back closes the dialog for editing a feed', async ({ page }) => {
  await page.goto('/feeds');
  // Reach the settings inside the app, so that Back is a move in its history and not a new page load
  await page.evaluate(() => {
    window.history.pushState(null, '', '/settings/feeds');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.getByLabel('Category to show').selectOption({ label: 'Uncategorized (1)' });
  await page.getByRole('button', { name: 'Edit "Gamma"' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/feeds');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the full-text modal shows the feed name, the author and the time of publication below the title, as the preview does', async ({ page, app }) => {
  app.db.prepare('UPDATE articles SET author = ? WHERE id = ?').run('Jane Doe', app.ids.lambda);
  await page.goto('/');
  await page.locator('.tile', { hasText: 'AWS Lambda update' }).click();
  const meta = page.locator('dialog.reader .article-meta');
  await expect(meta).toHaveText(/^Alpha News · Jane Doe · .*\d{4}.*\d{1,2}:\d{2}/);
  const shown = await meta.textContent();

  await page.goto(`/categories/${app.ids.news}/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview .article-meta')).toHaveText(shown);

  await page.goto('/');
  await page.locator('.tile', { hasText: 'Budget plan for next year' }).click();
  await expect(page.locator('dialog.reader .article-meta')).toHaveText(/^Alpha News · [^·]*\d{1,2}:\d{2}/);
});

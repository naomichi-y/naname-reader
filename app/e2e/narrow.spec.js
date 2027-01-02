import { test, expect, sidebar, feedRow, chooseLlm } from './fixtures.js';

test.describe('when the viewport is 720px wide or less', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('sidebar is a drawer that opens with ☰', async ({ page, app }) => {
    await page.goto(`/feeds/${app.ids.alpha}`);
    await expect(sidebar(page)).not.toBeInViewport();

    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(sidebar(page)).toBeInViewport();

    await feedRow(page, 'Beta News').locator('.nav-main').click();
    await expect(page).toHaveURL(`/feeds/${app.ids.beta}`);
    await expect(sidebar(page)).not.toBeInViewport();
  });

  test('switches between the article list and the preview', async ({ page, app }) => {
    await page.goto(`/feeds/${app.ids.alpha}`);
    await expect(page.locator('.list')).toBeVisible();
    await expect(page.locator('.preview')).toBeHidden();

    await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
    await expect(page.locator('.preview')).toBeVisible();
    await expect(page.locator('.list')).toBeHidden();

    await page.locator('.preview .back').click();
    await expect(page.locator('.list')).toBeVisible();
    await expect(page).toHaveURL(`/feeds/${app.ids.alpha}`);
  });

  test('"Prev" and "Next" in the bar of an article open the neighbouring articles of the list, and are disabled at its ends', async ({ page, app }) => {
    await page.goto(`/feeds/${app.ids.alpha}`);
    await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
    const bar = page.locator('.preview-bar');
    const previous = bar.getByRole('button', { name: 'Prev' });
    const next = bar.getByRole('button', { name: 'Next' });
    await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
    await expect(previous).toBeDisabled();

    await next.click();
    await expect(page.locator('.preview h1')).toHaveText('Budget plan for next year');
    await expect(page).toHaveURL(`/feeds/${app.ids.alpha}/articles/${app.ids.budget}`);
    await expect(next).toBeDisabled();
    const box = await next.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    await expect(previous).toBeFocused();

    // A status shown in the bar takes a row of its own and does not move the buttons
    const before = await next.boundingBox();
    await bar.evaluate((el) => {
      const status = document.createElement('span');
      status.className = 'toolbar-status';
      status.textContent = 'Fetching full text…';
      el.insertBefore(status, el.children[1]);
    });
    expect(await next.boundingBox()).toEqual(before);
    expect((await bar.locator('.toolbar-status').boundingBox()).y).toBeGreaterThan(before.y);
    await bar.locator('.toolbar-status').evaluate((el) => el.remove());

    await page.keyboard.press('Enter');
    await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.preview h1')).toHaveText('Budget plan for next year');
  });

  test('"Prev" and "Next" are disabled while the open article is not in the list', async ({ page, app }) => {
    await page.goto(`/feeds/${app.ids.beta}/articles/${app.ids.lambda}`);
    await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
    await expect(page.locator('.preview-bar').getByRole('button', { name: 'Prev' })).toBeDisabled();
    await expect(page.locator('.preview-bar').getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  test('a table of Analytics that is wider than the screen scrolls by itself, and the page does not move sideways', async ({ page }) => {
    await page.goto('/analytics');
    const table = page.locator('.table-scroll');
    await expect(table.locator('tbody tr').first()).toBeVisible();
    const body = await page.locator('.page-body').evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(body[0]).toBe(body[1]);
    const scroll = await table.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(scroll[0]).toBeGreaterThan(scroll[1]);
    const name = await table.locator('tbody td').first().boundingBox();
    expect(name.width).toBeGreaterThanOrEqual(120);
  });

  test('no screen scrolls sideways, also with rows in every table of Analytics', async ({ page, app }) => {
    const now = Date.now();
    const title = 'An article with a long title that would not fit on one line of a narrow table';
    app.db
      .prepare("INSERT INTO translate_calls (at, source, part, label, chars, requests, engine) VALUES (?, 'article', 'body', ?, 12345, 3, 'llm')")
      .run(now, title);
    app.db
      .prepare("INSERT INTO summary_calls (at, label, model, input_tokens, output_tokens, kind) VALUES (?, ?, 'global.anthropic.claude-sonnet-5-6', 12345, 678, 'summary')")
      .run(now, title);
    const screens = [
      '/',
      '/recommended',
      '/search/news',
      '/feeds',
      `/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`,
      '/bookmarks',
      '/history',
      '/ask',
      '/recommendations',
      '/analytics',
      '/analytics/translate',
      '/analytics/summary',
      '/settings',
      '/settings/feeds',
      '/settings/account',
    ];
    for (const path of screens) {
      await page.goto(path);
      await expect(page.locator('.list-head h1:visible, .preview h1:visible').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      const wide = await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('.page-body, .ask-log, .home-body, .items, .pane, .tabs')]
          .filter((el) => el.scrollWidth > el.clientWidth)
          .map((el) => `${el.className || 'html'} ${el.scrollWidth} > ${el.clientWidth}`),
      );
      expect(wide, path).toEqual([]);
    }
    await page.goto('/analytics/summary');
    for (const cell of await page.locator('.usage tbody td:first-child').all()) expect((await cell.boundingBox()).width).toBeGreaterThanOrEqual(100);
  });
});

test('at phone width an error notice does not cover the chat panel that is open', async ({ page, app }) => {
  chooseLlm(app.db);
  await page.route('**/api/articles/*/bookmark', (route) => route.fulfill({ status: 500, json: { error: 'Could not save the bookmark' } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1:visible')).toHaveText('AWS Lambda update');
  await page.locator('.preview').getByRole('button', { name: 'Add bookmark' }).click();
  const error = page.getByRole('alert');
  await expect(error).toBeVisible();
  await page.locator('.preview').getByRole('button', { name: 'Ask about this article' }).click();
  const panel = page.getByRole('complementary', { name: 'Chat' });
  await expect(panel).toBeVisible();
  const [notice, chat] = [await error.boundingBox(), await panel.boundingBox()];
  expect(notice.y + notice.height).toBeLessThanOrEqual(chat.y);
});

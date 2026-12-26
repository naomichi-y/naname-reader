import { test, expect, sidebar, feedRow } from './fixtures.js';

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
});

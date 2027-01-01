import { test, expect } from './fixtures.js';

// The translation is written by hand, piece by piece, through window.translation, so nothing reaches the server
const streamByHand = (page) =>
  page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (url, init) => {
      if (init?.method !== 'POST' || !String(url).endsWith('/translate')) return original(url, init);
      const body = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          window.translation = {
            write: (event) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)),
            close: () => controller.close(),
            fail: () => controller.error(new TypeError('network error')),
          };
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/x-ndjson' } }));
    };
  });
const write = (page, event) => page.evaluate((e) => window.translation.write(e), event);
const paragraphs = (from, to, text) => Array.from({ length: to - from }, (_, i) => `<p>${text} ${from + i}. ${'word '.repeat(60)}</p>`).join('');

const open = async (page, app, full, body = `<div>${paragraphs(0, 20, 'Original')}</div>`) => {
  const column = full ? 'full_html' : 'content_html';
  app.db.prepare(`UPDATE articles SET source_lang = 'en', url = 'http://127.0.0.1/a', ${column} = ? WHERE id = ?`).run(body, app.ids.lambda);
  await page.goto(`/feeds/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
  await streamByHand(page);
};
const firstVisible = (root) => root.evaluate((el) => [...el.querySelectorAll('.content p')].findIndex((p) => p.getBoundingClientRect().bottom > el.getBoundingClientRect().top + 1));
const show = async (page, root) => {
  await root.getByRole('button', { name: 'Show Japanese translation' }).click();
  await page.waitForFunction(() => window.translation);
};
const finished = (app, html, full = false) => ({
  article: {
    ...app.db.prepare('SELECT * FROM articles WHERE id = ?').get(app.ids.lambda),
    translated_title: 'Translated title',
    [full ? 'translated_full_html' : 'translated_html']: html,
    same_language: false,
  },
});

test('the preview shows the title and the paragraphs translated so far, with "Translating…" below them until the rest arrives', async ({ page, app }) => {
  await open(page, app);
  await show(page, page.locator('.preview'));
  const pane = page.locator('.preview .pane.translation');
  await write(page, { title: 'Translated title' });
  await expect(pane.locator('h1')).toHaveText('Translated title');
  await write(page, { html: `<div>${paragraphs(0, 2, 'Translated')}</div>` });
  await expect(pane.locator('.content p')).toHaveCount(2);
  await expect(pane.getByText('Translating…')).toBeVisible();
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT });
  await write(page, { html: `<div>${paragraphs(0, 5, 'Translated')}</div>` });
  await expect(pane.locator('.content p')).toHaveCount(5);

  await write(page, finished(app, `<div>${paragraphs(0, 20, 'Translated')}</div>`));
  await page.evaluate(() => window.translation.close());
  await expect(pane.locator('.content p')).toHaveCount(20);
  await expect(pane.getByText('Translating…')).toHaveCount(0);
});

test('while only the first paragraphs are translated, scrolling to their end moves the original to the same paragraph, not to its end; more paragraphs do not move the reader', async ({ page, app }) => {
  await open(page, app);
  await show(page, page.locator('.preview'));
  const original = page.locator('.preview .pane').first();
  const pane = page.locator('.preview .pane.translation');
  await write(page, { title: 'Translated title', html: `<div>${paragraphs(0, 8, 'Translated')}</div>` });
  await expect(pane.locator('.content p')).toHaveCount(8);

  await pane.hover();
  await page.mouse.wheel(0, 20_000);
  await expect.poll(() => original.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(async () => (await firstVisible(original)) - (await firstVisible(pane))).toBe(0);
  expect(await firstVisible(original)).toBeLessThan(8);

  const before = await pane.evaluate((el) => el.scrollTop);
  await write(page, { html: `<div>${paragraphs(0, 12, 'Translated')}</div>` });
  await expect(pane.locator('.content p')).toHaveCount(12);
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(before);
});

for (const [name, next] of [['', ''], [' and the next one has only been opened', '<section></section>']]) {
  test(`when the translation ends inside a section${name}, the original stops at the same paragraph of that section`, async ({ page, app }) => {
    const section = (from, to, text) => `<section>${paragraphs(from, to, text)}</section>`;
    await open(page, app, false, `<div>${section(0, 15, 'Original')}${section(15, 30, 'Original')}</div>`);
    await show(page, page.locator('.preview'));
    const original = page.locator('.preview .pane').first();
    const pane = page.locator('.preview .pane.translation');
    const count = next ? 15 : 6;
    await write(page, { title: 'Translated title', html: `<div>${section(0, count, 'Translated')}${next}</div>` });
    await expect(pane.locator('.content p')).toHaveCount(count);
    await pane.hover();
    await page.mouse.wheel(0, 20_000);
    await expect.poll(() => firstVisible(pane)).toBeGreaterThan(count - 5);
    await expect.poll(async () => Math.abs((await firstVisible(original)) - (await firstVisible(pane)))).toBeLessThanOrEqual(1);
  });
}

test('a failure partway keeps the paragraphs already shown and adds the reason; a broken connection says that the translation was interrupted', async ({ page, app }) => {
  await open(page, app);
  const preview = page.locator('.preview');
  const pane = preview.locator('.pane.translation');
  await show(page, preview);
  await write(page, { title: 'Translated title', html: '<p>Translated 0.</p>' });
  await write(page, { error: 'Could not translate (Anthropic 529)' });
  await expect(pane.locator('.dialog-error')).toHaveText('Could not translate (Anthropic 529)');
  await expect(pane.locator('.content')).toHaveText('Translated 0.');

  await pane.getByRole('button', { name: 'Close Japanese translation' }).click();
  await page.evaluate(() => delete window.translation);
  await show(page, preview);
  await expect(pane.locator('.content')).toHaveCount(0);
  await page.evaluate(() => window.translation.fail());
  await expect(pane.locator('.dialog-error')).toHaveText('The translation was interrupted. Show it again to see the rest.');
});

test('the full-text dialog also shows the paragraphs translated so far', async ({ page, app }) => {
  await open(page, app, true);
  await page.locator('.preview').getByRole('button', { name: 'Open the full article in a dialog' }).click();
  const reader = page.locator('dialog.reader');
  await show(page, reader);
  const pane = reader.locator('.pane.translation');
  await write(page, { title: 'Translated title', html: `<div>${paragraphs(0, 2, 'Translated')}</div>` });
  await expect(pane.locator('h1')).toHaveText('Translated title');
  await expect(pane.locator('.content p')).toHaveCount(2);
  await expect(pane.getByText('Translating…')).toBeVisible();
});

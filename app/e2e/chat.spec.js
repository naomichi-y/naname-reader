import { test, expect, chooseLlm } from './fixtures.js';

const chatIcon = (scope) => scope.getByRole('button', { name: 'Ask about this article' });
const panel = (page) => page.getByRole('complementary', { name: 'Chat' });
const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};
const saveChat = (app, articleId, question, answer) => {
  const insert = app.db.prepare('INSERT INTO chat_messages (article_id, role, content, at) VALUES (?, ?, ?, ?)');
  insert.run(articleId, 'user', question, Date.now());
  insert.run(articleId, 'assistant', answer, Date.now());
};
const answerWith = (page, lines) =>
  page.route('**/api/articles/*/chat', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ contentType: 'application/x-ndjson', body: lines.map((line) => `${JSON.stringify(line)}\n`).join('') })
      : route.fallback(),
  );

// Nothing is sent while the saved conversation is being loaded
const canSend = (page) => expect(panel(page).getByRole('button', { name: 'Send' })).toBeEnabled();

test('the chat icon in the preview opens a panel at the bottom right that invites questions about the open article and shows its saved conversation, answers beside the app logo and questions beside the profile icon; it stays open on the next article and closes with ×', async ({ page, app }) => {
  saveChat(app, app.ids.lambda, 'What changed?', 'The timeout got longer.');
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
  await expect(panel(page)).toHaveCount(0);

  await chatIcon(page.locator('.preview')).click();
  await expect(panel(page).locator('.chat-message')).toHaveText(['Ask me anything about "AWS Lambda update".', 'What changed?', 'The timeout got longer.']);
  await expect(panel(page).getByLabel('Question')).toBeFocused();
  await expect(panel(page).locator('.chat-row.assistant .chat-avatar .brand-mark')).toHaveCount(2);
  await expect(panel(page).locator('.chat-row.user .account-photo')).toHaveText(['M']);
  const box = await panel(page).boundingBox();
  const view = page.viewportSize();
  expect(Math.round(view.width - (box.x + box.width))).toBe(20);
  expect(Math.round(view.height - (box.y + box.height))).toBe(20);
  await shot(page, 'chat-preview');

  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await expect(panel(page).locator('.chat-message')).toHaveText(['Ask me anything about "Budget plan for next year".']);

  await panel(page).getByRole('button', { name: 'Close chat' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(chatIcon(page.locator('.preview'))).toHaveAttribute('aria-pressed', 'false');
});

test('the panel is moved by dragging its heading and stays inside the screen; the place is kept on the next article, the arrow keys move it too, and a double-click puts it back', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  const head = panel(page).locator('.chat-head');
  const place = async () => ((box) => [Math.round(box.x), Math.round(box.y)])(await panel(page).boundingBox());
  const dragBy = async (dx, dy) => {
    const box = await head.boundingBox();
    await page.mouse.move(box.x + 60, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 60 + dx, box.y + 12 + dy, { steps: 5 });
    await page.mouse.up();
  };
  const [x0, y0] = await place();

  await dragBy(-300, -60);
  expect(await place()).toEqual([x0 - 300, y0 - 60]);
  await shot(page, 'chat-moved');

  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await expect(panel(page).locator('.chat-message')).toHaveText(['Ask me anything about "Budget plan for next year".']);
  expect(await place()).toEqual([x0 - 300, y0 - 60]);

  await dragBy(-3000, -3000);
  expect(await place()).toEqual([0, 0]);
  await dragBy(5000, 5000);
  const box = await panel(page).boundingBox();
  expect([Math.round(box.x + box.width), Math.round(box.y + box.height)]).toEqual([1280, 720]);

  await head.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  expect(await place()).toEqual([Math.round(box.x) - 24, Math.round(box.y) - 24]);

  await head.dblclick({ position: { x: 60, y: 12 } });
  expect(await place()).toEqual([x0, y0]);
});

test('a question is sent with Enter, the answer appears below it, and the conversation the server saved replaces both; a failure shows the reason and puts the question back', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  const input = panel(page).getByLabel('Question');
  await expect(panel(page).getByRole('button', { name: 'Send' })).toBeDisabled();

  await answerWith(page, [
    { text: 'It is about ' },
    { text: 'Lambda.' },
    { messages: [{ id: 1, role: 'user', content: 'What is it about?', at: 1 }, { id: 2, role: 'assistant', content: 'It is about Lambda.', at: 1 }] },
  ]);
  await input.fill('What is it about?');
  await canSend(page);
  await input.press('Shift+Enter');
  await expect(panel(page).locator('.chat-message')).toHaveCount(1);
  await input.fill('What is it about?');
  await input.press('Enter');
  await expect(panel(page).locator('.chat-message')).toHaveText(['Ask me anything about "AWS Lambda update".', 'What is it about?', 'It is about Lambda.']);
  await expect(input).toHaveValue('');
  await shot(page, 'chat-answer');

  await page.unroute('**/api/articles/*/chat');
  await answerWith(page, [{ text: 'It ' }, { error: 'Could not answer (the answer got cut off partway)' }]);
  await input.fill('And then?');
  await panel(page).getByRole('button', { name: 'Send' }).click();
  await expect(panel(page).getByText('Could not answer (the answer got cut off partway)')).toBeVisible();
  await expect(input).toHaveValue('And then?');
  await expect(panel(page).locator('.chat-message')).toHaveCount(3);
});

// The answer is written by hand, piece by piece, through window.chatStream
const streamByHand = (page) =>
  page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (url, init) => {
      if (init?.method !== 'POST' || !String(url).endsWith('/chat')) return original(url, init);
      const body = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          window.chatStream = {
            write: (event) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)),
            close: () => controller.close(),
            fail: () => controller.error(new TypeError('network error')),
          };
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/x-ndjson' } }));
    };
  });
const write = (page, event) => page.evaluate((e) => window.chatStream.write(e), event);
const ask = async (page, question) => {
  await panel(page).getByLabel('Question').fill(question);
  await canSend(page);
  await panel(page).getByLabel('Question').press('Enter');
  await page.waitForFunction(() => window.chatStream);
};

test('a connection that breaks partway says that the answer was interrupted, and puts the question back', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  await streamByHand(page);
  await ask(page, 'What is it about?');
  await write(page, { text: 'It is ' });
  await expect(panel(page).getByText('It is')).toBeVisible();
  await page.evaluate(() => window.chatStream.fail());
  await expect(panel(page).locator('.dialog-error')).toHaveText('The answer was interrupted. Open the chat again to see whether it was saved.');
  await expect(panel(page).getByLabel('Question')).toHaveValue('What is it about?');
});

test('an answer being written goes on after closing the panel and on the way back from another article; what is typed is kept for each article', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  await streamByHand(page);
  await ask(page, 'What is it about?');
  await write(page, { text: 'It is ' });
  const greeting = 'Ask me anything about "AWS Lambda update".';
  await expect(panel(page).locator('.chat-message')).toHaveText([greeting, 'What is it about?', 'It is']);

  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await panel(page).getByLabel('Question').fill('half a question');
  await write(page, { text: 'about ' });
  await page.locator('.list .item', { hasText: 'AWS Lambda update' }).click();
  await expect(panel(page).locator('.chat-message')).toHaveText([greeting, 'What is it about?', 'It is about']);
  await expect(panel(page).getByLabel('Question')).toHaveValue('');

  await panel(page).getByRole('button', { name: 'Close chat' }).click();
  await write(page, { text: 'Lambda.' });
  await chatIcon(page.locator('.preview')).click();
  await expect(panel(page).locator('.chat-message')).toHaveText([greeting, 'What is it about?', 'It is about Lambda.']);

  await write(page, { messages: [{ id: 1, role: 'user', content: 'What is it about?', at: 1 }, { id: 2, role: 'assistant', content: 'It is about Lambda.', at: 1 }] });
  await page.evaluate(() => window.chatStream.close());
  await expect(panel(page).getByText('It is about Lambda.')).toHaveCount(1);
  await page.locator('.list .item', { hasText: 'Budget plan for next year' }).click();
  await expect(panel(page).getByLabel('Question')).toHaveValue('half a question');
});

test('the shortcuts keep working while the panel is open: moving to another article does not put the focus in the input field', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  await expect(panel(page).getByLabel('Question')).toBeFocused();
  await page.locator('.preview h1').click();
  await page.keyboard.press('j');
  await expect(page.locator('.preview h1')).toHaveText('Budget plan for next year');
  await expect(panel(page).getByLabel('Question')).not.toBeFocused();
  await page.keyboard.press('k');
  await expect(page.locator('.preview h1')).toHaveText('AWS Lambda update');
});

test('a panel moved to the corner of the screen is inside the full-text dialog when that opens', async ({ page, app }) => {
  app.db.prepare("UPDATE articles SET url = 'http://127.0.0.1/lambda' WHERE id = ?").run(app.ids.lambda);
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  const from = await panel(page).locator('.chat-head').boundingBox();
  await page.mouse.move(from.x + 60, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(0, 0, { steps: 5 });
  await page.mouse.up();
  await page.locator('.preview').getByRole('button', { name: 'Open the full article in a dialog' }).click();
  const dialog = page.locator('dialog.reader');
  const chat = dialog.getByRole('complementary', { name: 'Chat' });
  await expect(chat).toBeVisible();
  const outer = await dialog.boundingBox();
  await expect.poll(async () => (await chat.boundingBox()).x).toBeGreaterThanOrEqual(outer.x);
  await expect.poll(async () => (await chat.boundingBox()).y).toBeGreaterThanOrEqual(outer.y);
});

test('the log follows the answer while its end is in view, and stays where it is after scrolling up', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  await streamByHand(page);
  await ask(page, 'Explain at length');
  const log = panel(page).locator('.chat-log');
  const toEnd = () => log.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  await write(page, { text: 'A long line.\n'.repeat(80) });
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  expect(await toEnd()).toBeLessThan(5);

  await log.hover();
  await page.mouse.wheel(0, -5000);
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(0);
  await write(page, { text: 'The end.' });
  await expect(panel(page).getByText('The end.')).toHaveCount(1);
  expect(await log.evaluate((el) => el.scrollTop)).toBe(0);
});

test('Enter that confirms a conversion of an input method does not send, also in the way Safari reports it (keyCode 229 without isComposing)', async ({ page, app }) => {
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await chatIcon(page.locator('.preview')).click();
  const input = panel(page).getByLabel('Question');
  await input.fill('かんじ');
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true });
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 13, isComposing: true, bubbles: true });
  await expect(input).toHaveValue('かんじ');
  await expect(panel(page).locator('.chat-message')).toHaveCount(1);
});

test('the full-text dialog opened from a Home tile has the chat icon at its top, and the panel opens inside the dialog and cannot be dragged out of it', async ({ page, app }) => {
  saveChat(app, app.ids.weather, 'Will it rain?', 'On Sunday.');
  await page.goto('/');
  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  const dialog = page.locator('dialog.reader');
  await expect(dialog.locator('h1').first()).toHaveText('Weekend weather');

  await chatIcon(dialog).click();
  const chat = dialog.getByRole('complementary', { name: 'Chat' });
  await expect(chat.locator('.chat-message')).toHaveText(['Ask me anything about "Weekend weather".', 'Will it rain?', 'On Sunday.']);
  const [outer, inner] = [await dialog.boundingBox(), await chat.boundingBox()];
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  const head = chat.locator('.chat-head');
  const from = await head.boundingBox();
  await page.mouse.move(from.x + 60, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x - 3000, from.y - 3000, { steps: 5 });
  await page.mouse.up();
  const moved = await chat.boundingBox();
  expect(moved.x).toBeGreaterThanOrEqual(outer.x);
  expect(moved.y).toBeGreaterThanOrEqual(outer.y);
  expect(moved.x).toBeLessThan(outer.x + 5);
  await expect(dialog).toBeVisible();
  await chat.getByLabel('Question').fill('typing here does not trigger the shortcuts');
  await shot(page, 'chat-dialog');
});

test('with no LLM model chosen there is no chat icon, in the preview or in the full-text dialog', async ({ page, app }) => {
  chooseLlm(app.db, 'none', 'none');
  await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
  await expect(page.locator('.preview').getByRole('button', { name: 'Add bookmark' })).toBeVisible();
  await expect(chatIcon(page)).toHaveCount(0);
  await page.goto('/');
  await page.locator('.tile', { hasText: 'Weekend weather' }).click();
  await expect(page.locator('dialog.reader').getByRole('button', { name: 'Add bookmark' })).toBeVisible();
  await expect(chatIcon(page)).toHaveCount(0);
});

test('saved chats are deleted from the "…" menu of the LLM model section of the settings after a confirmation, for all articles at once', async ({ page, app }) => {
  saveChat(app, app.ids.lambda, 'q', 'a');
  saveChat(app, app.ids.weather, 'q', 'a');
  const count = () => app.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n;
  await page.goto('/settings');
  const button = {
    click: async () => {
      await page.getByRole('button', { name: 'Saved summaries and chats' }).click();
      await page.getByRole('menuitem', { name: 'Delete saved chats' }).click();
    },
  };

  page.once('dialog', (dialog) => dialog.dismiss());
  await button.click();
  expect(count()).toBe(4);

  page.once('dialog', (dialog) => dialog.accept());
  await button.click();
  await expect(page.getByText('Deleted saved chats. Articles that had one: 2.')).toBeVisible();
  expect(count()).toBe(0);
  expect(app.db.prepare('SELECT COUNT(*) AS n FROM articles').get().n).toBeGreaterThan(0);
});

test.describe('when the viewport is 720px wide or less', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('the chat panel spans the bottom of the screen and does not move when dragged', async ({ page, app }) => {
    await page.goto(`/feeds/${app.ids.alpha}/articles/${app.ids.lambda}`);
    await chatIcon(page.locator('.preview')).click();
    const box = await panel(page).boundingBox();
    expect([Math.round(box.x), Math.round(box.width), Math.round(box.y + box.height)]).toEqual([0, 390, 800]);
    const head = panel(page).locator('.chat-head');
    const at = await head.boundingBox();
    await page.mouse.move(at.x + 60, at.y + 12);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y - 200, { steps: 5 });
    await page.mouse.up();
    expect(Math.round((await panel(page).boundingBox()).y)).toBe(Math.round(box.y));
    await shot(page, 'chat-narrow');
  });
});

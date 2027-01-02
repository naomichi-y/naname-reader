import { test, expect, sidebar, chooseLlm } from './fixtures.js';

const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};
const sourceOf = (app, id, title) => ({ id, title, feed: 'Alpha News' });
const save = (app, question, answer, sources = []) => {
  const insert = app.db.prepare('INSERT INTO ask_messages (role, content, sources, at) VALUES (?, ?, ?, ?)');
  insert.run('user', question, '[]', Date.now());
  insert.run('assistant', answer, JSON.stringify(sources), Date.now());
};
const ndjson = (lines) => ({ contentType: 'application/x-ndjson', body: lines.map((line) => `${JSON.stringify(line)}\n`).join('') });
const answerWith = (page, lines, onAsked = () => {}) =>
  page.route('**/api/ask', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    onAsked();
    return route.fulfill(ndjson(lines));
  });
const exchange = (question, answer, { id = 1, request = null } = {}) => [{ id, role: 'user', content: question, sources: [], request_id: request }, { id: id + 1, role: 'assistant', content: answer, sources: [] }];
// Stands in for the whole server: GET answers with the state, the others with what the test gives
const standIn = async (page, state, { onPost, onDelete }) =>
  page.route(/\/api\/ask(\?|$)/, async (route) => {
    const method = route.request().method();
    if (method === 'POST') {
      const reply = await onPost(route.request().postDataJSON().request_id);
      return reply ? route.fulfill(reply) : route.abort();
    }
    if (method === 'DELETE') return route.fulfill(await onDelete());
    if (state.down) return route.abort();
    if (state.failing) return route.fulfill({ status: 500, json: { error: 'Broken' } });
    return route.fulfill({ json: { messages: state.messages, more: state.more, running: state.running, answered: state.answered ?? state.messages.some((m) => m.request_id && m.request_id === new URL(route.request().url()).searchParams.get('request')) } });
  });
const row = (page) => sidebar(page).getByRole('button', { name: 'Ask your articles' });
const messages = (page) => page.locator('.ask .chat-message');
const send = (page) => page.getByRole('button', { name: 'Send' });
const ask = async (page, question) => {
  await page.getByLabel('Question').fill(question);
  await expect(send(page)).toBeEnabled();
  await page.keyboard.press('Enter');
};

test('the screen opened from the sidebar shows the saved conversation, with the title of each cited article once, below the first paragraph or list item that cites it; a deleted one is not a link', async ({ page, app }) => {
  const { lambda, budget } = app.ids;
  save(app, 'What changed?', `Two things [${budget}][${lambda}], and one more [${budget}] [99999].\n\nIn short:\n• Old news [88888]. According to [88888], so.\n• Mixed [${lambda}, 99999].`, [
    sourceOf(app, budget, 'Budget plan for next year'),
    sourceOf(app, lambda, 'AWS Lambda update'),
    sourceOf(app, 88888, 'Gone article'),
  ]);
  await page.goto('/');
  await row(page).click();
  await expect(page).toHaveURL('/ask');
  await expect(messages(page)).toHaveText([/^Ask me anything about the articles saved here/, 'What changed?', /^Two things, and one more \[99999\]\./]);
  await expect(page.locator('.ask-block')).toHaveText([
    'Two things, and one more [99999].Budget plan for next yearAWS Lambda update',
    'In short:',
    '• Old news. According to [source](deleted), so.Gone article(deleted)',
    '• Mixed [99999].',
  ]);
  await expect(page.locator('.ask-heading')).toHaveText(['In short:']);
  await expect(page.locator('.ask-block').nth(2).getByRole('button')).toHaveCount(0);
  await shot(page, 'ask');
});

test('a citation is taken out only at the end of a statement; any other stays as a small link, so that no sentence gets a gap', async ({ page, app }) => {
  const { lambda: a, budget: b } = app.ids;
  const cases = [
    [`The timeout was raised [${a}], [${b}].`, 'The timeout was raised.'],
    [`Costs fall [${a}] and [${b}]. It rose ([${a}]).`, 'Costs fall. It rose.'],
    [`It rose [${a}], [${b}], and [${a}]. You must opt now [${a}]; it is late.`, 'It rose. You must opt now; it is late.'],
    [`上限が延びました[${a}]、[${b}]。発表[${a}]、そして値下げ[${b}]。`, '上限が延びました。発表、そして値下げ。'],
    [`Last. [${a}]`, 'Last.'],
    [`[${b}]\nOn its own line.`, 'On its own line.'],
    [`• [${a}]`, '• AWS Lambda update'],
    [`According to [${a}], the limit is 15 minutes. So says [${b}] too (see [${a}]).`, 'According to [source], the limit is 15 minutes. So says [source] too (see [source]).'],
    [`The limit rose [${a}], and [${b}] reports a fall.`, 'The limit rose [source], and [source] reports a fall.'],
    [`[${a}] and [${b}] found it. In [${a}], AWS said so. [${b}], published on Monday, agrees.`, '[source] and [source] found it. In [source], AWS said so. [source], published on Monday, agrees.'],
    [`詳細は[${a}]を参照。発表[${b}]によると増えます。[${a}]も同様です。`, '詳細は[source]を参照。発表[source]によると増えます。[source]も同様です。'],
    [`1. [${b}]`, '1. Budget plan'],
    [`[${a}]\nThe limit rose [${b}].`, 'The limit rose.'],
    [`Source: [${a}]`, 'Source: [source]'],
    [`The best articles are [${a}] and [${b}]. It fell ([${a}], published Monday; e.g. [${b}]).`, 'The best articles are [source] and [source]. It fell ([source], published Monday; e.g. [source]).'],
    [`詳細は記事[${a}]。「[${b}]」です。`, '詳細は記事[source]。「[source]」です。'],
    [`Latest reports\n[${a}]: costs fall.`, 'Latest reports\n[source]: costs fall.'],
    [`He said "costs fall" [${a}]. AWS released reports [${b}].`, 'He said "costs fall". AWS released reports.'],
    [`Meanwhile [${a}] "strongly" denies it, see "[${b}]".`, 'Meanwhile [source] "strongly" denies it, see "[source]".'],
    [`料金は上がったが[${a}]、利用は増えた[${b}]。`, '料金は上がったが、利用は増えた。'],
    [`It rose.\n[${a}]\nIt fell.`, 'It rose.\nIt fell.'],
    [`  [${a}]\n[${b}]\nIt fell.`, 'It fell.'],
    [`It rose (source [${a}]; see also [${b}]), cf. [${a}].`, 'It rose (source [source]; see also [source]), cf. [source].'],
    [`発表は"[${a}]"です。料金の違いが[${b}]。増えていませんが[${a}]、減った。`, '発表は"[source]"です。料金の違いが[source]。増えていませんが、減った。'],
    [`• [${a}]\nCosts fall.`, '• Costs fall.'],
    [`• First\n [${a}]\nmore`, '• First\nmore'],
    [`• [${b}]: costs fall.`, '• [source]: costs fall.'],
  ];
  save(app, 'What changed?', cases.map(([answer]) => answer).join('\n\n'), [sourceOf(app, a, 'AWS Lambda update'), sourceOf(app, b, 'Budget plan')]);
  await page.goto('/ask');
  await expect(page.locator('.ask-block')).toHaveCount(cases.length);
  const text = await page.locator('.ask-block').evaluateAll((blocks) => blocks.map((block) => [...block.childNodes].filter((node) => node.nodeName !== 'UL').map((node) => node.textContent).join('')));
  expect(text).toEqual(cases.map(([, shown]) => shown));
  await page.getByRole('button', { name: '[source] AWS Lambda update' }).first().click();
  await expect(page.locator('dialog.reader h1')).toHaveText('AWS Lambda update');
});

test('a long group of citations whose parenthesis is never closed does not freeze the screen', async ({ page, app }) => {
  const { lambda } = app.ids;
  save(app, 'What changed?', `Many things (${`[${lambda}] `.repeat(40)}and more`, [sourceOf(app, lambda, 'AWS Lambda update')]);
  await page.goto('/ask');
  await expect(messages(page).last()).toContainText('Many things', { timeout: 5000 });
});

test('citations without their closing bracket do not freeze an answer while it is written, and one at its end is not shown yet', async ({ page, app }) => {
  const { lambda } = app.ids;
  const end = `[${lambda}] ([${lambda}], and [${lambda}], [${lambda}`;
  await page.addInitScript((lines) => {
    const { fetch } = window;
    window.fetch = (url, options) => {
      if (options?.method !== 'POST' || !String(url).endsWith('/api/ask')) return fetch(url, options);
      const body = new ReadableStream({ start: (stream) => stream.enqueue(new TextEncoder().encode(lines)) });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/x-ndjson' } }));
    };
  }, ndjson([{ sources: [sourceOf(app, lambda, 'AWS Lambda update')], found: 1 }, { text: `Broken ${'[1 '.repeat(40)}${' '.repeat(50000)}${`[${lambda}] `.repeat(5000)}text. The timeout rose ${end}` }]).body);
  await page.goto('/ask');
  await ask(page, 'What changed?');
  await expect(messages(page).last()).toHaveText(/^Broken .*text\. The timeout rose$/, { timeout: 5000 });
});

test('a paragraph of nothing but articles already listed leaves no gap', async ({ page, app }) => {
  const { lambda } = app.ids;
  save(app, 'What changed?', `It rose [${lambda}].\n\n[${lambda}]\n\nNext`, [sourceOf(app, lambda, 'AWS Lambda update')]);
  await page.goto('/ask');
  await expect(page.locator('.ask-block')).toHaveText([/^It rose\./, 'Next']);
});

test('a sentence right before a list is not a heading', async ({ page, app }) => {
  save(app, 'What matters?', 'The articles do not say.\n• Latency\n\n（記事にはない情報です。）\n• Price\n\n社長は「値上げします。」\n• Lambda\n\nMain vendors (Apple Inc.)\n• Apple');
  await page.goto('/ask');
  await expect(page.locator('.ask-item')).toHaveCount(4);
  await expect(page.locator('.ask-heading')).toHaveText(['Main vendors (Apple Inc.)']);
});

test('a source has the thumbnail of its article; without an image, or when it cannot be loaded, only the title', async ({ page, app }) => {
  const { lambda, budget } = app.ids;
  const image = app.db.prepare('UPDATE articles SET image_url = ? WHERE id = ?');
  const gone = Number(app.db.prepare("INSERT INTO articles (feed_id, guid, title, published_at, created_at, image_url) SELECT feed_id, 'broken', 'Broken', 0, 0, 'http://127.0.0.1/broken.png' FROM articles WHERE id = ?").run(lambda).lastInsertRowid);
  image.run('http://127.0.0.1/thumb.svg', lambda);
  image.run(null, budget);
  await page.route('**/thumb.svg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="teal"/></svg>' }));
  await page.route('**/broken.png', (route) => route.fulfill({ status: 404 }));
  save(app, 'What changed?', `Three things [${lambda}][${budget}][${gone}].`, [sourceOf(app, lambda, 'AWS Lambda update'), sourceOf(app, budget, 'Budget plan'), sourceOf(app, gone, 'Broken')]);
  await page.goto('/ask');
  const sources = page.locator('.ask-sources li');
  await expect(sources).toHaveText(['AWS Lambda update', 'Budget plan', 'Broken']);
  await expect(page.locator('.ask-sources img')).toHaveCount(1);
  const box = await sources.first().locator('img').boundingBox();
  expect([box.width, box.height]).toEqual([48, 32]);
});

test('a cited article opens in the full-text dialog over the conversation, with its own URL; the browser Back closes it and a reload opens it again', async ({ page, app }) => {
  const { lambda } = app.ids;
  app.db.prepare('UPDATE articles SET full_html = content_html WHERE id = ?').run(lambda);
  save(app, 'What changed?', `The timeout [${lambda}].`, [sourceOf(app, lambda, 'AWS Lambda update')]);
  await page.goto('/ask');
  await messages(page).getByRole('button', { name: 'AWS Lambda update' }).click();
  const dialog = page.locator('dialog.reader');
  await expect(dialog.locator('h1')).toHaveText('AWS Lambda update');
  await expect(page).toHaveURL(`/ask/articles/${lambda}`);
  await page.reload();
  await expect(dialog.locator('h1')).toHaveText('AWS Lambda update');
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL('/ask');
  await expect(messages(page).last()).toContainText('The timeout');
});

test('a question is sent with Enter and replaced by the saved conversation; a failure shows the reason and puts the question back', async ({ page, app }) => {
  const { lambda } = app.ids;
  const sources = [sourceOf(app, lambda, 'AWS Lambda update')];
  await answerWith(page, [
    { sources, found: 1 },
    { text: `The timeout [${lambda}].` },
    { messages: [{ id: 1, role: 'user', content: 'What changed?', sources: [] }, { id: 2, role: 'assistant', content: `The timeout [${lambda}].`, sources: [{ ...sources[0], available: true }] }] },
  ], () => save(app, 'What changed?', `The timeout [${lambda}].`, sources));
  await page.goto('/ask');
  await expect(send(page)).toBeDisabled();
  await ask(page, 'What changed?');
  await expect(messages(page)).toHaveText([/^Ask me/, 'What changed?', /^The timeout\./]);
  await expect(page.getByLabel('Question')).toHaveValue('');

  await answerWith(page, [{ error: 'No saved article matched the question. Try other words or another period' }]);
  await ask(page, 'Anything on Zig?');
  await expect(page.locator('.ask .dialog-error')).toHaveText('No saved article matched the question. Try other words or another period');
  await expect(page.getByLabel('Question')).toHaveValue('Anything on Zig?');
  await expect(messages(page)).toHaveCount(3);
});

test('an answer goes on being written while another screen is open', async ({ page }) => {
  let answer;
  const ready = new Promise((resolve) => (answer = resolve));
  await page.route('**/api/ask', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await ready;
    await route.fulfill({
      contentType: 'application/x-ndjson',
      body: `${JSON.stringify({ messages: [{ id: 1, role: 'user', content: 'Slow one', sources: [] }, { id: 2, role: 'assistant', content: 'Done.', sources: [] }] })}\n`,
    });
  });
  await page.goto('/ask');
  await ask(page, 'Slow one');
  await expect(page.locator('.ask .chat-status')).toHaveText('Looking for articles…');
  await expect(page.getByRole('button', { name: 'Clear conversation' })).toHaveCount(0);
  await sidebar(page).getByRole('button', { name: 'Bookmarks' }).click();
  await expect(page).toHaveURL('/bookmarks');
  await row(page).click();
  await expect(page.locator('.ask .chat-status')).toHaveText('Looking for articles…');
  answer();
  await expect(messages(page).last()).toHaveText('Done.');
});

test('an answer that arrives after the screen was opened again ends the waiting at once', async ({ page }) => {
  const saved = [{ id: 1, role: 'user', content: 'Slow one', sources: [] }, { id: 2, role: 'assistant', content: 'Done.', sources: [] }];
  let answer;
  const ready = new Promise((resolve) => (answer = resolve));
  let asked = false;
  await page.route('**/api/ask', async (route) => {
    if (route.request().method() !== 'POST') return asked ? route.fulfill({ json: { messages: [], running: true } }) : route.fallback();
    asked = true;
    await ready;
    await route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ messages: saved })}\n` });
  });
  await page.goto('/ask');
  await ask(page, 'Slow one');
  await expect(page.locator('.ask .chat-status')).toBeVisible();
  await sidebar(page).getByRole('button', { name: 'Bookmarks' }).click();
  await expect(page).toHaveURL('/bookmarks');
  const reopened = page.waitForResponse((res) => res.url().endsWith('/api/ask') && res.request().method() === 'GET');
  await row(page).click();
  await reopened;
  answer();
  await expect(messages(page).last()).toHaveText('Done.');
  await expect(page.getByRole('button', { name: 'Clear conversation' })).toBeEnabled();
});

test('a question refused because another tab is waiting for an answer shows that answer once it is saved, and the refusal goes away', async ({ page }) => {
  const server = { messages: [], running: false };
  await standIn(page, server, {
    onPost: () => {
      server.running = true;
      return { status: 409, json: { error: 'An answer is still being written. Wait for it to finish' } };
    },
  });
  await page.goto('/ask');
  await ask(page, 'Mine');
  await expect(page.locator('.ask .dialog-error')).toContainText('still being written');
  await expect(page.locator('.ask .chat-status')).toBeVisible();
  Object.assign(server, { messages: exchange('From the other tab', 'Done.'), running: false });
  await expect(messages(page).last()).toHaveText('Done.');
  await expect(page.locator('.ask .dialog-error')).toHaveCount(0);
  await expect(page.getByLabel('Question')).toHaveValue('Mine');
});

for (const [name, before, reply] of [['', [], ndjson([{ text: 'Do' }])], [' also when nothing of the answer had arrived', [], null], [' also when another tab cleared the conversation meanwhile', exchange('Old', 'Old answer.', { id: 7 }), ndjson([{ text: 'Do' }])]]) {
  test(`an answer that was saved although the connection was lost is shown, and its question leaves the input${name}`, async ({ page }) => {
    const server = { messages: before, running: false };
    await standIn(page, server, {
      onPost: (request) => {
        server.messages = exchange('Mine', 'Done.', { request });
        return reply;
      },
    });
    await page.goto('/ask');
    await ask(page, 'Mine');
    await expect(messages(page)).toHaveText([/^Ask me/, 'Mine', 'Done.']);
    await expect(page.locator('.ask .dialog-error')).toHaveCount(0);
    await expect(page.getByLabel('Question')).toHaveValue('');
  });
}

test('a saved answer that is no longer on the page, because other tabs asked many questions since, still takes its question out of the input', async ({ page, app }) => {
  await page.route('**/api/ask', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    save(app, 'Mine', 'Done.');
    app.db.prepare("UPDATE ask_messages SET request_id = ? WHERE content = 'Mine'").run(route.request().postDataJSON().request_id);
    for (let i = 1; i <= 25; i++) save(app, `Other ${i}`, `Answer ${i}`);
    return route.abort();
  });
  await page.goto('/ask');
  await ask(page, 'Mine');
  await expect(messages(page).last()).toHaveText('Answer 25');
  await expect(page.locator('.ask .dialog-error')).toHaveCount(0);
  await expect(page.getByLabel('Question')).toHaveValue('');
});

test('while the server cannot be reached after a lost connection nothing can be sent, and the saved answer is shown once it can; a question typed meanwhile stays', async ({ page }) => {
  const server = { messages: [], running: false };
  let drop;
  const dropped = new Promise((resolve) => (drop = resolve));
  await standIn(page, server, {
    onPost: async (request) => {
      await dropped;
      Object.assign(server, { messages: exchange('Mine', 'Done.', { request }), down: true });
      return ndjson([{ text: 'Do' }]);
    },
  });
  await page.goto('/ask');
  await ask(page, 'Mine');
  await page.getByLabel('Question').fill('Next');
  drop();
  await expect(page.locator('.ask .dialog-error')).toContainText('interrupted');
  await expect(send(page)).toBeDisabled();
  server.down = false;
  await expect(messages(page).last()).toHaveText('Done.');
  await expect(page.locator('.ask .dialog-error')).toHaveCount(0);
  await expect(page.getByLabel('Question')).toHaveValue('Next');
  await expect(send(page)).toBeEnabled();
});

test('a question that failed is not taken for answered because the same one was answered before', async ({ page }) => {
  const server = { messages: exchange('Mine', 'Last week.'), running: false, failing: true };
  await standIn(page, server, {
    onPost: () => {
      server.failing = false;
      return ndjson([{ error: 'The model failed' }]);
    },
  });
  await page.goto('/ask');
  await ask(page, 'Mine');
  await expect(messages(page).last()).toHaveText('Last week.');
  await expect(page.locator('.ask .dialog-error')).toHaveText('The model failed');
  await expect(page.getByLabel('Question')).toHaveValue('Mine');
});

test('clearing that is refused because another tab is waiting for an answer shows that answer once it is saved', async ({ page }) => {
  const server = { messages: exchange('Old', 'Old answer.'), running: false };
  await standIn(page, server, {
    onDelete: () => {
      server.running = true;
      return { status: 409, json: { error: 'An answer is still being written. Wait for it to finish' } };
    },
  });
  await page.goto('/ask');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await expect(page.locator('.ask .dialog-error')).toContainText('still being written');
  await expect(page.locator('.ask .chat-status')).toBeVisible();
  Object.assign(server, { messages: [...server.messages, ...exchange('New', 'Done.', { id: 3 })], running: false });
  await expect(messages(page).last()).toHaveText('Done.');
  await expect(page.locator('.ask .dialog-error')).toHaveCount(0);
});

test('only the last 20 exchanges are shown at first; the earlier ones are added above without moving what is read, and stay when a question is answered', async ({ page, app }) => {
  for (let i = 1; i <= 25; i++) save(app, `Question ${i}`, `Answer ${i}`);
  await page.goto('/ask');
  const earlier = page.getByRole('button', { name: 'Show earlier messages' });
  await expect(messages(page)).toHaveCount(40);
  await expect(messages(page).first()).toHaveText('Question 6');
  await earlier.scrollIntoViewIfNeeded();
  const before = (await page.locator('.chat-message', { hasText: /^Question 6$/ }).boundingBox()).y;
  await earlier.click();
  await expect(messages(page)).toHaveCount(51);
  await expect(messages(page).nth(1)).toHaveText('Question 1');
  await expect(earlier).toHaveCount(0);
  expect(Math.abs((await page.locator('.chat-message', { hasText: /^Question 6$/ }).boundingBox()).y - before)).toBeLessThan(3);

  const last = app.db.prepare('SELECT id, role, content, at FROM ask_messages WHERE id > 12 ORDER BY id').all().map((m) => ({ ...m, sources: [] }));
  await answerWith(page, [{ messages: [...last, ...exchange('New', 'Done.', { id: 51 })], more: true }]);
  await ask(page, 'New');
  await expect(messages(page)).toHaveCount(53);
  await expect(messages(page).last()).toHaveText('Done.');
});

for (const [name, cleared] of [['were added', false], ['were added after clearing it', true]]) {
  test(`when more exchanges than are shown at first ${name} in another tab, only the last ones are shown, with the button for the earlier ones`, async ({ page, app }) => {
    for (let i = 1; i <= 5; i++) save(app, `Question ${i}`, `Answer ${i}`);
    await page.goto('/ask');
    await expect(messages(page)).toHaveCount(11);
    if (cleared) app.db.exec('DELETE FROM ask_messages');
    for (let i = 1; i <= 25; i++) save(app, `Later ${i}`, `Answer ${i}`);
    await sidebar(page).getByRole('button', { name: 'Bookmarks' }).click();
    await expect(page).toHaveURL('/bookmarks');
    await row(page).click();
    await expect(messages(page).last()).toHaveText('Answer 25');
    await expect(messages(page)).toHaveCount(40);
    await expect(messages(page).first()).toHaveText('Later 6');
    await expect(page.getByRole('button', { name: 'Show earlier messages' })).toBeVisible();
  });
}

for (const [name, later] of [['', 0], [' and another one begun', 8]]) {
  test(`"Show earlier messages" after the conversation was cleared in another tab${name} shows what is saved now`, async ({ page, app }) => {
    for (let i = 1; i <= 25; i++) save(app, `Question ${i}`, `Answer ${i}`);
    await page.goto('/ask');
    await expect(messages(page)).toHaveCount(40);
    app.db.exec('DELETE FROM ask_messages');
    for (let i = 1; i <= later; i++) save(app, `Later ${i}`, `Answer ${i}`);
    await page.getByRole('button', { name: 'Show earlier messages' }).click();
    await expect(messages(page)).toHaveCount(1 + later * 2);
    await expect(page.locator('.chat-message', { hasText: /^Question/ })).toHaveCount(0);
  });
}

test('"Show earlier messages" works also when the conversation is loaded again meanwhile', async ({ page, app }) => {
  for (let i = 1; i <= 25; i++) save(app, `Question ${i}`, `Answer ${i}`);
  let load;
  const ready = new Promise((resolve) => (load = resolve));
  await page.route('**/api/ask?before=*', async (route) => {
    await ready;
    return route.fallback();
  });
  await page.goto('/ask');
  await page.getByRole('button', { name: 'Show earlier messages' }).click();
  await sidebar(page).getByRole('button', { name: 'Bookmarks' }).click();
  await expect(page).toHaveURL('/bookmarks');
  const reopened = page.waitForResponse((res) => res.url().endsWith('/api/ask'));
  await row(page).click();
  await reopened;
  await expect(messages(page)).toHaveCount(40);
  const first = page.locator('.chat-message', { hasText: /^Question 6$/ });
  await page.locator('.ask-log').evaluate((log) => (log.scrollTop = 0));
  const before = (await first.boundingBox()).y;
  load();
  await expect(messages(page)).toHaveCount(51);
  expect(Math.abs((await first.boundingBox()).y - before)).toBeLessThan(40);
});

test('the reason why the earlier messages could not be loaded goes away when the conversation is cleared', async ({ page, app }) => {
  for (let i = 1; i <= 25; i++) save(app, `Question ${i}`, `Answer ${i}`);
  await page.route('**/api/ask?before=*', (route) => route.fulfill({ status: 500, json: { error: 'Broken' } }));
  await page.goto('/ask');
  await page.getByRole('button', { name: 'Show earlier messages' }).click();
  await expect(page.locator('.ask .dialog-error')).toHaveText('Broken');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await expect(messages(page)).toHaveCount(1);
  await expect(page.locator('.ask .dialog-error')).toHaveCount(0);
});

test('the greeting, which begins the conversation, is not shown before the conversation is loaded', async ({ page }) => {
  let load;
  const ready = new Promise((resolve) => (load = resolve));
  await page.route('**/api/ask', async (route) => {
    await ready;
    return route.fallback();
  });
  await page.goto('/ask');
  await expect(page.locator('.ask .chat-status')).toBeVisible();
  await expect(messages(page)).toHaveCount(0);
  load();
  await expect(messages(page)).toHaveText([/^Ask me/]);
});

test('"Clear conversation" deletes the conversation after a confirmation', async ({ page, app }) => {
  save(app, 'What changed?', 'Nothing.');
  await page.goto('/ask');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await expect(messages(page)).toHaveCount(3);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await expect(messages(page)).toHaveCount(1);
  await expect.poll(() => app.db.prepare('SELECT COUNT(*) AS n FROM ask_messages').get().n).toBe(0);
});

test('no question can be sent while the conversation is being cleared', async ({ page, app }) => {
  save(app, 'What changed?', 'Nothing.');
  let finish;
  const ready = new Promise((resolve) => (finish = resolve));
  await page.route('**/api/ask', async (route) => {
    if (route.request().method() === 'DELETE') await ready;
    return route.fallback();
  });
  await page.goto('/ask');
  await page.getByLabel('Question').fill('Next');
  await expect(send(page)).toBeEnabled();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await expect(send(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Clear conversation' })).toBeDisabled();
  finish();
  await expect(messages(page)).toHaveCount(1);
  await expect(send(page)).toBeEnabled();
});

test('with no LLM model chosen, the sidebar has no row for it and the screen asks to choose a model', async ({ page, app }) => {
  chooseLlm(app.db, 'none', 'none');
  await page.goto('/ask');
  await expect(page.locator('.ask .dialog-error')).toContainText('No LLM model is chosen');
  await expect(page.getByLabel('Question')).toHaveCount(0);
  await expect(row(page)).toHaveCount(0);
});

test('the "AI features" tab of Analytics counts the questions together with the other uses of the LLM, a search for an answered question not twice', async ({ page, app }) => {
  const add = app.db.prepare("INSERT INTO summary_calls (at, label, model, input_tokens, output_tokens, kind) VALUES (?, 'x', 'global.anthropic.claude-sonnet-5-6', 1, 1, ?)");
  for (const kind of ['summary', 'recommend', 'recommend_articles', 'chat', 'ask_search', 'ask']) add.run(Date.now(), kind);
  await page.goto('/analytics');
  await page.getByRole('tab', { name: 'AI features' }).click();
  await expect(page).toHaveURL('/analytics/summary');
  await expect(page.locator('.stat strong').first()).toHaveText('5');
  await shot(page, 'analytics');
});

test.describe('on a narrow screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('the conversation and the input fit the width', async ({ page, app }) => {
    save(app, 'What changed in the serverless world lately, in a few words?', `In short:\n• ${'A long answer. '.repeat(40)}[${app.ids.lambda}][88888]`, [sourceOf(app, app.ids.lambda, 'AWS Lambda update with a very long title '.repeat(4)), sourceOf(app, 88888, 'Gone article with a very long title '.repeat(4))]);
    await page.goto('/ask');
    await expect(messages(page)).toHaveCount(3);
    const box = await send(page).boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(800);
    expect(await page.locator('.ask-log').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const item = await page.locator('.ask-item').boundingBox();
    const source = await page.locator('.ask-sources button').first().boundingBox();
    expect(source.y).toBeGreaterThan(item.y + 20);
    expect(source.x + source.width).toBeLessThanOrEqual(item.x + item.width + 1);
    const mark = await page.getByText('(deleted)').boundingBox();
    expect(mark.x + mark.width).toBeLessThanOrEqual(item.x + item.width + 1);
    await shot(page, 'ask-narrow');
  });
});

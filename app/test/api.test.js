// Feed URLs are internal addresses (fetching is always refused) so that nothing goes out to the network
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { sessionCookie, TEST_USER } from './helpers/session.js';
import ja from '../server/locales/ja.js';
import { parseOpml } from '../server/opml.js';

const SECRET = 'api-test-session-secret-0123456789-abcdef';
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const now = Date.now();

let server;
let base;
let db;
const ids = {};
const initial = {};
const MODEL = 'global.anthropic.claude-sonnet-5-6';
const chooseLlm = () => db.exec(`UPDATE settings SET value = '${MODEL}' WHERE key = 'llm_model'; UPDATE settings SET value = 'llm' WHERE key = 'translate_engine'`);

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function call(path, { method = 'GET', json, body, headers = {}, auth = true } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(auth ? { cookie: sessionCookie(SECRET) } : {}),
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: json ? JSON.stringify(json) : body,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, headers: res.headers };
}

const insert = (table, row) => {
  const columns = Object.keys(row);
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
  return Number(lastInsertRowid);
};
const feed = (row) =>
  insert('feeds', { title: '', icon_url: 'http://127.0.0.1/icon.png', last_fetched_at: now - 1000, created_at: now, ...row });
// Set image_checked_at so the app does not go looking for a thumbnail
const article = (row) =>
  insert('articles', { guid: `${row.feed_id}-${row.title}`, snippet: '', content_html: '', created_at: now, image_checked_at: now, ...row });

const ENGLISH_BODY = `<p>${'This article is written entirely in English so the reader shows a translation pane. '.repeat(3)}</p>`;

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}/api`;
  const dbPath = join(mkdtempSync(join(tmpdir(), 'naname-reader-api-')), 'test.db');
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DB_PATH: dbPath,
      SESSION_SECRET: SECRET,
      // Keep the app from fetching unit prices from the AWS price list
      PRICE_LOOKUP: 'off',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => String(chunk).includes('listening') && resolve());
    server.on('exit', (code) => reject(new Error(`The server did not start (${code})`)));
  });
  // Insert data after the first automatic fetch, 5 seconds after startup, has finished (so fetch status is not rewritten midway)
  await sleep(6000);

  db = new DatabaseSync(dbPath);
  for (const key of ['llm_model', 'translate_engine']) initial[key] = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  chooseLlm();
  insert('users', TEST_USER);
  ids.news = insert('categories', { name: 'News', created_at: now });
  ids.tech = insert('categories', { name: 'Tech', created_at: now });
  ids.empty = insert('categories', { name: 'Empty', created_at: now });
  ids.alpha = feed({ url: 'http://127.0.0.1/alpha.xml', title: 'Alpha Blog', category_id: ids.news });
  ids.beta = feed({ url: 'http://127.0.0.1/beta.xml', title: 'Beta', category_id: ids.tech, last_fetched_at: now - 5000, last_error: 'HTTP 500' });
  ids.gamma = feed({ url: 'http://127.0.0.1/gamma.xml', title: 'Gamma', category_id: null, last_fetched_at: null });

  ids.lambda = article({ feed_id: ids.alpha, title: 'AWS Lambda update', snippet: 'A serverless topic', url: 'http://127.0.0.1/a/1', published_at: now - 1 * HOUR });
  ids.old = article({ feed_id: ids.alpha, title: 'Progress is 100%', published_at: now - 3 * DAY, read_at: now - DAY });
  ids.k8s = article({ feed_id: ids.beta, title: 'Kubernetes tips', author: 'lambda fan', published_at: now - 2 * HOUR });
  ids.english = article({ feed_id: ids.beta, title: 'An English headline for the reader', content_html: ENGLISH_BODY, published_at: now - 5 * HOUR });
  ids.gammaNews = article({ feed_id: ids.gamma, title: 'News from Gamma', translated_title: 'Translated title', published_at: now - 30 * HOUR });

});

after(() => {
  db?.close();
  server?.kill();
});

const titles = (list) => list.map((item) => item.title);
const row = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);

test('returns 401 when not logged in', async () => {
  const res = await call('/feeds', { auth: false });
  assert.equal(res.status, 401);
});

test('responses carry security headers and are not kept by the browser', async () => {
  const { headers } = await call('/feeds');
  assert.match(headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(headers.get('strict-transport-security'), 'max-age=31536000');
  assert.equal(headers.get('x-robots-tag'), 'noindex');
});

test('a body that is too large is rejected with 413', async () => {
  const res = await call('/opml', { method: 'POST', body: 'x'.repeat(5 * 1024 * 1024 + 1), headers: { 'content-type': 'text/xml' } });
  assert.deepEqual([res.status, res.data.error], [413, 'The submitted data is too large']);
});

test('how an article became read is recorded: one at a time, or with "mark all as read"; marking it unread clears it', async () => {
  const feedId = feed({ url: 'http://127.0.0.1/read-by.xml', title: 'Read by' });
  const one = article({ feed_id: feedId, title: 'Read one', published_at: now });
  const rest = article({ feed_id: feedId, title: 'Read rest', published_at: now });
  const readBy = (id) => db.prepare('SELECT read_by FROM articles WHERE id = ?').get(id).read_by;
  try {
    await call(`/articles/${one}/read`, { method: 'POST', json: { read: true } });
    assert.equal(readBy(one), 'article');
    await call('/mark-read', { method: 'POST', json: { feed_id: feedId } });
    assert.deepEqual([readBy(one), readBy(rest)], ['article', 'list']);
    await call(`/articles/${rest}/read`, { method: 'POST', json: { read: false } });
    assert.equal(readBy(rest), null);
  } finally {
    db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
  }
});

test('recommended articles for Home start empty, need a login, and are refused with 400 with too few opened articles', async () => {
  for (const method of ['GET', 'POST']) assert.equal((await call('/home/recommended', { method, auth: false })).status, 401);
  const { status, data } = await call('/home/recommended');
  assert.equal(status, 200);
  assert.deepEqual([data.at, data.articles, data.running, data.days], [null, [], false, 7]);
  assert.equal((await call('/home/recommended', { method: 'POST' })).status, 400);
});

test('feed recommendations start empty and report how many opened articles there are; a search with too few opened articles is refused with 400, and both need a login', async () => {
  for (const method of ['GET', 'POST']) assert.equal((await call('/recommendations', { method, auth: false })).status, 401);
  const { status, data } = await call('/recommendations');
  assert.equal(status, 200);
  assert.deepEqual(data, { at: null, based_on: 0, candidates: 0, feeds: [], opened: 0, min_opened: 5, running: false, all_hidden: false, hidden: [] });
  const refused = await call('/recommendations', { method: 'POST' });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /at least 5/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM summary_calls WHERE kind = 'recommend'").get().n, 0);
});

test('the number of articles used for recommended feeds is chosen in the settings; it starts at 50 and unsupported values are rejected with 400', async () => {
  const before = (await call('/settings')).data;
  assert.deepEqual([before.recommend_articles, before.recommend_articles_choices], [50, [20, 50, 100, 200]]);
  try {
    const saved = await call('/settings', { method: 'PUT', json: { recommend_articles: 100 } });
    assert.deepEqual([saved.status, saved.data.recommend_articles], [200, 100]);
    for (const value of [30, '100', 0, null]) {
      assert.equal((await call('/settings', { method: 'PUT', json: { recommend_articles: value } })).status, 400, String(value));
    }
    assert.equal((await call('/settings')).data.recommend_articles, 100);
  } finally {
    db.exec("DELETE FROM settings WHERE key = 'recommend_articles'");
  }
});

test('returns 404 for an unknown API', async () => {
  assert.equal((await call('/no-such-endpoint')).status, 404);
});

test('feed list returns unread counts, latest article time, categories and the bookmark count', async () => {
  const { data } = await call('/feeds');
  const alpha = data.feeds.find((f) => f.id === ids.alpha);
  assert.equal(alpha.unread, 1);
  assert.equal(alpha.latest_article_at, now - 1 * HOUR);
  assert.equal(alpha.category_id, ids.news);
  assert.equal(data.feeds.find((f) => f.id === ids.beta).last_error, 'HTTP 500');
  assert.deepEqual(data.categories.map((c) => c.name), ['Empty', 'News', 'Tech'], 'sorted by name unless reordered');
  assert.equal(data.bookmarks, 0);
});

test('articles are returned newest first by published time', async () => {
  const { data } = await call('/articles');
  assert.deepEqual(data.articles.map((a) => a.id), [ids.lambda, ids.k8s, ids.english, ids.gammaNews, ids.old]);
  assert.equal(data.articles[0].feed_title, 'Alpha Blog');
  assert.equal(data.next, null);
});

test('articles can be filtered by unread only, feed, category and uncategorized', async () => {
  assert.ok(!(await call('/articles?unread=1')).data.articles.some((a) => a.id === ids.old));
  assert.deepEqual((await call(`/articles?feed_id=${ids.alpha}`)).data.articles.map((a) => a.id), [ids.lambda, ids.old]);
  assert.deepEqual((await call(`/articles?category_id=${ids.tech}`)).data.articles.map((a) => a.id), [ids.k8s, ids.english]);
  assert.deepEqual((await call('/articles?category_id=none')).data.articles.map((a) => a.id), [ids.gammaNews]);
});

test('next page is fetched as "older than this article" with no overlap and no gap', async () => {
  const first = (await call('/articles?limit=2')).data;
  assert.equal(first.articles.length, 2);
  assert.ok(first.next);
  const second = (await call(`/articles?limit=2&before=${first.next}`)).data;
  const third = (await call(`/articles?limit=2&before=${second.next}`)).data;
  assert.deepEqual(
    [...first.articles, ...second.articles, ...third.articles].map((a) => a.id),
    [ids.lambda, ids.k8s, ids.english, ids.gammaNews, ids.old],
  );
  assert.equal(third.next, null);
});

test('article detail is not treated as "no translation needed" until the source language is known', async () => {
  const { article } = (await call(`/articles/${ids.english}`)).data;
  assert.equal(article.same_language, false);
  assert.equal('is_foreign' in article, false, 'detection by character type was removed');
  assert.equal((await call('/articles/999999')).status, 404);
});

// Tests that change the language set it back to Japanese at the end so that other tests are not affected

test('translation language follows the display language until one is chosen, and the selectable languages are Japanese and English', async () => {
  const { data } = await call('/settings');
  assert.deepEqual([data.display_language, data.language], ['en', 'en']);
  assert.deepEqual(data.languages, [{ code: 'ja', name: 'Japanese' }, { code: 'en', name: 'English' }]);

  assert.equal((await call('/settings', { method: 'PUT', json: { display_language: 'ja' } })).data.language, 'ja');
  assert.equal((await call('/settings', { method: 'PUT', json: { display_language: 'en' } })).data.language, 'en');

  await call('/settings', { method: 'PUT', json: { language: 'ja' } });
  assert.equal((await call('/settings')).data.language, 'ja', 'once chosen, it no longer follows the display language');
});

test('translation language can be changed; an unsupported language is rejected with 400 and nothing changes', async () => {
  assert.equal((await call('/settings', { method: 'PUT', json: { language: 'en' } })).data.language, 'en');
  assert.equal((await call('/settings')).data.language, 'en');
  assert.equal((await call('/settings', { method: 'PUT', json: { language: 'fr' } })).status, 400);
  assert.equal((await call('/settings', { method: 'PUT', json: {} })).status, 400);
  assert.equal((await call('/settings')).data.language, 'en');
  await call('/settings', { method: 'PUT', json: { language: 'ja' } });
});

test('retention period for articles is chosen in settings; it starts at 90 days and unsupported values are rejected', async () => {
  const before = (await call('/settings')).data;
  assert.deepEqual([before.article_retention_days, before.article_retention_choices], [90, [30, 60, 90, 180, 365, 0]]);
  const saved = await call('/settings', { method: 'PUT', json: { article_retention_days: 0 } });
  try {
    assert.deepEqual([saved.status, saved.data.article_retention_days], [200, 0]);
    const refused = await call('/settings', { method: 'PUT', json: { article_retention_days: 7 } });
    assert.deepEqual([refused.status, refused.data.error], [400, 'That period is not available']);
    assert.equal((await call('/settings')).data.article_retention_days, 0);
  } finally {
    await call('/settings', { method: 'PUT', json: { article_retention_days: 90 } });
  }
});

test('theme is one of match system, light, dark, sky, violet and midnight; it starts as match system, and unsupported values are rejected and change nothing', async () => {
  const before = (await call('/settings')).data;
  assert.deepEqual([before.theme, before.themes], ['system', ['system', 'light', 'dark', 'sky', 'violet', 'midnight']]);

  const saved = await call('/settings', { method: 'PUT', json: { theme: 'dark' } });
  try {
    assert.deepEqual([saved.status, saved.data.theme, saved.data.display_language], [200, 'dark', 'en']);
    const refused = await call('/settings', { method: 'PUT', json: { theme: 'neon' } });
    assert.deepEqual([refused.status, refused.data.error], [400, 'That theme is not available']);
    assert.equal((await call('/settings', { method: 'PUT', json: { theme: 'light', display_language: 'fr' } })).status, 400);
    assert.equal((await call('/settings')).data.theme, 'dark');
  } finally {
    await call('/settings', { method: 'PUT', json: { theme: 'system' } });
  }
});

test('changing the display language changes error messages and translation language names, but not the translation language', async () => {
  const before = (await call('/settings')).data;
  assert.equal(before.display_language, 'en');
  assert.deepEqual(before.display_languages, [{ code: 'ja', name: ja['display_language.name'] }, { code: 'en', name: 'English' }]);

  const saved = await call('/settings', { method: 'PUT', json: { display_language: 'ja' } });
  try {
    assert.deepEqual([saved.status, saved.data.display_language, saved.data.language], [200, 'ja', 'ja']);
    assert.deepEqual(saved.data.languages[0], { code: 'ja', name: ja['language.ja'] });
    assert.equal((await call('/articles/999999')).data.error, ja['api.article.not_found']);
    assert.equal((await call('/settings', { method: 'PUT', json: { display_language: 'fr' } })).status, 400);
    assert.equal((await call('/settings')).data.display_language, 'ja');
  } finally {
    await call('/settings', { method: 'PUT', json: { display_language: 'en' } });
  }
  assert.equal((await call('/articles/999999')).data.error, 'Article not found');
});

test('on a new install neither an LLM model nor a translation engine is chosen', () => {
  assert.deepEqual(initial, { llm_model: 'none', translate_engine: 'none' });
});

test('with no LLM model chosen, the LLM engine cannot be selected, and summaries and translations are refused with 400; choosing both in one request works', async () => {
  try {
    const off = await call('/settings', { method: 'PUT', json: { llm_model: 'none' } });
    assert.deepEqual([off.status, off.data.llm_model, off.data.translate_engine, off.data.llm_model_unavailable], [200, 'none', 'none', null]);
    assert.equal(off.data.translate_engines[0].available, false);
    assert.equal((await call('/settings', { method: 'PUT', json: { translate_engine: 'llm' } })).status, 400);

    const summary = await call(`/articles/${ids.english}/summarize`, { method: 'POST' });
    assert.deepEqual([summary.status, summary.data.error], [400, 'No LLM model is chosen. Choose one in the settings']);
    const translation = await call(`/articles/${ids.english}/translate`, { method: 'POST', json: {} });
    assert.deepEqual([translation.status, translation.data.error], [400, 'No translation engine is chosen. Choose one in the settings']);
    assert.deepEqual((await call('/translate/usage')).data.calls, []);

    const modelOnly = await call('/settings', { method: 'PUT', json: { llm_model: MODEL } });
    assert.deepEqual([modelOnly.data.llm_model, modelOnly.data.translate_engine], [MODEL, 'none'], 'choosing a model does not turn LLM translation back on');
    await call('/settings', { method: 'PUT', json: { llm_model: 'none' } });

    db.exec("UPDATE settings SET value = 'global.anthropic.claude-gone' WHERE key = 'llm_model'");
    const gone = (await call('/settings')).data;
    assert.deepEqual([gone.llm_model, gone.llm_model_unavailable], ['none', 'global.anthropic.claude-gone']);

    const on = await call('/settings', { method: 'PUT', json: { llm_model: MODEL, translate_engine: 'llm' } });
    assert.deepEqual([on.status, on.data.llm_model, on.data.translate_engine], [200, MODEL, 'llm']);
    const none = await call('/settings', { method: 'PUT', json: { translate_engine: 'none' } });
    assert.deepEqual([none.status, none.data.translate_engine, none.data.llm_model], [200, 'none', MODEL]);
  } finally {
    chooseLlm();
  }
});

test('asking for the Bedrock model list returns the settings; another provider is rejected with 400', async () => {
  const listed = await call('/settings/models', { method: 'POST', json: { provider: 'bedrock' } });
  assert.deepEqual([listed.status, listed.data.llm_model], [200, MODEL]);
  assert.equal((await call('/settings/models', { method: 'POST', json: { provider: 'anthropic' } })).status, 400);
});

test('LLM model is returned with the list of selectable models and can be changed; an unsupported model is rejected with 400 and nothing changes', async () => {
  const { data } = await call('/settings');
  assert.equal(data.llm_model, 'global.anthropic.claude-sonnet-5-6');
  assert.deepEqual(data.llm_providers, [
    { id: 'bedrock', name: 'Amazon Bedrock', available: true, key_env: null, models_fetched_at: null, models_error: null },
    { id: 'anthropic', name: 'Anthropic', available: false, key_env: 'ANTHROPIC_API_KEY', models_fetched_at: null, models_error: null },
    { id: 'openai', name: 'OpenAI', available: false, key_env: 'OPENAI_API_KEY', models_fetched_at: null, models_error: null },
  ]);
  assert.deepEqual(data.llm_models, [
    { id: 'global.anthropic.claude-sonnet-5-6', name: 'Claude Sonnet 5.6', provider: 'bedrock', vendor: 'anthropic', vendor_name: 'Anthropic', available: true },
    { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', provider: 'anthropic', vendor: 'anthropic', vendor_name: 'Anthropic', available: false },
    { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', provider: 'anthropic', vendor: 'anthropic', vendor_name: 'Anthropic', available: false },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'anthropic', vendor: 'anthropic', vendor_name: 'Anthropic', available: false },
    { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol', provider: 'openai', vendor: 'openai', vendor_name: 'OpenAI', available: false },
    { id: 'gpt-6.3-astra', name: 'gpt-6.3-astra', provider: 'openai', vendor: 'openai', vendor_name: 'OpenAI', available: false },
    { id: 'gpt-6-luna', name: 'gpt-6-luna', provider: 'openai', vendor: 'openai', vendor_name: 'OpenAI', available: false },
  ]);
  assert.equal((await call('/settings', { method: 'PUT', json: { llm_model: 'claude-sonnet-5-6' } })).status, 400);
  assert.equal((await call('/settings', { method: 'PUT', json: { llm_model: 'gpt-6.2-sol' } })).status, 400);

  const saved = await call('/settings', { method: 'PUT', json: { llm_model: 'global.anthropic.claude-sonnet-5-6' } });
  assert.deepEqual([saved.status, saved.data.llm_model, saved.data.language], [200, 'global.anthropic.claude-sonnet-5-6', 'ja']);
  assert.equal((await call('/settings', { method: 'PUT', json: { llm_model: 'gpt' } })).status, 400);
  assert.equal((await call('/settings', { method: 'PUT', json: { language: 'en', llm_model: 'gpt' } })).status, 400);
  assert.equal((await call('/settings')).data.language, 'ja');
});

test('translation engine is returned with the list; an engine without an API key, the removed Amazon Translate and an unlisted engine are rejected with 400', async () => {
  const { data } = await call('/settings');
  assert.equal(data.translate_engine, 'llm');
  assert.deepEqual(data.translate_engines, [
    { id: 'llm', name: 'LLM', available: true, key_env: null },
    { id: 'google', name: 'Google Cloud Translation', available: false, key_env: 'GOOGLE_TRANSLATE_API_KEY' },
    { id: 'deepl', name: 'DeepL', available: false, key_env: 'DEEPL_API_KEY' },
  ]);

  const saved = await call('/settings', { method: 'PUT', json: { translate_engine: 'llm' } });
  assert.deepEqual([saved.status, saved.data.translate_engine], [200, 'llm']);
  for (const engine of ['google', 'deepl', 'amazon', 'bing']) {
    assert.equal((await call('/settings', { method: 'PUT', json: { translate_engine: engine } })).status, 400, engine);
  }
  assert.equal((await call('/settings', { method: 'PUT', json: { language: 'en', translate_engine: 'amazon' } })).status, 400);
  const after = (await call('/settings')).data;
  assert.deepEqual([after.translate_engine, after.language], ['llm', 'ja']);
});

test('changing the translation language hides translations and summaries made in the previous language; changing it back returns them', async () => {
  db.prepare("UPDATE articles SET translated_title = 'Saved translation', summary = 'Saved summary', source_lang = 'en' WHERE id = ?").run(ids.english);
  const read = async () => (await call(`/articles/${ids.english}`)).data.article;

  let article = await read();
  assert.deepEqual([article.translated_title, article.summary, article.same_language], ['Saved translation', 'Saved summary', false]);

  await call('/settings', { method: 'PUT', json: { language: 'en' } });
  article = await read();
  assert.deepEqual([article.translated_title, article.summary], [null, null]);
  assert.equal(article.same_language, true, 'an article originally in English needs no translation once the language is English');
  const translated = await call(`/articles/${ids.english}/translate`, { method: 'POST', json: {} });
  assert.equal(translated.status, 200);
  assert.equal(translated.data.article.translated_title, null);

  await call('/settings', { method: 'PUT', json: { language: 'ja' } });
  article = await read();
  assert.deepEqual([article.translated_title, article.summary, article.same_language], ['Saved translation', 'Saved summary', false]);
  db.prepare('UPDATE articles SET translated_title = NULL, summary = NULL WHERE id = ?').run(ids.english);
});

test('articles can be toggled between read and unread', async () => {
  const read = await call(`/articles/${ids.k8s}/read`, { method: 'POST', json: { read: true } });
  assert.ok(read.data.read_at >= now);
  assert.equal(row('articles', ids.k8s).read_at, read.data.read_at);
  const unread = await call(`/articles/${ids.k8s}/read`, { method: 'POST', json: { read: false } });
  assert.equal(unread.data.read_at, null);
});

test('setting the read state of an article says whether it changed', async () => {
  const set = async (json) => (await call(`/articles/${ids.k8s}/read`, { method: 'POST', json })).data.changed;
  assert.equal(await set({ read: false }), false, 'already unread');
  assert.equal(await set({ read: true, reopened: true }), false, 'an opening recorded for an unread article');
  assert.equal(await set({ read: true }), true);
  assert.equal(await set({ read: true }), false, 'already read');
  assert.equal(await set({ read: true, reopened: true }), false, 'an opening recorded for a read article');
  assert.equal(await set({ read: false }), true);
});

test('recording the opening of an article updates the time of one that is read, as read one at a time, and leaves an unread one unread', async () => {
  const saved = row('articles', ids.gammaNews);
  const state = () => [row('articles', ids.gammaNews).read_at, row('articles', ids.gammaNews).read_by];
  try {
    db.prepare("UPDATE articles SET read_at = 1000, read_by = 'list' WHERE id = ?").run(ids.gammaNews);
    const opened = await call(`/articles/${ids.gammaNews}/read`, { method: 'POST', json: { read: true, reopened: true } });
    assert.ok(opened.data.read_at >= now);
    assert.deepEqual(state(), [opened.data.read_at, 'article']);

    await call(`/articles/${ids.gammaNews}/read`, { method: 'POST', json: { read: false } });
    const late = await call(`/articles/${ids.gammaNews}/read`, { method: 'POST', json: { read: true, reopened: true } });
    assert.equal(late.data.read_at, null);
    assert.deepEqual(state(), [null, null]);
  } finally {
    db.prepare('UPDATE articles SET read_at = ?, read_by = ? WHERE id = ?').run(saved.read_at, saved.read_by, ids.gammaNews);
  }
});

test('the history lists the articles read one at a time, the last one read first, and pages by the time of reading', async () => {
  const saved = db.prepare('SELECT id, read_at, read_by FROM articles').all();
  try {
    db.prepare('UPDATE articles SET read_at = NULL, read_by = NULL').run();
    db.prepare("UPDATE articles SET read_at = ?, read_by = 'list' WHERE id = ?").run(now, ids.gammaNews);
    for (const id of [ids.old, ids.lambda, ids.k8s]) {
      await call(`/articles/${id}/read`, { method: 'POST', json: { read: true } });
      await sleep(5);
    }

    const history = async (query = '') => (await call(`/articles?history=1${query}`)).data;
    assert.deepEqual((await history()).articles.map((a) => a.id), [ids.k8s, ids.lambda, ids.old], 'an article marked with "Mark all read" is left out');
    assert.deepEqual((await history('&unread=1')).articles.map((a) => a.id), [ids.k8s, ids.lambda, ids.old], '"Unread only" does not apply');

    const first = await history('&limit=2');
    assert.deepEqual(first.articles.map((a) => a.id), [ids.k8s, ids.lambda]);
    const second = await history(`&limit=2&before=${first.next}`);
    assert.deepEqual([second.articles.map((a) => a.id), second.next], [[ids.old], null]);

    await call(`/articles/${ids.old}/read`, { method: 'POST', json: { read: true } });
    assert.equal((await history()).articles[0].id, ids.old, 'an article opened again moves to the top');
    await call(`/articles/${ids.old}/read`, { method: 'POST', json: { read: false } });
    assert.deepEqual((await history()).articles.map((a) => a.id), [ids.k8s, ids.lambda], 'an article marked as unread leaves the history');
  } finally {
    const restore = db.prepare('UPDATE articles SET read_at = ?, read_by = ? WHERE id = ?');
    for (const r of saved) restore.run(r.read_at, r.read_by, r.id);
  }
});

test('bookmarks can be added and removed, and the bookmarked time does not change when added again', async () => {
  const first = (await call(`/articles/${ids.old}/bookmark`, { method: 'POST', json: { bookmarked: true } })).data.bookmarked_at;
  await sleep(5);
  const again = (await call(`/articles/${ids.old}/bookmark`, { method: 'POST', json: { bookmarked: true } })).data.bookmarked_at;
  assert.equal(again, first);

  const list = (await call('/articles?bookmarked=1')).data.articles;
  assert.deepEqual(list.map((a) => a.id), [ids.old], 'read articles still appear in the bookmark list');
  assert.equal((await call('/feeds')).data.bookmarks, 1);

  const removed = await call(`/articles/${ids.old}/bookmark`, { method: 'POST', json: { bookmarked: false } });
  assert.equal(removed.data.bookmarked_at, null);
});

test('full text cannot be fetched for an article without a source URL', async () => {
  assert.equal((await call(`/articles/${ids.k8s}/fulltext`, { method: 'POST' })).status, 400);
});

test('an article known to be in the translation language is not translated; full-text translation requires fetching the full text first', async () => {
  db.prepare("UPDATE articles SET source_lang = 'ja' WHERE id = ?").run(ids.lambda);
  const same = await call(`/articles/${ids.lambda}/translate`, { method: 'POST', json: {} });
  assert.equal(same.status, 200);
  assert.deepEqual([same.data.article.same_language, same.data.article.translated_title], [true, null]);
  assert.equal((await call(`/articles/${ids.english}/translate`, { method: 'POST', json: { full: true } })).status, 400);
});

test('"mark all as read" marks only the unread articles in the given scope as read', async () => {
  const { data } = await call('/mark-read', { method: 'POST', json: { category_id: ids.tech } });
  assert.equal(data.changed, 2);
  assert.ok(row('articles', ids.k8s).read_at);
  assert.equal(row('articles', ids.lambda).read_at, null, 'other categories are not changed');
  db.prepare('UPDATE articles SET read_at = NULL WHERE feed_id = ?').run(ids.beta);
});

test('home returns articles from the last day at first; the number of days is chosen in settings, and unsupported values are rejected', async () => {
  const before = (await call('/settings')).data;
  assert.deepEqual([before.home_days, before.home_days_choices], [1, [1, 2, 3, 7]]);
  const { data } = await call('/home');
  assert.deepEqual(data.days, { articles: 1 });
  assert.deepEqual(data.articles.map((a) => a.id), [ids.lambda, ids.k8s, ids.english], 'articles from 30 hours ago and 3 days ago are not included');
  try {
    const saved = await call('/settings', { method: 'PUT', json: { home_days: 2 } });
    assert.deepEqual([saved.status, saved.data.home_days], [200, 2]);
    const two = (await call('/home')).data;
    assert.deepEqual([two.days, two.articles.map((a) => a.id)], [{ articles: 2 }, [ids.lambda, ids.k8s, ids.english, ids.gammaNews]]);
    await call('/settings', { method: 'PUT', json: { home_days: 7 } });
    assert.ok((await call('/home')).data.articles.some((a) => a.id === ids.old), 'an article from 3 days ago is included within 7 days');
    for (const value of [0, 5, '3', null]) {
      const refused = await call('/settings', { method: 'PUT', json: { home_days: value } });
      assert.deepEqual([refused.status, refused.data.error], [400, 'That number of days is not available'], String(value));
    }
    assert.equal((await call('/settings')).data.home_days, 7);
  } finally {
    await call('/settings', { method: 'PUT', json: { home_days: 1 } });
  }
  assert.equal(data.posts, undefined, 'X posts are not returned');
});

test('home shows every category at first; categories unchecked in settings are left out, and a category added later is shown', async () => {
  const shownIds = async () => (await call('/settings')).data.home_categories.filter((c) => c.shown).map((c) => c.id);
  const homeFeeds = async () => new Set((await call('/home')).data.articles.map((a) => a.feed_id));
  await call('/settings', { method: 'PUT', json: { home_days: 7 } });
  const stray = article({ feed_id: ids.gamma, title: 'Uncategorized on Home', published_at: now - HOUR });
  try {
    const { home_categories } = (await call('/settings')).data;
    assert.deepEqual(home_categories.map((c) => c.id), [...db.prepare('SELECT id FROM categories ORDER BY position IS NULL, position, name COLLATE NOCASE').all().map((c) => c.id), 'none']);
    assert.ok(home_categories.every((c) => c.shown));
    assert.equal(home_categories.at(-1).name, null);
    assert.deepEqual(await homeFeeds(), new Set([ids.alpha, ids.beta, ids.gamma]));

    const saved = await call('/settings', { method: 'PUT', json: { home_hidden_categories: [ids.news, 'none'] } });
    assert.equal(saved.status, 200);
    assert.ok(!(await shownIds()).includes(ids.news) && !(await shownIds()).includes('none'));
    assert.deepEqual(await homeFeeds(), new Set([ids.beta]));
    assert.ok((await call(`/articles?category_id=${ids.news}`)).data.articles.length > 0, 'the list of a hidden category is unchanged');

    for (const value of [[999999], ['other'], [1.5], 'none', null]) {
      assert.equal((await call('/settings', { method: 'PUT', json: { home_hidden_categories: value } })).status, 400, JSON.stringify(value));
    }
    assert.deepEqual(await homeFeeds(), new Set([ids.beta]));

    const added = (await call('/categories', { method: 'POST', json: { name: 'Added later' } })).data.category.id;
    assert.ok((await shownIds()).includes(added));
    await call('/settings', { method: 'PUT', json: { home_hidden_categories: [added] } });
    await call(`/categories/${added}`, { method: 'DELETE' });
    const reused = (await call('/categories', { method: 'POST', json: { name: 'Reuses the ID' } })).data.category.id;
    assert.ok((await shownIds()).includes(reused), 'a category that reuses the ID of a deleted hidden one is shown');
    await call(`/categories/${reused}`, { method: 'DELETE' });
  } finally {
    await call('/settings', { method: 'PUT', json: { home_hidden_categories: [], home_days: 1 } });
    db.prepare('DELETE FROM articles WHERE id = ?').run(stray);
  }
});

test('a request that changes something is refused with 403 unless it comes from this site, even with a valid login; reading is not affected', async () => {
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  const before = count();
  const create = (headers) => call('/categories', { method: 'POST', body: JSON.stringify({ name: 'From elsewhere' }), headers: { 'content-type': 'text/plain', ...headers } });
  for (const headers of [
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site', origin: new URL(base).origin },
    { origin: 'https://evil.example' },
    { origin: 'null' },
  ]) {
    const res = await create(headers);
    assert.equal(res.status, 403, JSON.stringify(headers));
    assert.ok(res.data.error);
  }
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    assert.equal((await call('/settings', { method, json: { home_days: 2 }, headers: { 'sec-fetch-site': 'same-site' } })).status, 403, method);
  }
  assert.equal(count(), before);
  assert.equal((await call('/settings')).data.home_days, 1);
  assert.equal((await call('/feeds', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 200);

  const own = await create({ 'sec-fetch-site': 'same-origin' });
  assert.equal(own.status, 201);
  assert.notEqual((await create({ origin: new URL(base).origin })).status, 403, 'without Sec-Fetch-Site, an Origin of this host passes the check');
  await call(`/categories/${own.data.category.id}`, { method: 'DELETE' });
});

test('clearing bookmarks removes every bookmark at once and keeps the articles', async () => {
  for (const id of [ids.old, ids.k8s]) await call(`/articles/${id}/bookmark`, { method: 'POST', json: { bookmarked: true } });
  assert.equal((await call('/feeds')).data.bookmarks, 2);

  const cleared = await call('/bookmarks/clear', { method: 'POST' });
  assert.deepEqual([cleared.status, cleared.data], [200, { changed: 2 }]);
  assert.equal((await call('/feeds')).data.bookmarks, 0);
  assert.deepEqual((await call('/articles?bookmarked=1')).data.articles, []);
  assert.equal((await call(`/articles/${ids.old}`)).data.article.bookmarked_at, null);
  assert.deepEqual((await call('/bookmarks/clear', { method: 'POST' })).data, { changed: 0 });
});

test('search looks in title, snippet, author, feed name and translated title', async () => {
  const search = async (q) => (await call(`/search?q=${encodeURIComponent(q)}`)).data;
  assert.deepEqual(titles((await search('LAMBDA')).articles), ['AWS Lambda update', 'Kubernetes tips'], 'case-insensitive, and also matches the author');
  assert.deepEqual(titles((await search('serverless')).articles), ['AWS Lambda update']);
  assert.deepEqual(titles((await search('Alpha')).articles), ['AWS Lambda update', 'Progress is 100%'], 'feed name');
  assert.deepEqual(titles((await search('Translated')).articles), ['News from Gamma']);
});

test('search returns only articles containing every whitespace-separated term', async () => {
  const { data } = await call(`/search?q=${encodeURIComponent('aws  lambda')}`);
  assert.deepEqual(titles(data.articles), ['AWS Lambda update']);
  assert.deepEqual(titles((await call(`/search?q=${encodeURIComponent('aws kubernetes')}`)).data.articles), []);
});

test('% and _ in a search term are matched literally', async () => {
  assert.deepEqual(titles((await call(`/search?q=${encodeURIComponent('100%')}`)).data.articles), ['Progress is 100%']);
  assert.deepEqual(titles((await call(`/search?q=${encodeURIComponent('%')}`)).data.articles), ['Progress is 100%']);
  assert.deepEqual(titles((await call(`/search?q=${encodeURIComponent('_')}`)).data.articles), []);
});

test('search returns nothing when the term is empty', async () => {
  assert.deepEqual((await call('/search?q=')).data, { articles: [] });
  assert.deepEqual((await call('/search')).data, { articles: [] });
});

test('feed fetch status lists failing feeds first, then oldest fetch first', async () => {
  const { data } = await call('/feeds/status');
  assert.deepEqual(data.feeds.map((f) => f.title), ['Beta', 'Gamma', 'Alpha Blog']);
  assert.equal(data.interval_minutes, 15);
  const alpha = data.feeds.at(-1);
  assert.equal(alpha.category, 'News');
  assert.equal(alpha.articles, 2);
  assert.equal(alpha.recent_articles, 2, 'the last 7 days are counted by ingested time');
  assert.equal(alpha.latest_article_at, now - 1 * HOUR);
  assert.equal(data.feeds[1].category, null, 'uncategorized');
});

test('translation usage is returned empty when there are no records', async () => {
  const { data } = await call('/translate/usage');
  assert.deepEqual(data, {
    engine: 'llm',
    prices: {
      llm: { model: 'global.anthropic.claude-sonnet-5-6', input: 2, output: 10 },
      google: { per_million: 20 },
      deepl: { per_million: 25 },
      amazon: { per_million: 15, detect_per_unit: 0.0001 },
    },
    prices_fetched_at: null,
    months: [],
    calls: [],
  });
});

test('articles carry whether a summary exists, null until one is made', async () => {
  assert.equal((await call(`/articles/${ids.english}`)).data.article.summary, null);
});

test('an article with a short body is rejected with 400 without calling Bedrock', async () => {
  // This article's URL is an internal address, so fetching the full text always fails and only the short snippet remains
  const { status, data } = await call(`/articles/${ids.lambda}/summarize`, { method: 'POST' });
  assert.equal(status, 400);
  assert.match(data.error, /too short/);
  assert.deepEqual((await call('/summary/usage')).data.calls, []);
});

test('chat: the saved conversation of an article is returned in order; a question with no LLM model chosen, an empty one and one that is too long are refused with 400 without calling the LLM', async () => {
  const saved = db.prepare("SELECT value FROM settings WHERE key = 'llm_model'").get().value;
  const insertMessage = db.prepare('INSERT INTO chat_messages (article_id, role, content, at) VALUES (?, ?, ?, ?)');
  try {
    assert.deepEqual((await call(`/articles/${ids.english}/chat`)).data, { messages: [] });
    insertMessage.run(ids.english, 'user', 'What is it about?', now);
    insertMessage.run(ids.english, 'assistant', 'It is about reading.', now);
    insertMessage.run(ids.lambda, 'user', 'Other article', now);
    const { data } = await call(`/articles/${ids.english}/chat`);
    assert.deepEqual(data.messages.map((m) => [m.role, m.content]), [['user', 'What is it about?'], ['assistant', 'It is about reading.']]);

    const ask = (question, id = ids.english) => call(`/articles/${id}/chat`, { method: 'POST', json: { question } });
    db.exec("UPDATE settings SET value = 'none' WHERE key = 'llm_model'");
    const off = await ask('Why?');
    assert.deepEqual([off.status, off.data.error], [400, 'No LLM model is chosen. Choose one in the settings']);
    chooseLlm();
    assert.deepEqual([(await ask('  ')).status, (await ask('a'.repeat(2001))).status], [400, 400]);
    assert.equal((await ask('Why?', 999999)).status, 404);
    const empty = article({ feed_id: ids.beta, title: 'No text at all', content_html: '', published_at: now });
    const noText = await ask('Why?', empty);
    assert.deepEqual([noText.status, noText.headers.get('content-type'), noText.data], [200, 'application/x-ndjson; charset=utf-8', { error: 'This article has no text to answer from' }]);
    db.prepare('DELETE FROM articles WHERE id = ?').run(empty);
    assert.equal((await call('/articles/999999/chat')).status, 404);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM summary_calls WHERE kind = 'chat'").get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 3);

    const cleared = await call('/cache/chats', { method: 'DELETE' });
    assert.deepEqual([cleared.status, cleared.data], [200, { deleted: 2 }]);
    assert.deepEqual((await call(`/articles/${ids.english}/chat`)).data, { messages: [] });
    assert.deepEqual((await call('/cache/chats', { method: 'DELETE' })).data, { deleted: 0 });
  } finally {
    db.exec('DELETE FROM chat_messages');
    db.prepare("UPDATE settings SET value = ? WHERE key = 'llm_model'").run(saved);
  }
});

test('asking all articles: the saved conversation is returned and cleared; a question with no LLM model chosen, an empty one and one that is too long are refused with 400 without calling the LLM', async () => {
  const saved = db.prepare("SELECT value FROM settings WHERE key = 'llm_model'").get().value;
  const insert = db.prepare('INSERT INTO ask_messages (role, content, sources, at) VALUES (?, ?, ?, ?)');
  const ask = (question) => call('/ask', { method: 'POST', json: { question } });
  try {
    assert.deepEqual((await call('/ask')).data, { messages: [], running: false });
    insert.run('user', 'What is new?', '[]', now);
    insert.run('assistant', `This [${ids.lambda}].`, JSON.stringify([{ id: ids.lambda, title: 'Lambda', feed: 'Alpha' }]), now);
    const { data } = await call('/ask');
    assert.deepEqual(data.messages.map((m) => [m.role, m.sources]), [['user', []], ['assistant', [{ id: ids.lambda, title: 'Lambda', feed: 'Alpha', available: true }]]]);

    db.exec("UPDATE settings SET value = 'none' WHERE key = 'llm_model'");
    const off = await ask('Why?');
    assert.deepEqual([off.status, off.data.error], [400, 'No LLM model is chosen. Choose one in the settings']);
    chooseLlm();
    assert.deepEqual([(await ask('  ')).status, (await ask('a'.repeat(2001))).status], [400, 400]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM summary_calls WHERE kind IN ('ask', 'ask_search')").get().n, 0);

    assert.deepEqual((await call('/ask', { method: 'DELETE' })).data, { deleted: 2 });
    assert.deepEqual((await call('/ask')).data.messages, []);
  } finally {
    db.exec('DELETE FROM ask_messages');
    db.prepare("UPDATE settings SET value = ? WHERE key = 'llm_model'").run(saved);
  }
});

test('asking all articles without the permission on Bedrock names both permissions it needs', async () => {
  const saved = db.prepare("SELECT value FROM settings WHERE key = 'llm_model'").get().value;
  const original = globalThis.fetch;
  try {
    chooseLlm();
    globalThis.fetch = async () => new Response(JSON.stringify({ message: 'not authorized' }), { status: 403, headers: { 'content-type': 'application/json' } });
    const { data } = await call('/ask', { method: 'POST', json: { question: 'What is new?' } });
    assert.match(data.error, /bedrock:InvokeModel, .*bedrock:InvokeModelWithResponseStream/);
  } finally {
    globalThis.fetch = original;
    db.exec("DELETE FROM summary_calls WHERE kind = 'ask_search'");
    db.prepare("UPDATE settings SET value = ? WHERE key = 'llm_model'").run(saved);
  }
});

test('summary of a nonexistent article returns 404', async () => {
  assert.equal((await call('/articles/999999/summarize', { method: 'POST' })).status, 404);
});

test('summary usage is returned empty when there are no records', async () => {
  const { data } = await call('/summary/usage');
  assert.deepEqual(data, { model: 'global.anthropic.claude-sonnet-5-6', cost_per_million: { input: 2, output: 10 }, prices_fetched_at: null, months: [], calls: [] });
});

test('the X API is gone and returns 404', async () => {
  for (const path of ['/x/keywords', '/x/posts', '/x/usage']) assert.equal((await call(path)).status, 404, path);
});

test('categories can be added and renamed; empty and duplicate names are rejected', async () => {
  const created = await call('/categories', { method: 'POST', json: { name: '  Design  ' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.category.name, 'Design', 'surrounding whitespace is trimmed');
  const id = created.data.category.id;

  assert.equal((await call('/categories', { method: 'POST', json: { name: 'Design' } })).status, 409);
  assert.equal((await call('/categories', { method: 'POST', json: { name: '   ' } })).status, 400);
  assert.equal((await call(`/categories/${id}`, { method: 'PATCH', json: { name: 'News' } })).status, 409);
  assert.equal((await call(`/categories/${id}`, { method: 'PATCH', json: { name: 'Design' } })).status, 200, 'saving with the same name is allowed');
  assert.equal((await call(`/categories/${id}`, { method: 'PATCH', json: { name: 'UI' } })).data.category.name, 'UI');
  assert.equal((await call('/categories/999999', { method: 'PATCH', json: { name: 'x' } })).status, 404);
  await call(`/categories/${id}`, { method: 'DELETE' });
});

test('deleting a category moves its feeds to uncategorized', async () => {
  const id = (await call('/categories', { method: 'POST', json: { name: 'temporary' } })).data.category.id;
  const feedId = feed({ url: 'http://127.0.0.1/temp.xml', title: 'Temp', category_id: id });
  const { data } = await call(`/categories/${id}`, { method: 'DELETE' });
  assert.equal(data.moved, 1);
  assert.equal(row('feeds', feedId).category_id, null);
  assert.equal(row('categories', id), undefined);
  await call(`/feeds/${feedId}`, { method: 'DELETE' });
});

test('feed name and category can be changed', async () => {
  const { data } = await call(`/feeds/${ids.gamma}`, { method: 'PATCH', json: { title: 'Gamma v2', category_id: ids.empty } });
  assert.equal(data.feed.title, 'Gamma v2');
  assert.equal(data.feed.category_id, ids.empty);
  assert.equal((await call(`/feeds/${ids.gamma}`, { method: 'PATCH', json: { title: '' } })).data.feed.title, 'Gamma v2', 'an empty name does not overwrite');
  assert.equal((await call(`/feeds/${ids.gamma}`, { method: 'PATCH', json: { category_id: 999999 } })).status, 404);
  await call(`/feeds/${ids.gamma}`, { method: 'PATCH', json: { title: 'Gamma', category_id: null } });
  assert.equal(row('feeds', ids.gamma).category_id, null);
});

test('sort order can be saved, and a feed can also be moved to another category', async () => {
  await call('/order', { method: 'PUT', json: { kind: 'categories', ids: [ids.tech, ids.news, ids.empty] } });
  assert.deepEqual((await call('/feeds')).data.categories.map((c) => c.name), ['Tech', 'News', 'Empty']);

  await call('/order', { method: 'PUT', json: { kind: 'feeds', category_id: ids.tech, ids: [ids.alpha, ids.beta] } });
  assert.equal(row('feeds', ids.alpha).category_id, ids.tech);
  const order = (await call('/feeds')).data.feeds.map((f) => f.id);
  assert.ok(order.indexOf(ids.alpha) < order.indexOf(ids.beta));
  assert.ok(order.indexOf(ids.beta) < order.indexOf(ids.gamma), 'items that were not reordered come last');

  assert.equal((await call('/order', { method: 'PUT', json: { kind: 'x_keywords', ids: [1] } })).status, 400);
  assert.equal((await call('/order', { method: 'PUT', json: { kind: 'unknown', ids: [1] } })).status, 400);
  assert.equal((await call('/order', { method: 'PUT', json: { kind: 'feeds', ids: [] } })).status, 400);
  assert.equal((await call('/order', { method: 'PUT', json: { kind: 'feeds', ids: ['x'] } })).status, 400);
  await call('/order', { method: 'PUT', json: { kind: 'feeds', category_id: ids.news, ids: [ids.alpha] } });
});

test('adding a feed returns 400 when the URL is missing or is an internal address', async () => {
  assert.equal((await call('/feeds', { method: 'POST', json: {} })).status, 400);
  const blocked = await call('/feeds', { method: 'POST', json: { url: 'http://169.254.169.254/latest/meta-data/' } });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /cannot be accessed/);
  assert.equal((await call('/feeds', { method: 'POST', json: { url: 'http://127.0.0.1/x', category_id: 999999 } })).status, 404);
});

test('a long folder name of an OPML file goes to the category that was created in the app from the same name', async () => {
  const name = `${'n'.repeat(99)} and more`;
  const { data } = await call('/categories', { method: 'POST', json: { name } });
  assert.equal(data.category.name, 'n'.repeat(99));
  await call('/opml', { method: 'POST', body: `<opml version="2.0"><body><outline text="${name}"><outline text="Long" xmlUrl="http://127.0.0.1/long-folder.xml"/></outline></body></opml>`, headers: { 'content-type': 'text/xml' } });
  assert.equal(db.prepare("SELECT category_id FROM feeds WHERE url = 'http://127.0.0.1/long-folder.xml'").get().category_id, data.category.id);
  db.exec("DELETE FROM feeds WHERE url = 'http://127.0.0.1/long-folder.xml'");
  db.prepare('DELETE FROM categories WHERE id = ?').run(data.category.id);
});

test('importing OPML creates categories from folder names, skips already registered URLs and records fetch failures', async () => {
  const xml = `<?xml version="1.0"?><opml version="2.0"><body>
    <outline text="Imported">
      <outline text="One" xmlUrl="http://127.0.0.1/opml-1.xml"/>
      <outline text="Two" xmlUrl="http://127.0.0.1/opml-2.xml"/>
    </outline>
    <outline text="Alpha Blog" xmlUrl="http://127.0.0.1/alpha.xml"/>
  </body></opml>`;
  const { data } = await call('/opml', { method: 'POST', body: xml, headers: { 'content-type': 'text/xml' } });
  assert.deepEqual(data, { total: 3, added: 2 });

  const category = db.prepare("SELECT * FROM categories WHERE name = 'Imported'").get();
  assert.ok(category);
  const imported = () => db.prepare('SELECT * FROM feeds WHERE category_id = ? ORDER BY url').all(category.id);
  assert.deepEqual(imported().map((f) => f.title), ['One', 'Two']);

  for (let i = 0; i < 50 && imported().some((f) => !f.last_error); i++) await sleep(100);
  for (const f of imported()) assert.match(f.last_error, /cannot be accessed/);

  assert.equal((await call('/opml', { method: 'POST', body: '<opml><body></body></opml>' })).status, 400);
});

test('exporting OPML returns a file to download with every feed under its category, and needs a login', async () => {
  const res = await fetch(`${base}/opml`, { headers: { cookie: sessionCookie(SECRET) } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/xml/);
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="naname-reader-feeds.opml"');
  const exported = await parseOpml(await res.text());
  const stored = db.prepare('SELECT f.url, c.name FROM feeds f LEFT JOIN categories c ON c.id = f.category_id').all();
  assert.deepEqual(
    exported.map((f) => [f.url, f.category]).sort(),
    stored.map((f) => [f.url, f.name ?? '']).sort(),
  );
  assert.ok(exported.some((f) => f.title === 'Alpha Blog' && f.category === 'News'));

  assert.equal((await call('/opml', { auth: false })).status, 401);
});

test('deleting a feed also deletes its articles', async () => {
  const feedId = feed({ url: 'http://127.0.0.1/delete-me.xml', title: 'Delete me' });
  const articleId = article({ feed_id: feedId, title: 'Article to delete', published_at: now });
  assert.equal((await call(`/feeds/${feedId}`, { method: 'DELETE' })).status, 200);
  assert.equal(row('feeds', feedId), undefined);
  assert.equal(row('articles', articleId), undefined);
  assert.equal((await call(`/feeds/${feedId}`, { method: 'DELETE' })).status, 404);
});

test('saved translations and saved summaries are deleted separately on every article, returning how many articles had one; articles, read state, bookmarks and usage records are kept', async () => {
  const feedId = feed({ url: 'http://127.0.0.1/cache.xml', title: 'Cache' });
  const kept = { feed_id: feedId, content_html: '<p>body</p>', full_html: '<p>full</p>', published_at: now, read_at: now, bookmarked_at: now };
  const both = article({ ...kept, title: 'Both', translated_title: 'T', translated_html: '<p>t</p>', translated_full_html: '<p>tf</p>', source_lang: 'en', translation_lang: 'ja', summary: 'S', summary_lang: 'ja' });
  const titleOnly = article({ ...kept, title: 'Title only', translated_title: 'T', source_lang: 'en', translation_lang: 'ja' });
  const summaryOnly = article({ ...kept, title: 'Summary only', summary: 'S', summary_lang: 'ja' });
  const others = db.prepare('SELECT COUNT(translated_title) AS translations, COUNT(summary) AS summaries FROM articles WHERE feed_id != ?').get(feedId);
  const usage = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const before = [usage('translate_calls'), usage('summary_calls'), usage('articles')];
  const translation = (id) => {
    const a = row('articles', id);
    return [a.translated_title, a.translated_html, a.translated_full_html, a.source_lang, a.translation_lang];
  };
  const summary = (id) => {
    const a = row('articles', id);
    return [a.summary, a.summary_lang];
  };
  const none = [null, null, null, null, null];

  for (const kind of ['translations', 'summaries']) assert.equal((await call(`/cache/${kind}`, { method: 'DELETE', auth: false })).status, 401);
  assert.equal((await call('/cache', { method: 'DELETE' })).status, 404);
  assert.deepEqual(summary(both), ['S', 'ja']);

  const translations = await call('/cache/translations', { method: 'DELETE' });
  assert.deepEqual([translations.status, translations.data], [200, { deleted: 2 + others.translations }]);
  assert.deepEqual([translation(both), translation(titleOnly)], [none, none]);
  assert.deepEqual([summary(both), summary(summaryOnly)], [['S', 'ja'], ['S', 'ja']], 'summaries are left alone');

  db.prepare("UPDATE articles SET translated_title = 'T', translation_lang = 'ja' WHERE id = ?").run(titleOnly);
  const summaries = await call('/cache/summaries', { method: 'DELETE' });
  assert.deepEqual([summaries.status, summaries.data], [200, { deleted: 2 + others.summaries }]);
  assert.deepEqual([summary(both), summary(summaryOnly)], [[null, null], [null, null]]);
  assert.deepEqual(translation(titleOnly), ['T', null, null, null, 'ja'], 'translations are left alone');

  for (const id of [both, titleOnly, summaryOnly]) {
    const a = row('articles', id);
    assert.deepEqual([a.content_html, a.full_html, a.read_at, a.bookmarked_at], ['<p>body</p>', '<p>full</p>', now, now]);
  }
  assert.deepEqual([usage('translate_calls'), usage('summary_calls'), usage('articles')], before);
  assert.deepEqual((await call('/cache/summaries', { method: 'DELETE' })).data, { deleted: 0 });
  db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
});

test('character references in an OPML file are read as the characters they stand for, once', async () => {
  const [feed] = await parseOpml(
    '<opml version="2.0"><body><outline text="Tom&#39;s &#x201C;Blog&#x201D; &amp; News &amp;#39;" xmlUrl="http://127.0.0.1/feed?a=1&amp;b=2"/></body></opml>',
  );
  assert.equal(feed.title, 'Tom\'s \u201CBlog\u201D & News &#39;');
  assert.equal(feed.url, 'http://127.0.0.1/feed?a=1&b=2');
});

test('a login redirect or a page under /assets/ is not kept in a cache', async () => {
  const at = (path, headers) => fetch(new URL(path, base), { headers, redirect: 'manual' });
  const redirect = await at('/assets/index-old.js');
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('cache-control'), 'no-store');
});

test('importing OPML skips a feed that was saved with its URL as written in the file', async () => {
  const url = 'http://127.0.0.1/カテゴリ/feed.xml';
  const { lastInsertRowid } = db.prepare("INSERT INTO feeds (url, title, created_at) VALUES (?, 'As written', 0)").run(url);
  const body = `<opml version="2.0"><body><outline text="Again" xmlUrl="${url}"/></body></opml>`;
  const { data } = await call('/opml', { method: 'POST', body, headers: { 'content-type': 'text/xml' } });
  db.prepare('DELETE FROM feeds WHERE id = ?').run(lastInsertRowid);
  assert.deepEqual(data, { total: 1, added: 0 });
});

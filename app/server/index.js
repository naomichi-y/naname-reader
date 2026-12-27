import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { stream } from 'hono/streaming';
import { db } from './db.js';
import { HttpError } from './net.js';
import { discoverFeed, saveParsed, refreshFeed, refreshAll, isRefreshing } from './feeds.js';
import { parseOpml, buildOpml } from './opml.js';
import { httpLink } from './sanitize.js';
import { extractFullText } from './fulltext.js';
import { translateHtml, translateTitle, saveTranslatedBody, failureReason, usageReport as translateUsage } from './translate.js';
import { testLlm, testTranslate } from './connection-test.js';
import {
  LANGUAGES, DISPLAY_LANGUAGES, LLM_MODELS, LLM_PROVIDERS, TRANSLATE_ENGINES,
  getLanguage, setLanguage, getDisplayLanguage, setDisplayLanguage, getLlmModel, setLlmModel, unavailableLlmModel, usesBedrock,
  getTranslateEngine, setTranslateEngine, isEngineAvailable, engineName, NONE,
  isLlmModelAvailable, isProviderAvailable, llmProviderName, providerModelsFetchedAt,
  languageName, languageId, sameLanguage, savedIn,
  THEMES, getTheme, setTheme,
  ARTICLE_RETENTION_CHOICES, getArticleRetentionDays, setArticleRetentionDays,
  RECOMMEND_ARTICLES_CHOICES, getRecommendArticles, setRecommendArticles,
  HOME_DAYS_CHOICES, getHomeDays, setHomeDays, UNCATEGORIZED, getHomeHiddenCategories, setHomeHiddenCategories,
} from './settings.js';
import { t } from './i18n.js';
import { refreshPrices, PRICE_REFRESH_MS } from './pricing.js';
import { toText } from './sanitize.js';
import { refreshAnthropicModels, refreshOpenAiModels, refreshBedrockModels, providerModelsError } from './llm-client.js';
import { summarize, SummaryError, usageReport as summaryUsage, MIN_INPUT_CHARS } from './summarize.js';
import { askArticle, chatMessages, clearChats, ChatError, MAX_QUESTION_CHARS } from './chat.js';
import { recommendations, refreshRecommendations, RecommendError } from './recommend.js';
import { articleRecommendations, refreshArticleRecommendations } from './recommend-articles.js';
import { installAuth } from './auth.js';
import { runCleanup, CLEANUP_INTERVAL_MS } from './cleanup.js';
import { fillMissingIcons } from './favicons.js';
import { fillMissingThumbnails } from './thumbnails.js';

const REFRESH_INTERVAL_MS = 15 * 60 * 1000;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const CLEANUP_FIRST_DELAY_MS = 60 * 1000;
const HSTS_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

const app = new Hono();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: t('api.server_error') }, 500);
});

app.use('*', async (c, next) => {
  await next();
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; img-src * data:; media-src *; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  );
  c.header('Referrer-Policy', 'no-referrer');
  // Files under /assets/ have a content hash in their names, so they can be cached for a long time
  // A redirect to the login page or the app's HTML can also be the answer there, and must not be kept
  const isAsset = c.req.path.startsWith('/assets/') && c.res.ok && !c.res.headers.get('content-type')?.startsWith('text/html');
  if (isAsset) c.header('Cache-Control', 'public, max-age=31536000, immutable');
  // Not even no-cache: the browser could show what was on the screen again after logout
  else c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Robots-Tag', 'noindex');
  c.header('Strict-Transport-Security', `max-age=${HSTS_MAX_AGE_SECONDS}`);
});

app.use(
  '*',
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: t('api.payload_too_large') }, 413),
  }),
);

// The login check runs before the API and before serving the app
installAuth(app);

const api = new Hono();

const getFeed = (id) => {
  const feed = db.prepare('SELECT * FROM feeds WHERE id = ?').get(Number(id));
  if (!feed) throw new HttpError(404, t('api.feed.not_found'));
  return feed;
};

const OPML_FILE_NAME = 'naname-reader-feeds.opml';

const cleanName = (value) => String(value ?? '').trim().slice(0, 100);

const getCategory = (id) => {
  const category = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(Number(id));
  if (!category) throw new HttpError(404, t('api.category.not_found'));
  return category;
};

const categoryIdFrom = (value) => (value === undefined || value === null || value === '' ? null : getCategory(value).id);

const requireNewName = (value, exceptId = 0) => {
  const name = cleanName(value);
  if (!name) throw new HttpError(400, t('api.category.name_required'));
  if (db.prepare('SELECT 1 FROM categories WHERE name = ? AND id <> ?').get(name, exceptId)) {
    throw new HttpError(409, t('api.category.exists', { name }));
  }
  return name;
};

api.post('/categories', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { lastInsertRowid } = db
    .prepare('INSERT INTO categories (name, created_at) VALUES (?, ?)')
    .run(requireNewName(body.name), Date.now());
  return c.json({ category: getCategory(lastInsertRowid) }, 201);
});

api.patch('/categories/:id', async (c) => {
  const category = getCategory(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(requireNewName(body.name, category.id), category.id);
  return c.json({ category: getCategory(category.id) });
});

api.delete('/categories/:id', (c) => {
  const category = getCategory(c.req.param('id'));
  db.exec('BEGIN');
  try {
    const { changes } = db.prepare('UPDATE feeds SET category_id = NULL WHERE category_id = ?').run(category.id);
    db.prepare('DELETE FROM categories WHERE id = ?').run(category.id);
    // Category IDs are reused, so a new category would otherwise start hidden from Home
    setHomeHiddenCategories(getHomeHiddenCategories().filter((id) => id !== category.id));
    db.exec('COMMIT');
    return c.json({ ok: true, moved: changes });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

api.put('/order', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
  if (!ids.length || ids.length > 1000 || ids.some((id) => !Number.isInteger(id))) {
    throw new HttpError(400, t('api.order.invalid'));
  }
  let update;
  if (body.kind === 'categories') {
    update = db.prepare('UPDATE categories SET position = :position WHERE id = :id');
  } else if (body.kind === 'feeds') {
    const categoryId = categoryIdFrom(body.category_id);
    const stmt = db.prepare('UPDATE feeds SET position = :position, category_id = :category WHERE id = :id');
    update = { run: (params) => stmt.run({ ...params, category: categoryId }) };
  } else {
    throw new HttpError(400, t('api.order.invalid'));
  }
  db.exec('BEGIN');
  try {
    ids.forEach((id, position) => update.run({ id, position }));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return c.json({ ok: true });
});

api.get('/feeds/status', (c) => {
  const now = Date.now();
  const feeds = db
    .prepare(`
      SELECT f.id, f.url, f.title, f.last_fetched_at, f.last_error, c.name AS category,
             COUNT(a.id) AS articles,
             COALESCE(SUM(a.created_at >= :week), 0) AS recent_articles,
             MAX(a.published_at) AS latest_article_at
      FROM feeds f
      LEFT JOIN categories c ON c.id = f.category_id
      LEFT JOIN articles a ON a.feed_id = f.id
      GROUP BY f.id
      ORDER BY f.last_error IS NULL, f.last_fetched_at IS NOT NULL, f.last_fetched_at, f.title COLLATE NOCASE
    `)
    .all({ week: now - 7 * 24 * 60 * 60 * 1000 });
  return c.json({ feeds, interval_minutes: REFRESH_INTERVAL_MS / 60000, refreshing: isRefreshing() });
});

api.get('/feeds', (c) => {
  const feeds = db
    .prepare(`
      SELECT f.id, f.url, f.title, f.site_url, f.icon_url, f.category_id, f.last_fetched_at, f.last_error,
             (SELECT COUNT(*) FROM articles a WHERE a.feed_id = f.id AND a.read_at IS NULL) AS unread,
             (SELECT MAX(a.published_at) FROM articles a WHERE a.feed_id = f.id) AS latest_article_at
      FROM feeds f
      ORDER BY f.position IS NULL, f.position, f.title COLLATE NOCASE
    `)
    .all();
  const categories = db.prepare('SELECT id, name FROM categories ORDER BY position IS NULL, position, name COLLATE NOCASE').all();
  const bookmarks = db.prepare('SELECT COUNT(*) AS n FROM articles WHERE bookmarked_at IS NOT NULL').get().n;
  return c.json({ feeds, categories, bookmarks, refreshing: isRefreshing() });
});

api.post('/feeds', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  let input = String(body.url || '').trim();
  if (!input) throw new HttpError(400, t('api.feed.url_required'));
  if (!/^https?:\/\//i.test(input)) input = `https://${input}`;
  const categoryId = categoryIdFrom(body.category_id);

  const { url, parsed } = await discoverFeed(input);
  if (db.prepare('SELECT 1 FROM feeds WHERE url = ?').get(url)) {
    throw new HttpError(409, t('api.feed.exists'));
  }
  // Another registration arriving at the same time can finish first after the check above
  const { changes, lastInsertRowid } = db
    .prepare('INSERT OR IGNORE INTO feeds (url, category_id, created_at) VALUES (?, ?, ?)')
    .run(url, categoryId, Date.now());
  if (!changes) throw new HttpError(409, t('api.feed.exists'));
  const feed = getFeed(lastInsertRowid);
  const added = saveParsed(feed, parsed);
  // The favicon is looked up right away. Thumbnails are many, so they are filled in in the background
  await fillMissingIcons().catch(() => {});
  fillMissingThumbnails().catch(() => {});
  return c.json({ feed: getFeed(feed.id), added }, 201);
});

api.get('/opml', (c) => {
  const categories = db.prepare('SELECT id, name FROM categories ORDER BY position IS NULL, position, name COLLATE NOCASE').all();
  const feeds = db.prepare('SELECT url, title, site_url, category_id FROM feeds ORDER BY position IS NULL, position, title COLLATE NOCASE').all();
  return c.body(buildOpml({ categories, feeds, title: 'Naname Reader' }), 200, {
    'content-type': 'text/xml; charset=utf-8',
    'content-disposition': `attachment; filename="${OPML_FILE_NAME}"`,
    'cache-control': 'no-store',
  });
});

api.post('/opml', async (c) => {
  const entries = await parseOpml(await c.req.text());
  const insert = db.prepare(
    'INSERT OR IGNORE INTO feeds (url, title, site_url, category_id, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const categoryIdFor = (value) => {
    const name = cleanName(value);
    if (!name) return null;
    db.prepare('INSERT OR IGNORE INTO categories (name, created_at) VALUES (?, ?)').run(name, Date.now());
    return db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id;
  };
  // Feeds imported earlier were saved with the URL as written in the file
  const registered = new Set(db.prepare('SELECT url FROM feeds').all().map(({ url }) => httpLink(url) ?? url));
  const added = [];
  for (const e of entries) {
    if (registered.has(e.url)) continue;
    const { changes, lastInsertRowid } = insert.run(e.url, e.title, e.siteUrl, categoryIdFor(e.category), Date.now());
    if (changes) added.push(getFeed(lastInsertRowid));
  }
  // Fetching takes time, so continue in the background without waiting
  if (added.length) refreshAll(added);
  return c.json({ total: entries.length, added: added.length });
});

api.patch('/feeds/:id', async (c) => {
  const feed = getFeed(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const title = body.title === undefined ? feed.title : cleanName(body.title) || feed.title;
  const categoryId = body.category_id === undefined ? feed.category_id : categoryIdFrom(body.category_id);
  db.prepare('UPDATE feeds SET title = ?, category_id = ? WHERE id = ?').run(title, categoryId, feed.id);
  return c.json({ feed: getFeed(feed.id) });
});

api.delete('/feeds/:id', (c) => {
  db.prepare('DELETE FROM feeds WHERE id = ?').run(getFeed(c.req.param('id')).id);
  return c.json({ ok: true });
});

api.post('/feeds/:id/refresh', async (c) => {
  const feed = getFeed(c.req.param('id'));
  const added = await refreshFeed(feed);
  return c.json({ feed: getFeed(feed.id), added });
});

api.post('/refresh', (c) => {
  if (!isRefreshing()) refreshAll();
  return c.json({ ok: true });
});

const scope = ({ feedId, categoryId }) => ({
  sql: `(:feed_id IS NULL OR a.feed_id = :feed_id)
        AND (:category_id IS NULL OR a.feed_id IN (SELECT id FROM feeds WHERE category_id = :category_id))
        AND (:uncategorized = 0 OR a.feed_id IN (SELECT id FROM feeds WHERE category_id IS NULL))`,
  params: {
    feed_id: feedId ? Number(feedId) : null,
    category_id: categoryId && categoryId !== 'none' ? Number(categoryId) : null,
    uncategorized: categoryId === 'none' ? 1 : 0,
  },
});

const ARTICLE_TILE_COLUMNS = `a.id, a.feed_id, a.title, a.snippet, a.image_url, a.published_at, a.read_at, a.bookmarked_at,
             f.title AS feed_title`;

const HOME_MAX_ARTICLES = 300;
api.get('/home', (c) => {
  const days = getHomeDays();
  const since = (n) => Date.now() - n * 24 * 60 * 60 * 1000;
  const articles = db
    .prepare(`
      SELECT ${ARTICLE_TILE_COLUMNS}
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      WHERE a.published_at >= ?
        AND COALESCE(f.category_id, '${UNCATEGORIZED}') NOT IN (SELECT value FROM json_each(?))
      ORDER BY a.published_at DESC, a.id DESC
      LIMIT ${HOME_MAX_ARTICLES}
    `)
    .all(since(days), JSON.stringify(getHomeHiddenCategories()));
  return c.json({ days: { articles: days }, articles });
});

api.get('/home/recommended', (c) => c.json(articleRecommendations(ARTICLE_TILE_COLUMNS)));

api.post('/home/recommended', async (c) => {
  try {
    await refreshArticleRecommendations();
  } catch (err) {
    throw recommendFailure(err);
  }
  return c.json(articleRecommendations(ARTICLE_TILE_COLUMNS));
});

api.get('/search', (c) => {
  const terms = (c.req.query('q') || '').slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 5);
  if (!terms.length) return c.json({ articles: [] });
  const patterns = terms.map((t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`);
  const where = (columns) =>
    terms.map(() => `(${columns.map((col) => `${col} LIKE ? ESCAPE '\\'`).join(' OR ')})`).join(' AND ');
  const params = (columns) => patterns.flatMap((p) => columns.map(() => p));

  const articleColumns = ['a.title', 'a.translated_title', 'a.snippet', 'a.author', 'f.title'];
  const articles = db
    .prepare(`
      SELECT ${ARTICLE_TILE_COLUMNS}
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      WHERE ${where(articleColumns)}
      ORDER BY a.published_at DESC, a.id DESC
      LIMIT 200
    `)
    .all(...params(articleColumns));
  return c.json({ articles });
});

api.get('/articles', (c) => {
  const q = c.req.query();
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
  const s = scope({ feedId: q.feed_id, categoryId: q.category_id });
  // The next page is fetched as "older than this article" (positions do not shift when articles are marked read while showing unread only)
  const [beforeTs, beforeId] = (q.before || '').split('_').map(Number);
  const rows = db
    .prepare(`
      SELECT a.id, a.feed_id, a.title, a.url, a.author, a.snippet, a.image_url, a.published_at, a.read_at, a.bookmarked_at,
             f.title AS feed_title
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      WHERE ${s.sql}
        AND (:unread = 0 OR a.read_at IS NULL)
        AND (:bookmarked = 0 OR a.bookmarked_at IS NOT NULL)
        AND (:before_ts IS NULL OR (a.published_at, a.id) < (:before_ts, :before_id))
      ORDER BY a.published_at DESC, a.id DESC
      LIMIT :limit
    `)
    .all({
      ...s.params,
      unread: q.unread === '1' ? 1 : 0,
      bookmarked: q.bookmarked === '1' ? 1 : 0,
      before_ts: beforeTs || null,
      before_id: beforeId || null,
      limit: limit + 1,
    });
  const articles = rows.slice(0, limit);
  const last = articles.at(-1);
  return c.json({
    articles,
    next: rows.length > limit ? `${last.published_at}_${last.id}` : null,
  });
});

const getArticle = (id) => {
  const article = db
    .prepare(`
      SELECT a.id, a.feed_id, a.title, a.url, a.author, a.content_html, a.full_html,
             a.translated_title, a.translated_html, a.translated_full_html, a.translated_cut, a.translated_full_cut, a.summary,
             a.source_lang, a.translation_lang, a.summary_lang,
             a.published_at, a.read_at, a.bookmarked_at, f.title AS feed_title, f.site_url AS feed_site_url
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      WHERE a.id = ?
    `)
    .get(Number(id));
  if (!article) throw new HttpError(404, t('api.article.not_found'));
  // Translations and summaries made before the translation language changed are treated as absent (they are made again in the current language on request)
  const language = getLanguage();
  if (savedIn(article.translation_lang) !== language) {
    article.translated_title = null;
    article.translated_html = null;
    article.translated_full_html = null;
  }
  if (savedIn(article.summary_lang) !== language) article.summary = null;
  // The source language becomes known at the first translation, so it is false until then
  article.same_language = sameLanguage(article.source_lang, language);
  return article;
};

api.get('/articles/:id', (c) => c.json({ article: getArticle(c.req.param('id')) }));

api.post('/articles/:id/read', async (c) => {
  const article = getArticle(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const readAt = body.read === false ? null : Date.now();
  db.prepare('UPDATE articles SET read_at = ?, read_by = ?, unread_at = ? WHERE id = ?').run(readAt, readAt ? 'article' : null, readAt ? null : Date.now(), article.id);
  return c.json({ read_at: readAt });
});

api.post('/articles/:id/bookmark', async (c) => {
  const article = getArticle(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const bookmarkedAt = body.bookmarked === false ? null : (article.bookmarked_at ?? Date.now());
  db.prepare('UPDATE articles SET bookmarked_at = ? WHERE id = ?').run(bookmarkedAt, article.id);
  return c.json({ bookmarked_at: bookmarkedAt });
});

api.post('/articles/:id/fulltext', async (c) => {
  const article = getArticle(c.req.param('id'));
  if (!article.url) throw new HttpError(400, t('api.article.no_url'));
  if (!article.full_html) {
    let html;
    try {
      html = await extractFullText(article.url);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, t('api.article.fetch_error', { reason: err.message }));
    }
    db.prepare('UPDATE articles SET full_html = ? WHERE id = ?').run(html, article.id);
  }
  return c.json({ article: getArticle(article.id) });
});

const summarizing = new Map();

// The feed content is often only an excerpt, so the LLM is given the full text when it can be fetched
async function textForLlm(article) {
  let fullHtml = article.full_html;
  if (!fullHtml && article.url) {
    try {
      fullHtml = await extractFullText(article.url);
      db.prepare('UPDATE articles SET full_html = ? WHERE id = ?').run(fullHtml, article.id);
    } catch (err) {
      console.error('fulltext for the LLM failed:', err.message);
    }
  }
  return toText(fullHtml || article.content_html);
}

async function summarizeArticle(article, language) {
  const text = await textForLlm(article);
  if (text.length < MIN_INPUT_CHARS) throw new HttpError(400, t('summary.too_short'));
  const summary = await summarize({ title: article.title, text, language: languageName(language) });
  db.prepare('UPDATE articles SET summary = ?, summary_lang = ? WHERE id = ?').run(summary, language, article.id);
}

api.post('/articles/:id/summarize', async (c) => {
  const article = getArticle(c.req.param('id'));
  if (!article.summary) {
    if (getLlmModel() === NONE) throw new HttpError(400, t('summary.no_model'));
    const language = getLanguage();
    const key = `${article.id}:${language}`;
    if (!summarizing.has(key)) {
      summarizing.set(key, summarizeArticle(article, language).finally(() => summarizing.delete(key)));
    }
    try {
      await summarizing.get(key);
    } catch (err) {
      throw summaryFailure(err);
    }
  }
  return c.json({ article: getArticle(article.id) });
});

function llmFailure(err, area, OwnError, text) {
  if (err instanceof HttpError) return err;
  console.error(`${area} failed:`, err.name, err.status ?? '', err.message);
  if (err instanceof OwnError) return new HttpError(502, text.error(err.message));
  // 403 is returned when the instance role lacks permission or the model has not been enabled
  const provider = llmProviderName(getLlmModel());
  if (err.status === 403 && provider === 'Amazon Bedrock') return new HttpError(502, text.denied());
  return new HttpError(502, text.error(err.status ? `${provider} ${err.status}` : err.name));
}
const summaryFailure = (err) =>
  llmFailure(err, 'summarize', SummaryError, { error: (reason) => t('summary.error', { reason }), denied: () => t('summary.bedrock_permission_error') });
const chatFailure = (err) =>
  llmFailure(err, 'chat', ChatError, { error: (reason) => t('chat.error', { reason }), denied: () => t('chat.bedrock_permission_error') });

api.get('/articles/:id/chat', (c) => c.json({ messages: chatMessages(getArticle(c.req.param('id')).id) }));

const answering = new Set();

api.post('/articles/:id/chat', async (c) => {
  const article = getArticle(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  // Read once here: the full text is fetched before the call, and the setting may change meanwhile
  const model = getLlmModel();
  if (model === NONE) throw new HttpError(400, t('chat.no_model'));
  if (!question) throw new HttpError(400, t('chat.no_question'));
  if (question.length > MAX_QUESTION_CHARS) throw new HttpError(400, t('chat.too_long', { n: MAX_QUESTION_CHARS }));
  if (answering.has(article.id)) throw new HttpError(409, t('chat.busy'));
  answering.add(article.id);
  c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
  c.header('X-Accel-Buffering', 'no');
  // The answer is finished and saved even when the browser goes away partway: what was generated is billed either way
  return stream(c, async (out) => {
    const send = (event) => out.write(`${JSON.stringify(event)}\n`).catch(() => {});
    try {
      const text = await textForLlm(article);
      if (!text) throw new HttpError(400, t('chat.no_text'));
      const messages = await askArticle({ article, text, question, model, onText: (delta) => send({ text: delta }) });
      await send({ messages });
    } catch (err) {
      await send({ error: chatFailure(err).message });
    } finally {
      answering.delete(article.id);
    }
  });
});

const translating = new Map();

// Even when the excerpt and full-text translations are requested at the same time, the title is translated only once
const translatingTitles = new Map();
function translateArticleTitle(article, meta, language) {
  const saved = db.prepare('SELECT translated_title, source_lang, translation_lang FROM articles WHERE id = ?').get(article.id);
  if (saved?.translated_title && savedIn(saved.translation_lang) === language) return Promise.resolve(saved.source_lang);
  const key = `${article.id}:${language}`;
  if (!translatingTitles.has(key)) {
    const run = async () => {
      const title = await translateTitle(article.title, meta, language);
      db.prepare('UPDATE articles SET translated_title = ?, source_lang = ?, translation_lang = ? WHERE id = ?').run(
        title.text,
        title.source,
        language,
        article.id,
      );
      return title.source;
    };
    translatingTitles.set(key, run().finally(() => translatingTitles.delete(key)));
  }
  return translatingTitles.get(key);
}

async function translateArticle(article, full, language) {
  const meta = { source: 'article', label: article.title };
  // Discard any translation left in the previous language (so the title and body do not mix languages)
  if (savedIn(article.translation_lang) !== language) {
    db.prepare(
      'UPDATE articles SET translated_title = NULL, translated_html = NULL, translated_full_html = NULL, translation_lang = ? WHERE id = ?',
    ).run(language, article.id);
  }
  if (!article.translated_title) {
    // Articles already in the translation language do not get their body translated
    if (sameLanguage(await translateArticleTitle(article, meta, language), language)) return;
  }
  const [source, column] = full
    ? [article.full_html, 'translated_full_html']
    : [article.content_html, 'translated_html'];
  if (source && !article[column]) {
    const body = await translateHtml(source, article.url || article.feed_site_url, meta, language);
    saveTranslatedBody(article.id, full, body, language);
  }
}

api.post('/articles/:id/translate', async (c) => {
  const article = getArticle(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const full = body.full === true;
  if (full && !article.full_html) throw new HttpError(400, t('translation.full_text_required'));
  if (article.same_language) return c.json({ article });
  if (getTranslateEngine() === NONE) throw new HttpError(400, t('translation.no_engine'));

  const language = getLanguage();
  const key = `${article.id}:${full}:${language}`;
  if (!translating.has(key)) {
    translating.set(key, translateArticle(article, full, language).finally(() => translating.delete(key)));
  }
  try {
    await translating.get(key);
  } catch (err) {
    console.error('translate failed:', err.engine ?? '', err.name, err.status ?? '', err.message);
    throw new HttpError(502, t('translation.error', { reason: failureReason(err) }));
  }
  return c.json({ article: getArticle(article.id) });
});

api.post('/mark-read', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const s = scope({ feedId: body.feed_id, categoryId: body.category_id });
  const { changes } = db
    .prepare(`UPDATE articles AS a SET read_at = :now, read_by = 'list' WHERE a.read_at IS NULL AND ${s.sql}`)
    .run({ ...s.params, now: Date.now() });
  return c.json({ changed: changes });
});

api.post('/bookmarks/clear', (c) => {
  const { changes } = db.prepare('UPDATE articles SET bookmarked_at = NULL WHERE bookmarked_at IS NOT NULL').run();
  return c.json({ changed: changes });
});

api.get('/translate/usage', (c) => c.json(translateUsage()));

api.get('/summary/usage', (c) => c.json(summaryUsage()));

api.get('/recommendations', (c) => c.json(recommendations()));

function recommendFailure(err) {
  if (err instanceof HttpError) return err;
  console.error('recommend failed:', err.name, err.status ?? '', err.message);
  if (err instanceof RecommendError) return new HttpError(502, t('recommend.error', { reason: err.message }));
  const provider = llmProviderName(getLlmModel());
  if (err.status === 403 && provider === 'Amazon Bedrock') return new HttpError(502, t('recommend.bedrock_permission_error'));
  return new HttpError(502, t('recommend.error', { reason: err.status ? `${provider} ${err.status}` : err.name }));
}

api.post('/recommendations', async (c) => {
  try {
    await refreshRecommendations();
  } catch (err) {
    throw recommendFailure(err);
  }
  return c.json(recommendations());
});

const homeCategories = () => {
  const hidden = getHomeHiddenCategories();
  const categories = db.prepare('SELECT id, name FROM categories ORDER BY position IS NULL, position, name COLLATE NOCASE').all();
  if (hidden.includes(UNCATEGORIZED) || db.prepare('SELECT 1 FROM feeds WHERE category_id IS NULL').get()) categories.push({ id: UNCATEGORIZED, name: null });
  return categories.map(({ id, name }) => ({ id, name, shown: !hidden.includes(id) }));
};

const isHomeCategoryList = (ids) =>
  Array.isArray(ids) && ids.every((id) => id === UNCATEGORIZED || (Number.isInteger(id) && db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id)));

const settings = () => ({
  display_language: getDisplayLanguage(),
  display_languages: DISPLAY_LANGUAGES,
  theme: getTheme(),
  themes: THEMES,
  article_retention_days: getArticleRetentionDays(),
  article_retention_choices: ARTICLE_RETENTION_CHOICES,
  home_days: getHomeDays(),
  home_days_choices: HOME_DAYS_CHOICES,
  home_categories: homeCategories(),
  recommend_articles: getRecommendArticles(),
  recommend_articles_choices: RECOMMEND_ARTICLES_CHOICES,
  language: getLanguage(),
  languages: LANGUAGES.map((l) => ({ ...l, name: t(languageId(l.code)) })),
  translate_engine: getTranslateEngine(),
  translate_engines: TRANSLATE_ENGINES.map(({ id, name, keyEnv }) => ({ id, name, available: isEngineAvailable(id), key_env: keyEnv ?? null })),
  llm_model: getLlmModel(),
  llm_model_unavailable: unavailableLlmModel(),
  llm_models: LLM_MODELS.map(({ id, name, provider, vendor, vendorName }) => ({ id, name, provider, vendor, vendor_name: vendorName, available: isLlmModelAvailable(id) })),
  llm_providers: LLM_PROVIDERS.map(({ id, name, keyEnv }) => ({
    id, name, available: isProviderAvailable(id), key_env: keyEnv ?? null, models_fetched_at: providerModelsFetchedAt(id), models_error: providerModelsError(id),
  })),
});

api.delete('/cache/translations', (c) => {
  const { changes } = db.prepare(`
    UPDATE articles
    SET translated_title = NULL, translated_html = NULL, translated_full_html = NULL, source_lang = NULL, translation_lang = NULL
    WHERE translated_title IS NOT NULL OR translated_html IS NOT NULL OR translated_full_html IS NOT NULL
  `).run();
  return c.json({ deleted: Number(changes) });
});

api.delete('/cache/summaries', (c) => {
  const { changes } = db.prepare('UPDATE articles SET summary = NULL, summary_lang = NULL WHERE summary IS NOT NULL').run();
  return c.json({ deleted: Number(changes) });
});

api.delete('/cache/chats', (c) => c.json({ deleted: clearChats() }));

api.get('/settings', (c) => c.json(settings()));

// Called when the Bedrock provider is picked in the settings, so that its models can be listed before one is chosen
api.post('/settings/models', async (c) => {
  const { provider } = await c.req.json().catch(() => ({}));
  if (provider !== 'bedrock') throw new HttpError(400, 'Unknown provider');
  if (process.env.PRICE_LOOKUP !== 'off') await refreshBedrockModels();
  return c.json(settings());
});

// Even when the connection fails, this returns 200 with ok false in the result
api.post('/settings/test', async (c) => {
  const { target } = await c.req.json().catch(() => ({}));
  if (target === 'llm') return c.json(await testLlm());
  if (target === 'translate') return c.json(await testTranslate());
  throw new HttpError(400, 'Unknown target');
});

api.put('/settings', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const has = (key) => body[key] !== undefined;
  if (!['display_language', 'theme', 'language', 'translate_engine', 'llm_model', 'article_retention_days', 'home_days', 'home_hidden_categories', 'recommend_articles'].some(has)) throw new HttpError(400, t('api.settings.nothing_to_change'));
  // If any value is not selectable, refuse without changing anything
  if (has('language') && !LANGUAGES.some((l) => l.code === body.language)) throw new HttpError(400, t('api.settings.language_invalid'));
  if (has('display_language') && !DISPLAY_LANGUAGES.some((l) => l.code === body.display_language)) {
    throw new HttpError(400, t('api.settings.display_language_invalid'));
  }
  if (has('theme') && !THEMES.includes(body.theme)) throw new HttpError(400, t('api.settings.theme_invalid'));
  if (has('article_retention_days') && !ARTICLE_RETENTION_CHOICES.includes(body.article_retention_days)) throw new HttpError(400, t('api.settings.retention_invalid'));
  if (has('home_days') && !HOME_DAYS_CHOICES.includes(body.home_days)) throw new HttpError(400, t('api.settings.home_days_invalid'));
  if (has('recommend_articles') && !RECOMMEND_ARTICLES_CHOICES.includes(body.recommend_articles)) throw new HttpError(400, t('api.settings.recommend_articles_invalid'));
  if (has('home_hidden_categories') && !isHomeCategoryList(body.home_hidden_categories)) throw new HttpError(400, t('api.settings.home_categories_invalid'));
  if (has('llm_model') && !isLlmModelAvailable(body.llm_model)) throw new HttpError(400, t('api.settings.model_invalid'));
  if (has('translate_engine') && !isEngineAvailable(body.translate_engine, has('llm_model') ? body.llm_model : getLlmModel())) throw new HttpError(400, t('api.settings.engine_invalid'));
  if (has('display_language')) setDisplayLanguage(body.display_language);
  if (has('theme')) setTheme(body.theme);
  if (has('article_retention_days')) setArticleRetentionDays(body.article_retention_days);
  if (has('home_days')) setHomeDays(body.home_days);
  if (has('recommend_articles')) setRecommendArticles(body.recommend_articles);
  if (has('home_hidden_categories')) setHomeHiddenCategories(body.home_hidden_categories);
  if (has('language')) setLanguage(body.language);
  const usedBedrock = usesBedrock();
  if (has('llm_model')) setLlmModel(body.llm_model);
  if (has('translate_engine')) setTranslateEngine(body.translate_engine);
  if (!usedBedrock) await refreshBedrock();
  return c.json(settings());
});

api.all('*', () => {
  throw new HttpError(404, 'Not found');
});

app.route('/api', api);

// Insert <html lang> and data-theme here (so another language or color scheme does not flash before the settings are fetched from the API)
const page = async (c) =>
  c.html((await readFile('./dist/index.html', 'utf8')).replace('<html lang="en">', `<html lang="${getDisplayLanguage()}" data-theme="${getTheme()}">`));

// Handle this first so that index.html is not returned as is as a static file
app.get('/', page);
app.get('/index.html', page);
app.use('*', serveStatic({ root: './dist' }));
app.get('*', page);

const port = Number(process.env.PORT) || 3000;
serve({ fetch: app.fetch, port }, () => console.log(`Naname Reader listening on :${port}`));

setTimeout(refreshAll, 5000);
setTimeout(runCleanup, CLEANUP_FIRST_DELAY_MS);
setInterval(runCleanup, CLEANUP_INTERVAL_MS);

// Not called unless a Bedrock model is chosen (an install that does not use AWS has no credentials, and every attempt would fail)
const refreshBedrock = async () => {
  if (process.env.PRICE_LOOKUP === 'off' || !usesBedrock()) return;
  await refreshBedrockModels();
  refreshPrices();
};
refreshBedrock();
setInterval(refreshBedrock, PRICE_REFRESH_MS);
refreshAnthropicModels();
setInterval(refreshAnthropicModels, PRICE_REFRESH_MS);
refreshOpenAiModels();
setInterval(refreshOpenAiModels, PRICE_REFRESH_MS);
setInterval(() => isRefreshing() || refreshAll(), REFRESH_INTERVAL_MS);


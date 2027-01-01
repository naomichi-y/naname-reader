import { db } from './db.js';
import { HttpError } from './net.js';
import { extractFullText } from './fulltext.js';
import { getLanguage, sameLanguage, savedIn, getHomeDays, getHomeHiddenCategories, UNCATEGORIZED } from './settings.js';
import { t } from './i18n.js';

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

export const ARTICLE_TILE_COLUMNS = `a.id, a.feed_id, a.title, a.snippet, a.image_url, a.published_at, a.read_at, a.bookmarked_at,
             f.title AS feed_title`;

const HOME_MAX_ARTICLES = 300;

export const getArticle = (id) => {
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

export function installArticleApi(api) {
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
    const history = q.history === '1';
    const order = history ? 'a.read_at' : 'a.published_at';
    const rows = db
      .prepare(`
        SELECT a.id, a.feed_id, a.title, a.url, a.author, a.snippet, a.image_url, a.published_at, a.read_at, a.bookmarked_at,
               f.title AS feed_title
        FROM articles a JOIN feeds f ON f.id = a.feed_id
        WHERE ${s.sql}
          AND (:unread = 0 OR a.read_at IS NULL)
          AND (:bookmarked = 0 OR a.bookmarked_at IS NOT NULL)
          ${history ? "AND a.read_by = 'article'" : ''}
          AND (:before_ts IS NULL OR (${order}, a.id) < (:before_ts, :before_id))
        ORDER BY ${order} DESC, a.id DESC
        LIMIT :limit
      `)
      .all({
        ...s.params,
        unread: q.unread === '1' && !history ? 1 : 0,
        bookmarked: q.bookmarked === '1' ? 1 : 0,
        before_ts: beforeTs || null,
        before_id: beforeId || null,
        limit: limit + 1,
      });
    const articles = rows.slice(0, limit);
    const last = articles.at(-1);
    return c.json({
      articles,
      next: rows.length > limit ? `${history ? last.read_at : last.published_at}_${last.id}` : null,
    });
  });

  api.get('/articles/:id', (c) => c.json({ article: getArticle(c.req.param('id')) }));

  api.post('/articles/:id/read', async (c) => {
    const article = getArticle(c.req.param('id'));
    const body = await c.req.json().catch(() => ({}));
    const readAt = body.read === false ? null : Date.now();
    // The screen records an opening from what it loaded earlier: an article marked as unread since then must stay unread
    const unless = readAt && body.reopened === true ? ' AND read_at IS NOT NULL' : '';
    const wasRead = Boolean(db.prepare('SELECT read_at FROM articles WHERE id = ?').get(article.id)?.read_at);
    const { changes } = db.prepare(`UPDATE articles SET read_at = ?, read_by = ? WHERE id = ?${unless}`).run(readAt, readAt ? 'article' : null, article.id);
    const saved = changes ? readAt : null;
    // The screen may show the article in another state than it has here: it changes its unread counts only when this says so
    return c.json({ read_at: saved, changed: wasRead !== Boolean(saved) });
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
}

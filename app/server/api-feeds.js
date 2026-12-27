import { db, transaction } from './db.js';
import { HttpError } from './net.js';
import { discoverFeed, saveParsed, refreshFeed, refreshAll, isRefreshing } from './feeds.js';
import { parseOpml, buildOpml } from './opml.js';
import { httpLink } from './sanitize.js';
import { getHomeHiddenCategories, setHomeHiddenCategories } from './settings.js';
import { t } from './i18n.js';
import { fillMissingIcons } from './favicons.js';
import { fillMissingThumbnails } from './thumbnails.js';

export const REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export const listCategories = () => db.prepare('SELECT id, name FROM categories ORDER BY position IS NULL, position, name COLLATE NOCASE').all();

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

export function installFeedApi(api) {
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
    const moved = transaction(() => {
      const { changes } = db.prepare('UPDATE feeds SET category_id = NULL WHERE category_id = ?').run(category.id);
      db.prepare('DELETE FROM categories WHERE id = ?').run(category.id);
      // Category IDs are reused, so a new category would otherwise start hidden from Home
      setHomeHiddenCategories(getHomeHiddenCategories().filter((id) => id !== category.id));
      return changes;
    });
    return c.json({ ok: true, moved });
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
    transaction(() => ids.forEach((id, position) => update.run({ id, position })));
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
    const categories = listCategories();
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
    const categories = listCategories();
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
}

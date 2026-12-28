import { db, transaction } from './db.js';
import { safeFetch, HttpError } from './net.js';
import { parse } from './parse.js';
import { tagsOf, attrOf, withoutHidden } from './html-tags.js';
import { httpLink } from './sanitize.js';
import { TITLE_MAX_CHARS } from './limits.js';
import { fillMissingThumbnails } from './thumbnails.js';
import { fillMissingIcons } from './favicons.js';
import { readSetting, writeSetting } from './settings.js';
import { removeOversized } from './cleanup.js';
import { t } from './i18n.js';

const FEED_ACCEPT =
  'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8';
const FEED_LINK_MAX_CHARS = 512 * 1024;
const MAX_SETTLED_GUIDS = 1000;
const RETRY_BASE_MS = 30 * 60 * 1000;
const RETRY_MAX_MS = 24 * 60 * 60 * 1000;
// The scheduled run comes a little before or after its interval, so a feed due within this time is fetched in the run
const DUE_SLACK_MS = 60 * 1000;

const highestFeedId = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM feeds');
const insertFeedRow = db.prepare('INSERT OR IGNORE INTO feeds (id, url, title, site_url, category_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');

// Returns null when the URL is already registered. SQLite would give the ID of a deleted feed to the next one, and a fetch still running for the deleted one would save its articles there
export function addFeed({ url, title = '', siteUrl = null, categoryId }) {
  return transaction(() => {
    const id = Math.max(highestFeedId.get().id, Number(readSetting('last_feed_id') ?? 0)) + 1;
    if (!insertFeedRow.run(id, url, title, siteUrl, categoryId, Date.now()).changes) return null;
    writeSetting('last_feed_id', id);
    return id;
  });
}

async function parseFeed(text, options) {
  const parsed = await parse('feed', [text, options]);
  if (parsed?.guidTooLong) throw new HttpError(422, t('fetch.feed.guid_too_long'));
  return parsed;
}

// Only references that end with a semicolon: &section= in a URL is not &sect;
const decodeUrl = (value) =>
  value.replace(/&(?:amp|#(\d{1,6})|#x([0-9a-f]{1,5}));/gi, (_, decimal, hex) => (decimal || hex ? String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)) : '&'));

function feedLinkIn(html, baseUrl) {
  for (const tag of tagsOf(withoutHidden(html.slice(0, FEED_LINK_MAX_CHARS)), 'link')) {
    const rel = (attrOf(tag, 'rel') || '').toLowerCase().split(/\s+/);
    if (!rel.includes('alternate') || !/(rss|atom|rdf)\+xml/i.test(attrOf(tag, 'type') || '')) continue;
    const href = decodeUrl(attrOf(tag, 'href') || '');
    const link = href && httpLink(href, baseUrl);
    if (link) return link;
  }
  return null;
}

export async function discoverFeed(inputUrl, { httpsOnly = false } = {}) {
  const res = await safeFetch(inputUrl, { accept: FEED_ACCEPT, httpsOnly });
  const direct = await parseFeed(res.text, { feedUrl: res.url });
  if (direct) return { url: res.url, parsed: direct };

  const href = feedLinkIn(res.text, res.url);
  if (href) {
    const feedRes = await safeFetch(href, { accept: FEED_ACCEPT, httpsOnly });
    const parsed = await parseFeed(feedRes.text, { feedUrl: feedRes.url });
    if (parsed) return { url: feedRes.url, parsed };
  }
  throw new HttpError(400, t('fetch.feed.not_found'));
}

// The first items of a feed that is not registered, to show what it publishes. Nothing is saved
export const sampleItems = (parsed, limit) =>
  parsed.items
    .filter((item) => item.title)
    .slice(0, limit)
    .map(({ title, url, image, published }) => ({ title, url, image_url: image, published_at: published }));

const findArticle = db.prepare('SELECT id, image_url, image_checked_at FROM articles WHERE feed_id = ? AND guid = ?');
const wasRemoved = db.prepare('SELECT 1 FROM removed_articles WHERE feed_id = ? AND guid = ?');
// published_at tells apart articles that share a title. A date in the future was saved as the time the article was taken in, like a missing one, so it does not match: a duplicate is better than a new article lost in an old one
const adoptArticle = db.prepare(`
  UPDATE articles SET guid = :guid, url = :url
  WHERE feed_id = :feedId AND guid = :titleGuid AND url IS NULL AND (:published IS NULL OR published_at = :published)
`);
const adoptRemoved = db.prepare('UPDATE removed_articles SET guid = :guid WHERE feed_id = :feedId AND guid = :titleGuid');
const setImage = db.prepare('UPDATE articles SET image_url = ? WHERE id = ?');
const insertArticle = db.prepare(`
  INSERT OR IGNORE INTO articles (id, feed_id, guid, url, title, author, snippet, content_html, image_url, published_at, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const countAfter = db.prepare('SELECT COUNT(*) AS n FROM articles WHERE feed_id = ? AND id > ?');
const highestId = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM articles');

// The guids of a feed for which another fetch changes nothing: already saved with the image looked up, or removed after the retention period (cleanup.js).
// Only the newest: the list grows for as long as the feed is kept, and storeItems checks every article again anyway
export const settledGuids = (feedId) =>
  db
    .prepare(`
      SELECT * FROM (
        SELECT guid FROM articles WHERE feed_id = :id AND (image_url IS NOT NULL OR image_checked_at IS NOT NULL) ORDER BY id DESC LIMIT :limit
      )
      UNION ALL SELECT * FROM (SELECT guid FROM removed_articles WHERE feed_id = :id ORDER BY removed_at DESC LIMIT :limit)
    `)
    .all({ id: feedId, limit: MAX_SETTLED_GUIDS / 2 })
    .map((row) => row.guid);

const parseFor = (feed, res) => parseFeed(res.text, { feedUrl: res.url, siteUrl: feed.site_url, skip: settledGuids(feed.id) });

function storeItems(feed, parsed) {
  const now = Date.now();
  let added = 0;

  transaction(() => {
    // SQLite would give the ID of a deleted article to the next one, and a summary or full text still being made for the deleted one would be saved to it
    const formerLastId = Math.max(highestId.get().id, Number(readSetting('last_article_id') ?? 0));
    let lastId = formerLastId;
    for (const { guid, formerGuids, url, title, author, snippet, content, image, published } of parsed.items) {
      if (!guid) continue;
      let existing = findArticle.get(feed.id, guid);
      // Articles removed after their retention period (cleanup.js) are not imported again even if the feed still lists them
      if (!existing && wasRemoved.get(feed.id, guid)) continue;
      let removed = false;
      for (const titleGuid of formerGuids) {
        if (existing || removed) break;
        if (!url) {
          existing = findArticle.get(feed.id, titleGuid);
          removed = !existing && Boolean(wasRemoved.get(feed.id, titleGuid));
        } else if (adoptArticle.run({ feedId: feed.id, guid, titleGuid, url, published }).changes) {
          existing = findArticle.get(feed.id, guid);
        } else {
          removed = adoptRemoved.run({ feedId: feed.id, guid, titleGuid }).changes > 0;
        }
      }
      if (removed) continue;
      if (existing) {
        if (image && !existing.image_url && !existing.image_checked_at) setImage.run(image, existing.id);
        continue;
      }
      const publishedAt = published === null ? now : Math.min(published, now);
      insertArticle.run(++lastId, feed.id, guid, url, title || t('fetch.feed.untitled'), author, snippet, content, image, publishedAt, now);
      added++;
    }
    if (!added) return;
    writeSetting('last_article_id', lastId);
    const removed = removeOversized(now, { feedId: feed.id });
    if (!removed) return;
    added = countAfter.get(feed.id, formerLastId).n;
    console.log(`feed ${feed.id}: removed ${removed} of the oldest articles (over the size limit)`);
  });
  return added;
}

const markFetched = db.prepare(`
  UPDATE feeds
  SET title = CASE WHEN title = '' THEN ? ELSE title END,
      site_url = COALESCE(site_url, ?),
      last_fetched_at = ?,
      last_error = NULL,
      etag = ?,
      last_modified = ?,
      fail_count = 0,
      next_fetch_at = NULL
  WHERE id = ?
`);
const markUnchanged = db.prepare('UPDATE feeds SET last_fetched_at = ?, last_error = NULL, fail_count = 0, next_fetch_at = NULL WHERE id = ?');
const markFailed = db.prepare('UPDATE feeds SET last_fetched_at = ?, last_error = ?, fail_count = ?, next_fetch_at = ? WHERE id = ?');

export function saveParsed(feed, parsed, res = {}) {
  const added = storeItems(feed, parsed);
  markFetched.run(parsed.title || feed.url.slice(0, TITLE_MAX_CHARS), parsed.link, Date.now(), res.etag || null, res.lastModified || null, feed.id);
  return added;
}

const validators = (feed) => ({
  ...(feed.etag ? { 'if-none-match': feed.etag } : {}),
  ...(feed.last_modified ? { 'if-modified-since': feed.last_modified } : {}),
});

function retryDelay(failCount, retryAfter, now) {
  const backoff = Math.min(RETRY_BASE_MS * 2 ** (failCount - 1), RETRY_MAX_MS);
  const asked = /^\d+$/.test(retryAfter || '') ? Number(retryAfter) * 1000 : Date.parse(retryAfter || '') - now;
  return Number.isFinite(asked) ? Math.min(Math.max(backoff, asked), RETRY_MAX_MS) : backoff;
}

const isDue = (feed, now) => !feed.next_fetch_at || feed.next_fetch_at - DUE_SLACK_MS <= now;

const describeError = (err) => {
  if (err.name === 'TimeoutError') return t('fetch.timeout');
  if (err.cause?.code) return t('fetch.connect_error', { code: err.cause.code });
  return err.message;
};

const asksToWait = (err) => Boolean(err.retryAfter) || err.httpStatus === 429 || err.httpStatus === 503;

export async function refreshFeed(feed) {
  try {
    const res = await safeFetch(feed.url, { accept: FEED_ACCEPT, headers: validators(feed) });
    if (res.notModified) {
      markUnchanged.run(Date.now(), feed.id);
      return 0;
    }
    const parsed = await parseFor(feed, res);
    if (!parsed) throw new Error(t('fetch.feed.parse_error'));
    return saveParsed(feed, parsed, res);
  } catch (err) {
    let wait = asksToWait(err) ? err : null;
    // Some sites return 404 over http:// and serve only over https://, so retry with https
    if (feed.url.startsWith('http://') && !wait) {
      const httpsUrl = `https://${feed.url.slice('http://'.length)}`;
      try {
        const res = await safeFetch(httpsUrl, { accept: FEED_ACCEPT });
        const parsed = await parseFor({ ...feed, url: httpsUrl }, res);
        if (parsed && !db.prepare('SELECT 1 FROM feeds WHERE url = ? AND id <> ?').get(httpsUrl, feed.id)) {
          db.prepare('UPDATE feeds SET url = ? WHERE id = ?').run(httpsUrl, feed.id);
          return saveParsed({ ...feed, url: httpsUrl }, parsed, res);
        }
      } catch (httpsErr) {
        if (asksToWait(httpsErr)) wait = httpsErr;
      }
    }
    if (!feed.last_fetched_at && feed.site_url && !wait) {
      try {
        // Someone on the network who breaks the https fetch must not be able to choose the feed through a page read over http
        const httpsOnly = feed.url.startsWith('https://');
        const found = await discoverFeed(httpsOnly ? feed.site_url.replace(/^http:/, 'https:') : feed.site_url, { httpsOnly });
        if (!db.prepare('SELECT 1 FROM feeds WHERE url = ? AND id <> ?').get(found.url, feed.id)) {
          db.prepare('UPDATE feeds SET url = ? WHERE id = ?').run(found.url, feed.id);
          return saveParsed({ ...feed, url: found.url }, found.parsed);
        }
      } catch {}
    }
    const now = Date.now();
    const failCount = (feed.fail_count || 0) + 1;
    // Left empty when the search of the site page was put off, so that a later failure still does it
    const fetchedAt = !feed.last_fetched_at && wait ? null : now;
    markFailed.run(fetchedAt, String(describeError(err)).slice(0, 300), failCount, now + retryDelay(failCount, (wait ?? err).retryAfter, now), feed.id);
    return 0;
  }
}

let pending = 0;
let chain = Promise.resolve();

export function refreshAll(feeds) {
  pending++;
  chain = chain
    .then(async () => {
      const now = Date.now();
      const queue = (feeds ?? db.prepare('SELECT * FROM feeds').all()).filter((feed) => isDue(feed, now));
      const worker = async () => {
        for (let feed = queue.shift(); feed; feed = queue.shift()) await refreshFeed(feed);
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      await fillMissingIcons();
      await fillMissingThumbnails();
    })
    .catch(console.error)
    .finally(() => pending--);
  return chain;
}

export const isRefreshing = () => pending > 0;

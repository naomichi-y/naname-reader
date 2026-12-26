import Parser from 'rss-parser';
import { parseHTML } from 'linkedom';
import { db } from './db.js';
import { safeFetch, HttpError } from './net.js';
import { cleanHtml, toText } from './sanitize.js';
import { fillMissingThumbnails } from './thumbnails.js';
import { fillMissingIcons } from './favicons.js';
import { t } from './i18n.js';

const parser = new Parser({
  customFields: {
    item: [
      ['media:thumbnail', 'mediaThumbnail'],
      ['media:content', 'mediaContent', { keepArray: true }],
      ['hatena:imageurl', 'hatenaImage'],
      ['link', 'links', { keepArray: true }],
    ],
  },
});
const FEED_ACCEPT =
  'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8';
const MAX_ITEMS_PER_FETCH = 100;

const parseFeed = (text) => parser.parseString(text).catch(() => null);

export async function discoverFeed(inputUrl) {
  const res = await safeFetch(inputUrl, { accept: FEED_ACCEPT });
  const direct = await parseFeed(res.text);
  if (direct) return { url: res.url, parsed: direct };

  const { document } = parseHTML(res.text);
  const link = [...document.querySelectorAll('link[rel~="alternate"]')].find((el) =>
    /(rss|atom|rdf)\+xml/i.test(el.getAttribute('type') || ''),
  );
  const href = link?.getAttribute('href');
  if (href) {
    const feedRes = await safeFetch(new URL(href, res.url).href, { accept: FEED_ACCEPT });
    const parsed = await parseFeed(feedRes.text);
    if (parsed) return { url: feedRes.url, parsed };
  }
  throw new HttpError(400, t('fetch.feed.not_found'));
}

const isImageFile = (url) => /\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(url || '');

function pickImage(item, content, base) {
  const media = (item.mediaContent || []).find(
    (m) => m?.$?.medium === 'image' || /^image\//.test(m?.$?.type || '') || isImageFile(m?.$?.url),
  );
  const atomImage = (item.links || []).find((l) => l?.$?.rel === 'enclosure' && /^image\//.test(l.$.type || ''));
  const candidates = [
    item.hatenaImage,
    atomImage?.$?.href,
    item.mediaThumbnail?.$?.url,
    media?.$?.url,
    // Some feeds (Zenn) give the enclosure of an image a type that is not a media type
    /^image\//.test(item.enclosure?.type || '') || isImageFile(item.enclosure?.url) ? item.enclosure.url : null,
    /<img[^>]+src="([^"]+)"/.exec(content)?.[1]?.replace(/&amp;/g, '&'),
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    try {
      const url = new URL(candidate.trim(), base);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    } catch {}
  }
  return null;
}

const httpLink = (value, base) => {
  try {
    const link = value ? new URL(String(value).trim(), base) : null;
    return link && (link.protocol === 'http:' || link.protocol === 'https:') ? link.href : null;
  } catch {
    return null;
  }
};

// The first items of a feed that is not registered, to show what it publishes. Nothing is saved
export function sampleItems(parsed, feedUrl, limit) {
  const base = parsed.link || feedUrl;
  const samples = [];
  for (const item of parsed.items || []) {
    const title = toText(String(item.title || ''));
    if (!title) continue;
    const url = httpLink(item.link, base);
    const content = cleanHtml(String(item['content:encoded'] || item.content || item.summary || ''), url || base);
    samples.push({ title, url, image_url: pickImage(item, content, url || base) });
    if (samples.length === limit) break;
  }
  return samples;
}

const findArticle = db.prepare('SELECT id, image_url, image_checked_at FROM articles WHERE feed_id = ? AND guid = ?');
const wasRemoved = db.prepare('SELECT 1 FROM removed_articles WHERE feed_id = ? AND guid = ?');
const setImage = db.prepare('UPDATE articles SET image_url = ? WHERE id = ?');
const insertArticle = db.prepare(`
  INSERT OR IGNORE INTO articles (feed_id, guid, url, title, author, snippet, content_html, image_url, published_at, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

function storeItems(feed, parsed) {
  const now = Date.now();
  const base = parsed.link || feed.site_url || feed.url;
  let added = 0;

  db.exec('BEGIN');
  try {
    for (const item of (parsed.items || []).slice(0, MAX_ITEMS_PER_FETCH)) {
      // Accept only http and https (do not store URLs such as javascript: as the link to the original article)
      const url = httpLink(item.link, base);
      const guid = String(item.guid || item.id || url || item.title || '').trim();
      if (!guid) continue;
      const existing = findArticle.get(feed.id, guid);
      // Articles removed after their retention period (cleanup.js) are not imported again even if the feed still lists them
      if (!existing && wasRemoved.get(feed.id, guid)) continue;
      if (existing && (existing.image_url || existing.image_checked_at)) continue;

      const rawContent = item['content:encoded'] || item.content || item.summary || '';
      const content = cleanHtml(String(rawContent), url || base);
      const image = pickImage(item, content, url || base);
      if (existing) {
        if (image) setImage.run(image, existing.id);
        continue;
      }
      const published = Date.parse(item.isoDate || item.pubDate || '');

      insertArticle.run(
        feed.id,
        guid,
        url,
        toText(String(item.title || '')) || t('fetch.feed.untitled'),
        item.creator || item.author || null,
        toText(content).slice(0, 300),
        content,
        image,
        Number.isFinite(published) ? Math.min(published, now) : now,
        now,
      );
      added++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return added;
}

const markFetched = db.prepare(`
  UPDATE feeds
  SET title = CASE WHEN title = '' THEN ? ELSE title END,
      site_url = COALESCE(site_url, ?),
      last_fetched_at = ?,
      last_error = NULL
  WHERE id = ?
`);
const markFailed = db.prepare('UPDATE feeds SET last_fetched_at = ?, last_error = ? WHERE id = ?');

export function saveParsed(feed, parsed) {
  const added = storeItems(feed, parsed);
  markFetched.run(toText(parsed.title || '') || feed.url, parsed.link || null, Date.now(), feed.id);
  return added;
}

const describeError = (err) => {
  if (err.name === 'TimeoutError') return t('fetch.timeout');
  if (err.cause?.code) return t('fetch.connect_error', { code: err.cause.code });
  return err.message;
};

export async function refreshFeed(feed) {
  try {
    const res = await safeFetch(feed.url, { accept: FEED_ACCEPT });
    const parsed = await parseFeed(res.text);
    if (!parsed) throw new Error(t('fetch.feed.parse_error'));
    return saveParsed(feed, parsed);
  } catch (err) {
    // Some sites return 404 over http:// and serve only over https://, so retry with https
    if (feed.url.startsWith('http://')) {
      const httpsUrl = `https://${feed.url.slice('http://'.length)}`;
      try {
        const res = await safeFetch(httpsUrl, { accept: FEED_ACCEPT });
        const parsed = await parseFeed(res.text);
        if (parsed && !db.prepare('SELECT 1 FROM feeds WHERE url = ? AND id <> ?').get(httpsUrl, feed.id)) {
          db.prepare('UPDATE feeds SET url = ? WHERE id = ?').run(httpsUrl, feed.id);
          return saveParsed({ ...feed, url: httpsUrl }, parsed);
        }
      } catch {}
    }
    if (!feed.last_fetched_at && feed.site_url) {
      try {
        const found = await discoverFeed(feed.site_url);
        if (!db.prepare('SELECT 1 FROM feeds WHERE url = ? AND id <> ?').get(found.url, feed.id)) {
          db.prepare('UPDATE feeds SET url = ? WHERE id = ?').run(found.url, feed.id);
          return saveParsed({ ...feed, url: found.url }, found.parsed);
        }
      } catch {}
    }
    markFailed.run(Date.now(), String(describeError(err)).slice(0, 300), feed.id);
    return 0;
  }
}

let pending = 0;
let chain = Promise.resolve();

export function refreshAll(feeds) {
  pending++;
  chain = chain
    .then(async () => {
      const queue = [...(feeds ?? db.prepare('SELECT * FROM feeds').all())];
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

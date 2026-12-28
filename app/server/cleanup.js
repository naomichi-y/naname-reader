import { db, transaction } from './db.js';
import { getArticleRetentionDays } from './settings.js';

// Cut at the start of a month (Japan time) so that monthly totals are never left partial
export const USAGE_RETENTION_MONTHS = 13;
export const FEED_MAX_BYTES = 200 * 1024 * 1024;
export const MAX_REMOVED_PER_FEED = 10_000;
export const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function usageCutoff(now = Date.now()) {
  const jst = new Date(now + JST_OFFSET_MS);
  return Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - USAGE_RETENTION_MONTHS, 1) - JST_OFFSET_MS;
}

const SIZED_COLUMNS = ['guid', 'url', 'title', 'author', 'snippet', 'content_html', 'full_html', 'image_url', 'translated_title', 'translated_html', 'translated_full_html', 'summary'];
const ARTICLE_BYTES = SIZED_COLUMNS.map((name) => `COALESCE(octet_length(${name}), 0)`).join(' + ');

// Call it in a transaction. Remembers the removed articles so the next fetch does not bring them back as unread (feeds.js)
function removeArticles(where, params, now) {
  db.prepare(`INSERT OR IGNORE INTO removed_articles (feed_id, guid, removed_at) SELECT feed_id, guid, :now FROM articles WHERE ${where}`).run({ ...params, now });
  return Number(db.prepare(`DELETE FROM articles WHERE ${where}`).run(params).changes);
}

const removeOldArticles = (now, days) => removeArticles('created_at < :before AND bookmarked_at IS NULL', { before: now - days * DAY_MS }, now);

// The last key is ascending: feeds list the newest first, so of undated articles taken in together the newest has the lowest ID.
// Call it in a transaction. Without feedId, every feed is checked
export function removeOversized(now, { feedId = null, maxBytes = FEED_MAX_BYTES } = {}) {
  const oversized = db
    .prepare(`
      SELECT id FROM (
        SELECT id, SUM(${ARTICLE_BYTES}) OVER (PARTITION BY feed_id ORDER BY created_at DESC, published_at DESC, id ASC ROWS UNBOUNDED PRECEDING) AS total
        FROM articles WHERE bookmarked_at IS NULL${feedId === null ? '' : ' AND feed_id = :feedId'}
      ) WHERE total > :maxBytes
    `)
    .all({ maxBytes, ...(feedId === null ? {} : { feedId }) })
    .map((row) => row.id);
  return oversized.length ? removeArticles('id IN (SELECT value FROM json_each(:ids))', { ids: JSON.stringify(oversized) }, now) : 0;
}

// RANK, not ROW_NUMBER: articles removed together cannot be told apart by age, so they are kept or forgotten together
const forgetRemoved = db.prepare(`
  DELETE FROM removed_articles WHERE (feed_id, guid) IN (
    SELECT feed_id, guid FROM (
      SELECT feed_id, guid, RANK() OVER (PARTITION BY feed_id ORDER BY removed_at DESC) AS n FROM removed_articles
    ) WHERE n > ?
  )
`);

export function cleanup(now = Date.now()) {
  const days = getArticleRetentionDays();
  const articles = transaction(() => {
    const removed = (days ? removeOldArticles(now, days) : 0) + removeOversized(now);
    forgetRemoved.run(MAX_REMOVED_PER_FEED);
    return removed;
  });
  const usageBefore = usageCutoff(now);
  const translateCalls = db.prepare('DELETE FROM translate_calls WHERE at < ?').run(usageBefore).changes;
  const summaryCalls = db.prepare('DELETE FROM summary_calls WHERE at < ?').run(usageBefore).changes;
  return { articles, translate_calls: Number(translateCalls), summary_calls: Number(summaryCalls) };
}

export function runCleanup() {
  try {
    const removed = cleanup();
    if (removed.articles || removed.translate_calls || removed.summary_calls) console.log('cleanup:', JSON.stringify(removed));
  } catch (err) {
    console.error('cleanup failed:', err);
  }
}

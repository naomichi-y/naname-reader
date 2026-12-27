import { db } from './db.js';
import { getArticleRetentionDays } from './settings.js';

// Cut at the start of a month (Japan time) so that monthly totals are never left partial
export const USAGE_RETENTION_MONTHS = 13;
export const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function usageCutoff(now = Date.now()) {
  const jst = new Date(now + JST_OFFSET_MS);
  return Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - USAGE_RETENTION_MONTHS, 1) - JST_OFFSET_MS;
}

function removeOldArticles(now, days) {
  const before = now - days * DAY_MS;
  // An unread article counts from when it was taken in, or from when it was marked as unread again
  const old = 'COALESCE(read_at, unread_at, created_at) < ? AND bookmarked_at IS NULL';
  db.exec('BEGIN');
  try {
    // Remember the removed articles so the next fetch does not bring them back as unread (feeds.js)
    db.prepare(`INSERT OR IGNORE INTO removed_articles (feed_id, guid, removed_at) SELECT feed_id, guid, ? FROM articles WHERE ${old}`).run(now, before);
    const { changes } = db.prepare(`DELETE FROM articles WHERE ${old}`).run(before);
    db.exec('COMMIT');
    return changes;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function cleanup(now = Date.now()) {
  const days = getArticleRetentionDays();
  const articles = days ? removeOldArticles(now, days) : 0;
  const usageBefore = usageCutoff(now);
  const translateCalls = db.prepare('DELETE FROM translate_calls WHERE at < ?').run(usageBefore).changes;
  const summaryCalls = db.prepare('DELETE FROM summary_calls WHERE at < ?').run(usageBefore).changes;
  return { articles: Number(articles), translate_calls: Number(translateCalls), summary_calls: Number(summaryCalls) };
}

export function runCleanup() {
  try {
    const removed = cleanup();
    if (removed.articles || removed.translate_calls || removed.summary_calls) console.log('cleanup:', JSON.stringify(removed));
  } catch (err) {
    console.error('cleanup failed:', err);
  }
}

import './helpers/env.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, transaction } from '../server/db.js';
import { cleanup, usageCutoff, USAGE_RETENTION_MONTHS, removeOversized, FEED_MAX_BYTES, MAX_REMOVED_PER_FEED } from '../server/cleanup.js';
import { ARTICLE_RETENTION_CHOICES, DEFAULT_ARTICLE_RETENTION_DAYS, getArticleRetentionDays, setArticleRetentionDays } from '../server/settings.js';
import { refreshFeed } from '../server/feeds.js';
import { stubFetch, HOST, rss, xmlResponse } from './helpers/fetch.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 26, 3, 0, 0); // 2026-12-26 12:00 (Japan time)
let stub;
let feedId;
beforeEach(() => {
  for (const table of ['feeds', 'translate_calls', 'summary_calls']) db.exec(`DELETE FROM ${table}`);
  db.exec("DELETE FROM settings WHERE key = 'article_retention_days'");
  feedId = Number(db.prepare("INSERT INTO feeds (url, title, created_at) VALUES (?, 'F', ?)").run(`${HOST}/feed.xml`, NOW).lastInsertRowid);
});
afterEach(() => stub?.restore());

const add = (guid, { read = null, bookmarked = null, created = NOW } = {}) =>
  db.prepare("INSERT INTO articles (feed_id, guid, title, published_at, read_at, bookmarked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(feedId, guid, guid, NOW - 200 * DAY, read, bookmarked, created);
const guids = () => db.prepare('SELECT guid FROM articles WHERE feed_id = ? ORDER BY guid').all(feedId).map((a) => a.guid);

test('deletes articles taken in more than 90 days ago, read or unread, but not bookmarked ones', () => {
  assert.deepEqual([DEFAULT_ARTICLE_RETENTION_DAYS, getArticleRetentionDays(), USAGE_RETENTION_MONTHS], [90, 90, 13]);
  add('old-read-recently', { created: NOW - 91 * DAY, read: NOW - DAY });
  add('old-unread', { created: NOW - 91 * DAY });
  add('old-bookmarked', { created: NOW - 91 * DAY, bookmarked: NOW - 91 * DAY });
  add('recent-read', { created: NOW - 89 * DAY, read: NOW - 89 * DAY });
  add('recent-unread', { created: NOW - 89 * DAY });
  add('old-published-taken-in-now');

  assert.equal(cleanup(NOW).articles, 2);
  assert.deepEqual(guids(), ['old-bookmarked', 'old-published-taken-in-now', 'recent-read', 'recent-unread']);
  assert.equal(cleanup(NOW).articles, 0);
});

test('deleted articles are not ingested again while still in the feed; deleting the feed also clears the remembered ones', async () => {
  add('g-old', { created: NOW - 91 * DAY });
  cleanup(NOW);
  assert.deepEqual(guids(), []);

  const items = [
    { title: 'Removed article', link: `${HOST}/old`, guid: 'g-old', date: NOW - 200 * DAY, html: '<p>a</p>' },
    { title: 'New article', link: `${HOST}/new`, guid: 'g-new', date: NOW - DAY, html: '<p>b</p>' },
  ];
  stub = stubFetch(() => xmlResponse(rss('F', items)));
  assert.equal(await refreshFeed(db.prepare('SELECT * FROM feeds WHERE id = ?').get(feedId)), 1);
  assert.deepEqual(guids(), ['g-new']);

  db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM removed_articles WHERE feed_id = ?').get(feedId).n, 0);
});

test('usage records older than the start of the month 13 months ago (Japan time) are deleted, never cutting mid-month', () => {
  // The month 13 months before 2026-12-26 is 2025-11. Delete what is older than its start (11/1 0:00 Japan time)
  const cutoff = usageCutoff(NOW);
  assert.equal(new Date(cutoff).toISOString(), '2025-10-31T15:00:00.000Z');
  const translate = db.prepare("INSERT INTO translate_calls (at, source, part) VALUES (?, 'article', 'title')");
  const summary = db.prepare("INSERT INTO summary_calls (at, model) VALUES (?, 'm')");
  for (const at of [cutoff - 1, cutoff, NOW]) {
    translate.run(at);
    summary.run(at);
  }
  const removed = cleanup(NOW);
  assert.deepEqual([removed.translate_calls, removed.summary_calls], [1, 1]);
  assert.deepEqual(db.prepare('SELECT at FROM translate_calls ORDER BY at').all().map((r) => r.at), [cutoff, NOW]);
  assert.deepEqual(db.prepare('SELECT at FROM summary_calls ORDER BY at').all().map((r) => r.at), [cutoff, NOW]);
});

test('retention period for articles can be changed in settings; only fixed day counts are allowed, and 0 never deletes', () => {
  assert.deepEqual(ARTICLE_RETENTION_CHOICES, [30, 60, 90, 180, 365, 0]);
  assert.equal(setArticleRetentionDays(45), false);
  assert.equal(setArticleRetentionDays('30'), false);
  assert.equal(getArticleRetentionDays(), 90);

  add('taken-in-40-days-ago', { created: NOW - 40 * DAY });
  add('taken-in-20-days-ago', { created: NOW - 20 * DAY });
  assert.equal(cleanup(NOW).articles, 0);

  assert.equal(setArticleRetentionDays(30), true);
  assert.equal(cleanup(NOW).articles, 1);
  assert.deepEqual(guids(), ['taken-in-20-days-ago']);

  add('taken-in-years-ago', { created: NOW - 2000 * DAY });
  assert.equal(setArticleRetentionDays(0), true);
  assert.equal(cleanup(NOW).articles, 0);
  assert.deepEqual(guids(), ['taken-in-20-days-ago', 'taken-in-years-ago']);
});

test('an error after which SQLite has already rolled back is passed on as it is', () => {
  const full = () => {
    db.exec('ROLLBACK');
    throw new Error('database or disk is full');
  };
  assert.throws(() => transaction(full), /database or disk is full/);
  assert.equal(transaction(() => 1), 1);
});

const addSized = (guid, text, options) => {
  add(guid, options);
  db.prepare('UPDATE articles SET content_html = ? WHERE feed_id = ? AND guid = ?').run(text, feedId, guid);
};

test('when the articles of a feed take up more than its limit, the oldest are deleted and remembered; bookmarked ones are kept and not counted, and other feeds are left alone', () => {
  // Three bytes each: counting characters would let three times as much in
  const body = 'あ'.repeat(1000);
  addSized('bookmarked', body, { created: NOW - 5 * DAY, bookmarked: NOW });
  addSized('oldest', body, { created: NOW - 4 * DAY });
  addSized('older', body, { created: NOW - 3 * DAY });
  add('small', { created: NOW - 2 * DAY });
  addSized('newest', body, { created: NOW - DAY });
  const other = Number(db.prepare("INSERT INTO feeds (url, title, created_at) VALUES (?, 'G', ?)").run(`${HOST}/other.xml`, NOW).lastInsertRowid);
  db.prepare("INSERT INTO articles (feed_id, guid, content_html, published_at, created_at) VALUES (?, 'of-another-feed', ?, 0, 0)").run(other, body);

  assert.equal(removeOversized(NOW, { maxBytes: 8000 }), 1);
  assert.deepEqual(guids(), ['bookmarked', 'newest', 'older', 'small']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM articles WHERE guid = 'of-another-feed'").get().n, 1);
  assert.deepEqual(db.prepare('SELECT guid FROM removed_articles WHERE feed_id = ?').all(feedId).map((r) => r.guid), ['oldest']);
});

test('of articles taken in together, the ones published first are deleted first', () => {
  const publish = db.prepare('UPDATE articles SET published_at = ? WHERE feed_id = ? AND guid = ?');
  // A feed lists the newest first, so the newest gets the lowest ID
  for (const [guid, published] of [['new', 3], ['middle', 2], ['old', 1]]) {
    addSized(guid, 'x'.repeat(1000));
    publish.run(published, feedId, guid);
  }
  assert.equal(removeOversized(NOW, { maxBytes: 2500 }), 1);
  assert.deepEqual(guids(), ['middle', 'new']);
  // Without dates, the order of the feed decides
  db.prepare('UPDATE articles SET published_at = 1 WHERE feed_id = ?').run(feedId);
  removeOversized(NOW, { maxBytes: 1500 });
  assert.deepEqual(guids(), ['new']);
});

test('the limit of 200 MB for each feed applies when new articles are saved and at the daily cleanup, also when articles are never deleted by age', async () => {
  assert.equal(FEED_MAX_BYTES, 200 * 1024 * 1024);
  setArticleRetentionDays(0);
  const large = Buffer.alloc(FEED_MAX_BYTES);
  addSized('large', large, { created: NOW - 2 * DAY });
  stub = stubFetch(() => xmlResponse(rss('F', [{ title: 'New article', link: `${HOST}/new`, guid: 'g-new', date: NOW, html: '<p>b</p>' }])));
  await refreshFeed(db.prepare('SELECT * FROM feeds WHERE id = ?').get(feedId));
  assert.deepEqual(guids(), ['g-new']);

  addSized('large-again', large, { created: NOW - 2 * DAY });
  assert.equal(cleanup(NOW).articles, 1);
  assert.deepEqual(guids(), ['g-new']);
});

test('only the newest records of deleted articles are kept for each feed', () => {
  assert.equal(MAX_REMOVED_PER_FEED, 10_000);
  const insert = db.prepare('INSERT INTO removed_articles (feed_id, guid, removed_at) VALUES (?, ?, ?)');
  transaction(() => {
    for (let i = 0; i < MAX_REMOVED_PER_FEED + 2; i++) insert.run(feedId, `r-${i}`, i);
  });
  cleanup(NOW);
  const { n, oldest } = db.prepare('SELECT COUNT(*) AS n, MIN(removed_at) AS oldest FROM removed_articles WHERE feed_id = ?').get(feedId);
  assert.deepEqual([n, oldest], [MAX_REMOVED_PER_FEED, 2]);
});

test('articles deleted in one cleanup are remembered together even when they are more than the limit, until newer records reach it', () => {
  const insert = db.prepare('INSERT INTO removed_articles (feed_id, guid, removed_at) VALUES (?, ?, ?)');
  const fill = (name, count, at) => transaction(() => {
    for (let i = 0; i < count; i++) insert.run(feedId, `${name}-${i}`, at);
  });
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM removed_articles WHERE feed_id = ?').get(feedId).n;
  fill('together', MAX_REMOVED_PER_FEED + 5, 1);
  cleanup(NOW);
  assert.equal(count(), MAX_REMOVED_PER_FEED + 5);
  fill('newer', MAX_REMOVED_PER_FEED, 2);
  cleanup(NOW);
  assert.equal(count(), MAX_REMOVED_PER_FEED);
});

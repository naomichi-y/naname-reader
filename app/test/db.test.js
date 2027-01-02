import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DB_MODULE = new URL('../server/db.js', import.meta.url).href;
const startWith = (dbPath) => execFileSync(process.execPath, ['-e', `await import(${JSON.stringify(DB_MODULE)})`, '--input-type=module'], { env: { ...process.env, DB_PATH: dbPath } });

const settingsIn = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Object.fromEntries(db.prepare("SELECT key, value FROM settings WHERE key IN ('llm_model', 'translate_engine')").all().map((row) => [row.key, row.value]));
  } finally {
    db.close();
  }
};

test('a new install starts with no LLM model and no translation engine; an install that already has feeds keeps the former defaults, and a choice already saved is not overwritten', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'naname-reader-db-')), 'naname-reader.db');
  startWith(file);
  assert.deepEqual(settingsIn(file), { llm_model: 'none', translate_engine: 'none' });

  const db = new DatabaseSync(file);
  db.exec("DELETE FROM settings; INSERT INTO settings VALUES ('translate_engine', 'deepl'); INSERT INTO feeds (url, title, created_at) VALUES ('http://127.0.0.1/a.xml', 'A', 0)");
  db.close();
  startWith(file);
  assert.deepEqual(settingsIn(file), { llm_model: 'global.anthropic.claude-sonnet-5-6', translate_engine: 'deepl' });
});

test('an account created before the profile icon existed is kept, and gets the icon columns empty', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'naname-reader-db-')), 'naname-reader.db');
  const before = new DatabaseSync(file);
  before.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY CHECK (id = 1), login TEXT NOT NULL, password_hash TEXT NOT NULL, token_version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
    INSERT INTO users VALUES (1, 'reader', 'hash', 7, 1);
  `);
  before.close();

  startWith(file);
  startWith(file);

  const db = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual({ ...db.prepare('SELECT login, password_hash, token_version, icon, icon_type, icon_updated_at FROM users').get() }, { login: 'reader', password_hash: 'hash', token_version: 7, icon: null, icon_type: null, icon_updated_at: null });
  db.close();
});

test('a conversation with all articles from before its questions had an ID is kept, and the server starts', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'naname-reader-db-')), 'naname-reader.db');
  const before = new DatabaseSync(file);
  before.exec(`
    CREATE TABLE ask_messages (id INTEGER PRIMARY KEY, role TEXT NOT NULL, content TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL);
    INSERT INTO ask_messages (role, content, at) VALUES ('user', 'What changed?', 1);
  `);
  before.close();
  startWith(file);
  startWith(file);
  const db = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual({ ...db.prepare('SELECT content, request_id FROM ask_messages').get() }, { content: 'What changed?', request_id: null });
  db.close();
});

test('articles read before the way of reading was recorded are sorted once at startup: those sharing one read time were read with "mark all as read", the others one at a time', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'naname-reader-db-')), 'naname-reader.db');
  startWith(file);
  const before = new DatabaseSync(file);
  before.exec(`
    DROP INDEX articles_read;
    ALTER TABLE articles DROP COLUMN read_by;
    INSERT INTO feeds (id, url, created_at) VALUES (1, 'http://127.0.0.1/a.xml', 0);
    INSERT INTO articles (feed_id, guid, published_at, created_at, read_at) VALUES (1, 'opened', 0, 0, 1000), (1, 'bulk-1', 0, 0, 2000), (1, 'bulk-2', 0, 0, 2000), (1, 'unread', 0, 0, NULL);
  `);
  before.close();

  startWith(file);
  const db = new DatabaseSync(file);
  const readBy = () => Object.fromEntries(db.prepare('SELECT guid, read_by FROM articles').all().map((row) => [row.guid, row.read_by]));
  assert.deepEqual(readBy(), { opened: 'article', 'bulk-1': 'list', 'bulk-2': 'list', unread: null });

  db.exec("UPDATE articles SET read_by = 'article' WHERE guid = 'bulk-1'");
  db.close();
  startWith(file);
  const after = new DatabaseSync(file, { readOnly: true });
  assert.equal(after.prepare("SELECT read_by FROM articles WHERE guid = 'bulk-1'").get().read_by, 'article', 'not sorted again at the next start');
  after.close();
});

test('a site address that is not http or https is cleared at startup together with the validators, so that the next fetch fills it in', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'naname-reader-db-')), 'naname-reader.db');
  startWith(file);
  const before = new DatabaseSync(file);
  before.exec(`
    INSERT INTO feeds (url, site_url, etag, last_modified, created_at)
    VALUES ('http://127.0.0.1/a.xml', '/', 'e', 'm', 0), ('http://127.0.0.1/b.xml', 'https://b.example/', 'e', 'm', 0)
  `);
  before.close();
  startWith(file);
  const db = new DatabaseSync(file, { readOnly: true });
  const rows = db.prepare('SELECT site_url, etag, last_modified FROM feeds ORDER BY url').all().map((row) => Object.values(row));
  db.close();
  assert.deepEqual(rows, [[null, null, null], ['https://b.example/', 'e', 'm']]);
});

test('an install from before the last article ID was recorded starts from its highest ID, and the record is not lowered when that article is deleted; the same goes for feeds', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'naname-reader-db-')), 'naname-reader.db');
  startWith(file);
  const run = (sql) => {
    const db = new DatabaseSync(file);
    db.exec(sql);
    db.close();
  };
  run("DELETE FROM settings WHERE key IN ('last_article_id', 'last_feed_id'); INSERT INTO feeds (id, url, created_at) VALUES (7, 'http://127.0.0.1/a.xml', 0); INSERT INTO articles (id, feed_id, guid, published_at, created_at) VALUES (41, 7, 'a', 0, 0)");
  startWith(file);
  run('PRAGMA foreign_keys = ON; DELETE FROM feeds');
  startWith(file);

  const db = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual(db.prepare("SELECT value FROM settings WHERE key IN ('last_article_id', 'last_feed_id') ORDER BY key").all().map((row) => row.value), ['41', '7']);
  db.close();
});

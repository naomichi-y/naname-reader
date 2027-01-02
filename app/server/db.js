import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const path = process.env.DB_PATH || './data/naname-reader.db';
mkdirSync(dirname(path), { recursive: true });

export const db = new DatabaseSync(path);

export function transaction(run) {
  db.exec('BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    // SQLite rolls back by itself after some errors (a full disk), and a second ROLLBACK would hide them
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS categories (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS feeds (
    id              INTEGER PRIMARY KEY,
    url             TEXT NOT NULL UNIQUE,
    title           TEXT NOT NULL DEFAULT '',
    site_url        TEXT,
    category_id     INTEGER REFERENCES categories(id) ON DELETE SET NULL, -- NULL means uncategorized
    last_fetched_at INTEGER,
    last_error      TEXT,
    created_at      INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS articles (
    id           INTEGER PRIMARY KEY,
    feed_id      INTEGER NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
    guid         TEXT NOT NULL,
    url          TEXT,
    title        TEXT NOT NULL DEFAULT '',
    author       TEXT,
    snippet      TEXT NOT NULL DEFAULT '',
    content_html TEXT NOT NULL DEFAULT '',
    full_html    TEXT,
    published_at INTEGER NOT NULL,
    read_at      INTEGER,
    created_at   INTEGER NOT NULL,
    UNIQUE (feed_id, guid)
  );

  CREATE INDEX IF NOT EXISTS articles_published ON articles (published_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS articles_feed ON articles (feed_id, published_at DESC, id DESC);
`);

const columns = db.prepare('PRAGMA table_info(articles)').all().map((c) => c.name);
if (!columns.includes('image_url')) db.exec('ALTER TABLE articles ADD COLUMN image_url TEXT');
for (const name of ['translated_title', 'translated_html', 'translated_full_html']) {
  if (!columns.includes(name)) db.exec(`ALTER TABLE articles ADD COLUMN ${name} TEXT`);
}
if (!columns.includes('image_checked_at')) db.exec('ALTER TABLE articles ADD COLUMN image_checked_at INTEGER');
if (!columns.includes('summary')) db.exec('ALTER TABLE articles ADD COLUMN summary TEXT');
// Kept so that translations and summaries in the previous language are not shown after the translation language changes (NULL predates the recording and means Japanese)
for (const name of ['source_lang', 'translation_lang', 'summary_lang']) {
  if (!columns.includes(name)) db.exec(`ALTER TABLE articles ADD COLUMN ${name} TEXT`);
}

// Remember articles still listed in the feed so the next fetch does not import them again
db.exec(`
  CREATE TABLE IF NOT EXISTS removed_articles (
    feed_id    INTEGER NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
    guid       TEXT NOT NULL,
    removed_at INTEGER NOT NULL,
    PRIMARY KEY (feed_id, guid)
  ) WITHOUT ROWID
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    login TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  )
`);

if (!db.prepare('PRAGMA table_info(users)').all().some((column) => column.name === 'icon')) {
  db.exec('ALTER TABLE users ADD COLUMN icon BLOB; ALTER TABLE users ADD COLUMN icon_type TEXT; ALTER TABLE users ADD COLUMN icon_updated_at INTEGER');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS passkeys (
    id            INTEGER PRIMARY KEY,
    credential_id TEXT NOT NULL UNIQUE,  -- Key ID chosen by the authenticator (base64url)
    public_key    BLOB NOT NULL,
    counter       INTEGER NOT NULL DEFAULT 0, -- Signature count kept by the authenticator (to notice a cloned key)
    transports    TEXT NOT NULL DEFAULT '[]', -- How to reach the authenticator (JSON array). Passed to the browser at login
    name          TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER
  )
`);

// The origin the passkey was registered from. Keys registered before this column existed are NULL and are filled in at the first successful login
if (!db.prepare('PRAGMA table_info(passkeys)').all().some((column) => column.name === 'origin')) {
  db.exec('ALTER TABLE passkeys ADD COLUMN origin TEXT');
}

db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
db.exec(`
  CREATE TABLE IF NOT EXISTS hidden_feeds (
    url       TEXT PRIMARY KEY,
    title     TEXT NOT NULL,
    site_url  TEXT,
    icon_url  TEXT,
    hidden_at INTEGER NOT NULL
  )
`);
db.exec("UPDATE OR IGNORE settings SET key = 'llm_model' WHERE key = 'summary_model'");
db.exec(`
  INSERT OR IGNORE INTO settings (key, value) SELECT 'last_article_id', COALESCE(MAX(id), 0) FROM articles;
  INSERT OR IGNORE INTO settings (key, value) SELECT 'last_feed_id', COALESCE(MAX(id), 0) FROM feeds;
`);

// "none" became the initial value later. An install that already has feeds keeps the model and engine it was using without having chosen them
const inUse = Boolean(db.prepare('SELECT 1 FROM feeds LIMIT 1').get());
for (const [key, former] of [['llm_model', 'global.anthropic.claude-sonnet-5-6'], ['translate_engine', 'llm']]) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, inUse ? former : 'none');
}

for (const name of ['translated_cut', 'translated_full_cut']) {
  if (!columns.includes(name)) db.exec(`ALTER TABLE articles ADD COLUMN ${name} INTEGER`);
}
if (!columns.includes('bookmarked_at')) db.exec('ALTER TABLE articles ADD COLUMN bookmarked_at INTEGER');

// article: read one at a time, list: "mark all as read". For rows read before this column existed, "mark all as read" is told apart by its rows sharing one read_at
if (!columns.includes('read_by')) {
  db.exec(`
    ALTER TABLE articles ADD COLUMN read_by TEXT;
    UPDATE articles
    SET read_by = CASE WHEN read_at IN (SELECT read_at FROM articles WHERE read_at IS NOT NULL GROUP BY read_at HAVING COUNT(*) > 1) THEN 'list' ELSE 'article' END
    WHERE read_at IS NOT NULL;
  `);
}
db.exec("CREATE INDEX IF NOT EXISTS articles_read ON articles (read_at DESC, id DESC) WHERE read_by = 'article'");

const feedColumns = db.prepare('PRAGMA table_info(feeds)').all().map((c) => c.name);
if (!feedColumns.includes('icon_url')) db.exec('ALTER TABLE feeds ADD COLUMN icon_url TEXT');
// An icon saved as data: (a placeholder some sites put first) is looked for again at the next fetch
db.exec("UPDATE feeds SET icon_url = NULL WHERE icon_url IS NOT NULL AND icon_url NOT LIKE 'http://%' AND icon_url NOT LIKE 'https://%'");
if (!feedColumns.includes('etag')) {
  db.exec(`
    ALTER TABLE feeds ADD COLUMN etag TEXT;
    ALTER TABLE feeds ADD COLUMN last_modified TEXT;
    ALTER TABLE feeds ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE feeds ADD COLUMN next_fetch_at INTEGER;
  `);
}
// Filled in again at the next fetch, which must not be answered with 304
db.exec(`
  UPDATE feeds SET site_url = NULL, etag = NULL, last_modified = NULL
  WHERE site_url IS NOT NULL AND site_url NOT LIKE 'http://%' AND site_url NOT LIKE 'https://%'
`);

if (feedColumns.includes('category')) {
  transaction(() => {
    db.prepare("INSERT OR IGNORE INTO categories (name, created_at) SELECT DISTINCT category, ? FROM feeds WHERE category <> ''").run(Date.now());
    db.exec('ALTER TABLE feeds ADD COLUMN category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL');
    db.exec('UPDATE feeds SET category_id = (SELECT id FROM categories WHERE name = feeds.category)');
    db.exec('ALTER TABLE feeds DROP COLUMN category');
  });
}

db.exec(`
  CREATE TABLE IF NOT EXISTS translate_calls (
    id       INTEGER PRIMARY KEY,
    at       INTEGER NOT NULL,
    source   TEXT NOT NULL,              -- article: a feed article (x: records from when the X feature existed)
    part     TEXT NOT NULL,              -- title / body
    label    TEXT,                       -- What was translated (the article title)
    chars    INTEGER NOT NULL DEFAULT 0, -- Characters sent
    requests INTEGER NOT NULL DEFAULT 0, -- Requests to the translation engine (a long body is sent in chunks)
    error    TEXT
  );
  CREATE INDEX IF NOT EXISTS translate_calls_at ON translate_calls (at);
`);
if (!db.prepare('PRAGMA table_info(translate_calls)').all().some((c) => c.name === 'detect_units')) {
  db.exec('ALTER TABLE translate_calls ADD COLUMN detect_units INTEGER NOT NULL DEFAULT 0');
}
// Records from before the engine column existed are all Amazon Translate (an engine that has since been removed)
{
  const names = db.prepare('PRAGMA table_info(translate_calls)').all().map((c) => c.name);
  if (!names.includes('engine')) db.exec("ALTER TABLE translate_calls ADD COLUMN engine TEXT NOT NULL DEFAULT 'amazon'");
  if (!names.includes('model')) db.exec('ALTER TABLE translate_calls ADD COLUMN model TEXT');
  if (!names.includes('input_tokens')) db.exec('ALTER TABLE translate_calls ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0');
  if (!names.includes('output_tokens')) db.exec('ALTER TABLE translate_calls ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS summary_calls (
    id            INTEGER PRIMARY KEY,
    at            INTEGER NOT NULL,
    label         TEXT,                       -- What was summarized (the article title)
    model         TEXT NOT NULL,              -- ID of the requested model (the price is looked up by this ID)
    input_tokens  INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    error         TEXT
  );
  CREATE INDEX IF NOT EXISTS summary_calls_at ON summary_calls (at);
`);
if (!db.prepare('PRAGMA table_info(summary_calls)').all().some((c) => c.name === 'kind')) {
  db.exec("ALTER TABLE summary_calls ADD COLUMN kind TEXT NOT NULL DEFAULT 'summary'"); // summary / recommend (feed recommendations) / recommend_articles (articles chosen for Home) / chat (questions about an article) / ask, ask_search (questions to all articles: the answer, and the search terms for it)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS chat_messages (
    id         INTEGER PRIMARY KEY,
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    role       TEXT NOT NULL,              -- user / assistant
    content    TEXT NOT NULL,
    at         INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS chat_messages_article ON chat_messages (article_id, id);

  CREATE TABLE IF NOT EXISTS ask_messages (
    id      INTEGER PRIMARY KEY,
    role    TEXT NOT NULL,              -- user / assistant
    content TEXT NOT NULL,              -- An answer cites articles by ID, as in [123]
    sources TEXT NOT NULL DEFAULT '[]', -- The cited articles (JSON: id, title, feed), kept after an article is deleted
    at      INTEGER NOT NULL,
    request_id TEXT                     -- Of a question: named by the screen that sent it
  );
`);
if (!db.prepare('PRAGMA table_info(ask_messages)').all().some((c) => c.name === 'request_id')) db.exec('ALTER TABLE ask_messages ADD COLUMN request_id TEXT');
db.exec('DROP INDEX IF EXISTS idx_ask_messages_request; CREATE INDEX IF NOT EXISTS ask_messages_request ON ask_messages (request_id) WHERE request_id IS NOT NULL');

// Drop the tables of the X feature (referencing children first)
for (const table of ['x_api_calls', 'x_posts', 'x_keywords']) db.exec(`DROP TABLE IF EXISTS ${table}`);

for (const table of ['categories', 'feeds']) {
  const names = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!names.includes('position')) db.exec(`ALTER TABLE ${table} ADD COLUMN position INTEGER`);
}

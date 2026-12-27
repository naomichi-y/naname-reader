// Feed URLs are internal addresses (fetching is always refused) so that nothing goes out to the network
import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { sessionCookie, TEST_USER } from '../test/helpers/session.js';

const SECRET = 'e2e-test-session-secret-0123456789-abcdef';
const HOUR = 3600_000;
const DAY = 24 * HOUR;

// Number of feeds in "Engineering". Long enough that the sidebar does not fit on one screen
export const ENGINEERING_FEEDS = 40;

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

// Nothing is chosen on a new install, and the summary and translation icons are hidden until something is
export const chooseLlm = (db, model = 'global.anthropic.claude-sonnet-5-6', engine = 'llm') =>
  db.exec(`UPDATE settings SET value = '${model}' WHERE key = 'llm_model'; UPDATE settings SET value = '${engine}' WHERE key = 'translate_engine'`);

function seed(db) {
  const now = Date.now();
  const ids = {};
  const insert = (table, row) => {
    const columns = Object.keys(row);
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...Object.values(row));
    return Number(lastInsertRowid);
  };
  insert('users', TEST_USER);
  chooseLlm(db);
  db.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('language', 'ja')");
  // Set icon_url so the app does not go looking for an icon
  const feed = (row) =>
    insert('feeds', { icon_url: 'http://127.0.0.1/icon.png', last_fetched_at: now - 1000, created_at: now, ...row });
  // Set image_checked_at and source_lang (Japanese) so the app neither looks for a thumbnail nor calls the translation engine
  const article = (row) =>
    insert('articles', {
      guid: `${row.feed_id}-${row.title}`,
      snippet: '',
      content_html: `<p>Body of ${row.title}.</p>`,
      created_at: now,
      image_checked_at: now,
      source_lang: 'ja',
      ...row,
    });

  ids.engineering = insert('categories', { name: 'Engineering', position: 0, created_at: now });
  ids.news = insert('categories', { name: 'News', position: 1, created_at: now });
  ids.later = insert('categories', { name: 'Later', position: 2, created_at: now });

  ids.eng = [];
  for (let i = 1; i <= ENGINEERING_FEEDS; i++) {
    const n = String(i).padStart(2, '0');
    ids.eng.push(feed({ url: `http://127.0.0.1/eng-${n}.xml`, title: `Eng Feed ${n}`, category_id: ids.engineering, position: i }));
  }
  ids.alpha = feed({ url: 'http://127.0.0.1/alpha.xml', title: 'Alpha News', category_id: ids.news, position: 0 });
  ids.beta = feed({ url: 'http://127.0.0.1/beta.xml', title: 'Beta News', category_id: ids.news, position: 1 });
  ids.gamma = feed({ url: 'http://127.0.0.1/gamma.xml', title: 'Gamma', category_id: null });

  ids.lambda = article({ feed_id: ids.alpha, title: 'AWS Lambda update', snippet: 'A serverless topic', published_at: now - 1 * HOUR });
  ids.budget = article({ feed_id: ids.alpha, title: 'Budget plan for next year', published_at: now - 2 * HOUR });
  ids.old = article({ feed_id: ids.alpha, title: 'Last week in review', published_at: now - 3 * DAY, read_at: now - DAY });
  ids.weather = article({ feed_id: ids.beta, title: 'Weekend weather', published_at: now - 4 * HOUR });
  ids.k8s = article({ feed_id: ids.eng[0], title: 'Kubernetes tips', published_at: now - 5 * HOUR });
  ids.notice = article({ feed_id: ids.gamma, title: 'News from Gamma', published_at: now - 30 * HOUR });
  return ids;
}

export const test = base.extend({
  app: async ({}, use) => {
    const port = await freePort();
    const dir = mkdtempSync(join(tmpdir(), 'naname-reader-e2e-'));
    const dbPath = join(dir, 'test.db');
    const server = spawn(process.execPath, ['server/index.js'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        DB_PATH: dbPath,
        SESSION_SECRET: SECRET,
        // Keep the app from fetching unit prices from the AWS price list
        PRICE_LOOKUP: 'off',
        // Even if code that calls AWS is reached, keep it from going out to look for credentials
        AWS_REGION: 'ap-northeast-1',
        AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
        AWS_EC2_METADATA_DISABLED: 'true',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
      await new Promise((resolve, reject) => {
        server.stdout.on('data', (chunk) => String(chunk).includes('listening') && resolve());
        server.on('exit', (code) => reject(new Error(`The server did not start (${code}). Run npm run build first`)));
      });
      const db = new DatabaseSync(dbPath);
      const ids = seed(db);
      await use({ url: `http://127.0.0.1:${port}`, ids, db });
      db.close();
    } finally {
      server.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  },

  baseURL: async ({ app }, use) => {
    await use(app.url);
  },

  page: async ({ page, context, app }, use) => {
    await context.addCookies([
      {
        name: 'naname_session',
        value: sessionCookie(SECRET).split('=')[1],
        url: app.url,
      },
    ]);
    // Never let E2E call the billed translation, summary and chat APIs; fail the test if it tries
    const paid = [];
    await context.route((url) => /\/api\/articles\/[^/]+\/(translate|summarize|chat)/.test(url.pathname) || ['/api/recommendations', '/api/home/recommended'].includes(url.pathname), (route) => {
      if (route.request().method() === 'GET') return route.continue();
      paid.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      return route.fulfill({ status: 503, json: { error: 'Not called in E2E' } });
    });
    await use(page);
    expect(paid, 'E2E never calls the translation, summary, chat or recommendation APIs').toEqual([]);
  },
});

export { expect };

export const sidebar = (page) => page.locator('.sidebar');
export const groups = (page) => page.locator('.sidebar .group');
export const group = (page, name) =>
  groups(page).filter({ has: page.locator('.nav-row.category .nav-label', { hasText: new RegExp(`^${name}$`) }) });
export const categoryRow = (page, name) => group(page, name).locator('.nav-row.category');
export const feedRow = (page, title) =>
  page.locator('.sidebar .nav-row.feed').filter({ has: page.locator('.nav-label', { hasText: new RegExp(`^${title}$`) }) });
export const categoryNames = (page) => groups(page).locator('.nav-row.category .nav-label');
export const feedNames = (page, categoryName) => group(page, categoryName).locator('.nav-row.feed .nav-label');

export const savedCategories = (db) =>
  db.prepare('SELECT name FROM categories ORDER BY position IS NULL, position, name COLLATE NOCASE').all().map((c) => c.name);

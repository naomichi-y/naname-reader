import './helpers/env.js';
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/db.js';
import { Hono } from 'hono';
import { addFeed as registerFeed, discoverFeed, refreshFeed, refreshAll, isRefreshing, settledGuids } from '../server/feeds.js';
import { installFeedApi } from '../server/api-feeds.js';
import { HttpError } from '../server/net.js';
import { stubFetch, HOST, rss, atom, xmlResponse, htmlResponse } from './helpers/fetch.js';

let stub;
beforeEach(() => db.exec('DELETE FROM feeds'));
afterEach(() => stub?.restore());

const addFeed = (fields = {}) => {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO feeds (url, title, site_url, last_fetched_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(fields.url ?? `${HOST}/feed.xml`, fields.title ?? '', fields.site_url ?? null, fields.last_fetched_at ?? null, Date.now());
  return db.prepare('SELECT * FROM feeds WHERE id = ?').get(lastInsertRowid);
};
const getFeed = (id) => db.prepare('SELECT * FROM feeds WHERE id = ?').get(id);
const articlesOf = (feedId) => db.prepare('SELECT * FROM articles WHERE feed_id = ? ORDER BY id').all(feedId);

test('a feed URL is used as is', async () => {
  stub = stubFetch(() => xmlResponse(rss('Direct feed', [])));
  const found = await discoverFeed(`${HOST}/feed.xml`);
  assert.equal(found.url, `${HOST}/feed.xml`);
  assert.equal(found.parsed.title, 'Direct feed');
});

test('a site URL is resolved to its feed through link rel="alternate"', async () => {
  stub = stubFetch((url) =>
    url === `${HOST}/`
      ? htmlResponse('<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"><title>Site</title></head><body><p>Body</body></html>')
      : url === `${HOST}/rss.xml`
        ? xmlResponse(rss('Discovered feed', []))
        : null,
  );
  const found = await discoverFeed(`${HOST}/`);
  assert.equal(found.url, `${HOST}/rss.xml`);
  assert.equal(found.parsed.title, 'Discovered feed');
});

test('returns 400 when no feed is found', async () => {
  stub = stubFetch(() => htmlResponse('<!doctype html><html><head><title>Nothing here</title></head><body><p>Body</body></html>'));
  await assert.rejects(discoverFeed(`${HOST}/`), (err) => err instanceof HttpError && err.status === 400);
});

test('ingests articles and saves the name and fetch time, without ingesting the same article twice', async () => {
  const now = Date.now();
  const items = [
    { title: 'Article 1', link: `${HOST}/1`, guid: 'g1', date: now - 3600_000, html: '<p>Body 1</p><script>x()</script><img src="/a.png">' },
    { title: 'Article 2', link: `${HOST}/2`, guid: 'g2', date: now - 7200_000, html: `<p>${'Long body'.repeat(200)}</p>` },
  ];
  stub = stubFetch(() => xmlResponse(rss('Test feed', items)));
  const feed = addFeed();

  assert.equal(await refreshFeed(feed), 2);
  const saved = getFeed(feed.id);
  assert.equal(saved.title, 'Test feed');
  assert.equal(saved.last_error, null);
  assert.ok(saved.last_fetched_at >= now);

  const [first, second] = articlesOf(feed.id);
  assert.equal(first.title, 'Article 1');
  assert.equal(first.url, `${HOST}/1`);
  assert.doesNotMatch(first.content_html, /script/, 'the body is sanitized before saving');
  assert.equal(first.image_url, `${HOST}/a.png`, 'the first image in the body becomes the thumbnail');
  assert.equal(first.read_at, null);
  assert.equal(second.snippet.length, 300, 'the snippet is at most 300 characters');

  assert.equal(await refreshFeed(getFeed(feed.id)), 0, 'the second run adds nothing');
  assert.equal(articlesOf(feed.id).length, 2);
});

test('only http and https article URLs are saved (javascript: and the like do not become source links)', async () => {
  const items = [
    { title: 'Unsafe link', link: 'javascript:alert(1)', guid: 'bad', date: Date.now(), html: '<p>Body</p>' },
    { title: 'Normal link', link: `${HOST}/ok`, guid: 'ok', date: Date.now() - 1000, html: '<p>Body</p>' },
  ];
  stub = stubFetch(() => xmlResponse(rss('Feeds', items)));
  const feed = addFeed();
  assert.equal(await refreshFeed(feed), 2);
  assert.deepEqual(articlesOf(feed.id).map((a) => [a.guid, a.url]).sort(), [['bad', null], ['ok', `${HOST}/ok`]]);
});

test('an article whose image search is done is not reprocessed on the next refresh', async () => {
  const items = [{ title: 'Articles', link: `${HOST}/1`, guid: 'g1', date: Date.now(), html: '<p>No image</p>' }];
  stub = stubFetch(() => xmlResponse(rss('Feeds', items)));
  const feed = addFeed();
  await refreshFeed(feed);
  db.prepare('UPDATE articles SET image_checked_at = ? WHERE feed_id = ?').run(Date.now(), feed.id);
  items[0].html = '<p>With image</p><img src="/late.png">';
  await refreshFeed(getFeed(feed.id));
  assert.equal(articlesOf(feed.id)[0].image_url, null);
  db.prepare('UPDATE articles SET image_checked_at = NULL WHERE feed_id = ?').run(feed.id);
  await refreshFeed(getFeed(feed.id));
  assert.equal(articlesOf(feed.id)[0].image_url, `${HOST}/late.png`);
});

test('a user-given name is not overwritten by a fetch', async () => {
  stub = stubFetch(() => xmlResponse(rss('Publisher name', [])));
  const feed = addFeed({ title: 'My own name' });
  await refreshFeed(feed);
  assert.equal(getFeed(feed.id).title, 'My own name');
});

test('articles with a future date or no date get the fetch time', async () => {
  const before = Date.now();
  stub = stubFetch(() =>
    xmlResponse(
      rss('Dated', [
        { title: 'Future', guid: 'future', date: before + 30 * 86400_000 },
        { title: 'No date', guid: 'nodate' },
      ]),
    ),
  );
  const feed = addFeed();
  await refreshFeed(feed);
  const after = Date.now();
  for (const article of articlesOf(feed.id)) {
    assert.ok(article.published_at >= before && article.published_at <= after, article.title);
  }
});

test('at most the first 100 items are ingested per fetch', async () => {
  const items = Array.from({ length: 120 }, (_, i) => ({ title: `Article ${i}`, guid: `g${i}`, date: Date.now() - i * 1000 }));
  stub = stubFetch(() => xmlResponse(rss('Big feed', items)));
  const feed = addFeed();
  assert.equal(await refreshFeed(feed), 100);
});

test('a fetch failure saves the reason, and the next success clears it', async () => {
  let ok = false;
  stub = stubFetch(() => (ok ? xmlResponse(rss('Recovered', [])) : new Response('error', { status: 500 })));
  const feed = addFeed({ url: `https://203.0.113.10/feed.xml`, last_fetched_at: 1 });

  assert.equal(await refreshFeed(feed), 0);
  assert.equal(getFeed(feed.id).last_error, 'HTTP 500');

  ok = true;
  await refreshFeed(getFeed(feed.id));
  assert.equal(getFeed(feed.id).last_error, null);
});

test('angle brackets written in a title are kept, and a pair of formatting tags is taken off', async () => {
  stub = stubFetch(() =>
    xmlResponse(
      rss('Rust &lt;3 blog', [
        { title: 'Why Vec&lt;T&gt; beats &lt;div&gt; soup', guid: 'a' },
        { title: '&lt;b&gt;Bold&lt;/b&gt; news &amp;amp; more', guid: 'b' },
      ]),
    ),
  );
  const feed = addFeed();
  await refreshFeed(feed);
  assert.deepEqual(articlesOf(feed.id).map((a) => a.title), ['Why Vec<T> beats <div> soup', 'Bold news & more']);
  assert.equal(getFeed(feed.id).title, 'Rust <3 blog');
});

test('the second fetch sends the validators of the first, and a 304 adds nothing and is not a failure', async () => {
  const validators = { etag: '"v1"', 'last-modified': 'Sat, 26 Dec 2026 00:00:00 GMT' };
  stub = stubFetch((url, init) =>
    init.headers['if-none-match']
      ? new Response(null, { status: 304 })
      : new Response(rss('Cached', [{ title: 'One', guid: 'one' }]), { headers: { 'content-type': 'application/rss+xml', ...validators } }),
  );
  const feed = addFeed();
  assert.equal(await refreshFeed(feed), 1);
  assert.equal(stub.calls[0].init.headers['if-none-match'], undefined);

  assert.equal(await refreshFeed(getFeed(feed.id)), 0);
  assert.equal(stub.calls[1].init.headers['if-none-match'], '"v1"');
  assert.equal(stub.calls[1].init.headers['if-modified-since'], validators['last-modified']);
  const after = getFeed(feed.id);
  assert.deepEqual([after.last_error, after.fail_count, after.next_fetch_at, articlesOf(feed.id).length], [null, 0, null, 1]);
});

test('each failure in a row doubles the wait, Retry-After lengthens it, and a success clears it', async () => {
  const MINUTE = 60_000;
  let response = () => new Response('error', { status: 500 });
  stub = stubFetch(() => response());
  const feed = addFeed({ url: `https://203.0.113.10/feed.xml`, last_fetched_at: 1 });
  const waitOf = (row) => Math.round((row.next_fetch_at - row.last_fetched_at) / MINUTE);

  await refreshFeed(feed);
  assert.deepEqual([getFeed(feed.id).fail_count, waitOf(getFeed(feed.id))], [1, 30]);
  await refreshFeed(getFeed(feed.id));
  assert.deepEqual([getFeed(feed.id).fail_count, waitOf(getFeed(feed.id))], [2, 60]);

  response = () => new Response('slow down', { status: 429, headers: { 'retry-after': '18000' } });
  await refreshFeed(getFeed(feed.id));
  assert.deepEqual([getFeed(feed.id).last_error, waitOf(getFeed(feed.id))], ['HTTP 429', 300]);

  response = () => new Response('slow down', { status: 429, headers: { 'retry-after': '999999999' } });
  await refreshFeed(getFeed(feed.id));
  assert.equal(waitOf(getFeed(feed.id)), 24 * 60);

  response = () => xmlResponse(rss('Recovered', []));
  await refreshFeed(getFeed(feed.id));
  assert.deepEqual([getFeed(feed.id).fail_count, getFeed(feed.id).next_fetch_at], [0, null]);
});

test('a run over all feeds leaves out a feed that is still waiting after a failure', async () => {
  stub = stubFetch(() => xmlResponse(rss('Feed', [])));
  const waiting = addFeed({ url: `${HOST}/waiting.xml`, last_fetched_at: 1 });
  const due = addFeed({ url: `${HOST}/due.xml`, last_fetched_at: 1 });
  db.prepare('UPDATE feeds SET fail_count = 1, next_fetch_at = ? WHERE id = ?').run(Date.now() + 20 * 60_000, waiting.id);
  db.prepare('UPDATE feeds SET fail_count = 1, next_fetch_at = ? WHERE id = ?').run(Date.now() - 1, due.id);

  await refreshAll();
  const fetched = stub.calls.map((call) => call.url);
  assert.ok(fetched.includes(`${HOST}/due.xml`));
  assert.ok(!fetched.includes(`${HOST}/waiting.xml`));
});

test('a response that cannot be read as a feed is recorded as a parse failure', async () => {
  stub = stubFetch(() => htmlResponse('<!doctype html><html><body><p>not a feed</body></html>'));
  const feed = addFeed({ url: `https://203.0.113.10/feed.xml`, last_fetched_at: 1 });
  await refreshFeed(feed);
  assert.match(getFeed(feed.id).last_error, /Could not parse/);
});

test('retries with https:// when http:// fails and rewrites the URL on success', async () => {
  stub = stubFetch((url) => (url.startsWith('https://') ? xmlResponse(rss('https feed', [{ title: 'A', guid: 'a' }])) : null));
  for (const url of ['http://203.0.113.10/feed.xml', 'HTTP://203.0.113.10/feed.xml', 'http://203.0.113.10:80/feed.xml']) {
    const feed = addFeed({ url, last_fetched_at: 1 });
    assert.equal(await refreshFeed(feed), 1);
    const saved = getFeed(feed.id);
    assert.equal(saved.url, 'https://203.0.113.10/feed.xml');
    assert.equal(saved.last_error, null);
    db.exec('DELETE FROM feeds');
  }
});

test('a site that asks to wait (429, 503, Retry-After) is not requested again at once, with https:// or through the site page', async () => {
  for (const [status, headers] of [[429, {}], [503, {}], [403, { 'retry-after': '18000' }]]) {
    stub = stubFetch(() => new Response('slow down', { status, headers }));
    const feed = addFeed({ url: `http://203.0.113.10/wait-${status}.xml`, site_url: 'http://203.0.113.10/' });
    await refreshFeed(feed);
    assert.equal(stub.calls.length, 1, String(status));
    assert.equal(getFeed(feed.id).url, feed.url);
    assert.equal(getFeed(feed.id).last_error, `HTTP ${status}`);
    stub.restore();
  }
});

test('when the https:// retry is asked to wait, the site page is not requested and its Retry-After is followed', async () => {
  stub = stubFetch((url) =>
    url.startsWith('https://') ? new Response('slow down', { status: 429, headers: { 'retry-after': '18000' } }) : new Response('gone', { status: 404 }));
  const feed = addFeed({ url: 'http://203.0.113.10/https-wait.xml', site_url: 'http://203.0.113.10/' });
  const before = Date.now();
  await refreshFeed(feed);
  assert.equal(stub.calls.length, 2);
  assert.ok(getFeed(feed.id).next_fetch_at >= before + 18000 * 1000);
});

test('a feed whose first fetch was asked to wait is still looked up from the site page on a later failure', async () => {
  const feed = addFeed({ url: 'https://203.0.113.10/moved.xml', site_url: 'https://203.0.113.10/' });
  stub = stubFetch(() => new Response('slow down', { status: 429 }));
  await refreshFeed(feed);
  assert.equal(getFeed(feed.id).last_fetched_at, null);
  stub.restore();
  stub = stubFetch(() => new Response('gone', { status: 404 }));
  await refreshFeed(getFeed(feed.id));
  assert.ok(stub.calls.length > 1);
  assert.ok(getFeed(feed.id).last_fetched_at);
});

test('a feed that has never been fetched is rediscovered from the site page', async () => {
  stub = stubFetch((url) =>
    url === 'https://203.0.113.10/'
      ? htmlResponse('<!doctype html><html><head><link rel="alternate" type="application/atom+xml" href="/new-feed.xml"></head><body><p>x</body></html>')
      : url === 'https://203.0.113.10/new-feed.xml'
        ? xmlResponse(rss('Moved', [{ title: 'A', guid: 'a' }]))
        : null,
  );
  const feed = addFeed({ url: 'https://203.0.113.10/old-feed.xml', site_url: 'https://203.0.113.10/' });
  assert.equal(await refreshFeed(feed), 1);
  assert.equal(getFeed(feed.id).url, 'https://203.0.113.10/new-feed.xml');
});

test('deleting a feed also deletes its articles', async () => {
  stub = stubFetch(() => xmlResponse(rss('Feed to delete', [{ title: 'A', guid: 'a' }])));
  const feed = addFeed();
  await refreshFeed(feed);
  db.prepare('DELETE FROM feeds WHERE id = ?').run(feed.id);
  assert.equal(articlesOf(feed.id).length, 0);
});

test('an Atom entry takes its thumbnail from a link with rel="enclosure" and an image type (the form Hatena Blog uses); an enclosure of another type is not used, and the link to the article is unchanged', async () => {
  const feed = addFeed();
  stub = stubFetch(() =>
    xmlResponse(
      atom('Atom feed', [
        { title: 'With image', link: `${HOST}/a/1`, enclosure: `${HOST}/img/1.png` },
        { title: 'With audio', link: `${HOST}/a/2`, enclosure: `${HOST}/audio/2.mp3`, type: 'audio/mpeg' },
      ]),
    ),
  );
  await refreshFeed(feed);
  assert.deepEqual(articlesOf(feed.id).map((a) => [a.title, a.url, a.image_url]), [
    ['With image', `${HOST}/a/1`, `${HOST}/img/1.png`],
    ['With audio', `${HOST}/a/2`, null],
  ]);
});

test('an RSS enclosure whose type is not a media type is still used as the thumbnail when its URL ends in an image extension (the form Zenn uses); an enclosure of another file is not', async () => {
  const feed = addFeed();
  const item = (title, url) => `<item><title>${title}</title><link>${HOST}/${title}</link><enclosure url="${url}" length="0" type="false"/></item>`;
  stub = stubFetch(() => xmlResponse(`<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>${HOST}/</link>${item('a', `${HOST}/og/a.png?_a=1`)}${item('b', `${HOST}/audio/b.mp3`)}</channel></rss>`));
  await refreshFeed(feed);
  assert.deepEqual(articlesOf(feed.id).map((a) => [a.title, a.image_url]), [['a', `${HOST}/og/a.png?_a=1`], ['b', null]]);
});

test('a site address that is not http or https is not saved, and a long author is cut', async () => {
  const xml = rss('F', [{ title: 'A', guid: 'a', html: '<p>x</p>' }])
    .replace(`<link>${HOST}/</link>`, '<link>javascript:alert(1)</link>')
    .replace('<guid>a</guid>', `<guid>a</guid><author>${'n'.repeat(5000)}</author>`);
  stub = stubFetch(() => xmlResponse(xml));
  const feed = addFeed();
  await refreshFeed(feed);
  assert.equal(getFeed(feed.id).site_url, null);
  assert.equal(articlesOf(feed.id)[0].author.length, 200);
});

// The first leaves an error behind in a parser that is used again, and the second then never gets an answer
test('broken documents in a row do not stop the fetching of other feeds', { timeout: 8000 }, async () => {
  const broken = ['<a></b></a>', '<a><_>x</_></a>', '<a><_>x</_></a>'];
  stub = stubFetch(() => xmlResponse(broken.shift() ?? rss('Fine', [])));
  await refreshFeed(addFeed({ last_fetched_at: 1 }));
  await refreshFeed(addFeed({ url: `${HOST}/other.xml`, last_fetched_at: 1 }));
  const fine = addFeed({ url: `${HOST}/fine.xml` });
  await refreshFeed(fine);
  assert.equal(getFeed(fine.id).title, 'Fine');
});

test('a feed link inside a comment or a script is not used, and the character references in the link are decoded', async () => {
  const link = (href) => `<link rel="alternate" type="application/rss+xml" href="${href}">`;
  const page = `<html><head><!-- ${link('/old.xml')} --><script>var a = '${link('/script.xml')}'</script>${link('/feed?a=1&#38;b=2&amp;c=3')}</head></html>`;
  stub = stubFetch((url) => (url === `${HOST}/` ? htmlResponse(page) : url === `${HOST}/feed?a=1&b=2&c=3` ? xmlResponse(rss('Live', [])) : null));
  assert.equal((await discoverFeed(`${HOST}/`)).parsed.title, 'Live');
});

test('an item whose link, guid or title has attributes but no text does not stop the feed', async () => {
  const feed = addFeed();
  stub = stubFetch(() => xmlResponse(`<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>${HOST}/</link>
    <item><title>A</title><guid>a</guid><link href="${HOST}/a" rel="alternate"/></item>
    <item><title>B</title><guid isPermaLink="false"></guid><link>${HOST}/b</link></item>
    <item><title type="html"></title><guid isPermaLink="false">c</guid><link>${HOST}/c</link></item></channel></rss>`));
  await refreshFeed(feed);
  assert.equal(getFeed(feed.id).last_error, null);
  assert.deepEqual(articlesOf(feed.id).map((a) => [a.guid, a.url]), [['a', null], [`${HOST}/b`, `${HOST}/b`], ['c', `${HOST}/c`]]);
});

test('the first feed link that can be used is taken, and an & that is not escaped in it is kept as written', async () => {
  const link = (href) => `<link rel="alternate" type="application/rss+xml" href="${href}">`;
  const page = `<html><head>${link('feed:https://a.example/rss')}${link('/feed?type=rss&section=news')}</head></html>`;
  stub = stubFetch((url) => (url === `${HOST}/` ? htmlResponse(page) : url === `${HOST}/feed?type=rss&section=news` ? xmlResponse(rss('News', [])) : null));
  assert.equal((await discoverFeed(`${HOST}/`)).parsed.title, 'News');
});

test('an article saved by its title, before its relative URL could be resolved, gets the URL instead of being added again', async () => {
  const { id } = addFeed();
  const published = Date.parse('2026-01-02T00:00:00Z');
  const save = db.prepare('INSERT INTO articles (feed_id, guid, url, title, published_at, read_at, bookmarked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  save.run(id, 'First', null, 'First', published, 5, 6, 1);
  save.run(id, 'Weekly', null, 'Weekly', published, 5, null, 1);
  db.prepare('INSERT INTO removed_articles (feed_id, guid, removed_at) VALUES (?, ?, ?)').run(id, 'Removed', 1);
  const item = (title, path, date) => `<item><title>${title}</title><link>${path}</link><pubDate>${date}</pubDate></item>`;
  const old = 'Fri, 02 Jan 2026 00:00:00 GMT';
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Relative</title><link>/</link>
    ${item('First', '/first', old)}${item('Weekly', '/weekly-2', 'Fri, 09 Jan 2026 00:00:00 GMT')}${item('Weekly', '/weekly-1', old)}${item('Removed', '/removed', old)}
    </channel></rss>`;
  stub = stubFetch(() => xmlResponse(xml));
  for (let i = 0; i < 2; i++) {
    await refreshFeed(getFeed(id));
    assert.deepEqual(
      articlesOf(id).map((a) => [a.title, new URL(a.url).pathname, a.read_at, a.bookmarked_at]),
      [['First', '/first', 5, 6], ['Weekly', '/weekly-1', 5, null], ['Weekly', '/weekly-2', null, null]],
    );
  }
});

test('a new article is not taken for an old one of the same title that was saved without a date', async () => {
  const { id } = addFeed();
  const takenIn = Date.now() - 3 * 60 * 60 * 1000;
  db.prepare('INSERT INTO articles (feed_id, guid, title, published_at, read_at, created_at) VALUES (?, ?, ?, ?, 5, ?)').run(id, 'Weekly', 'Weekly', takenIn, takenIn);
  const date = new Date(Date.now() - 60 * 60 * 1000).toUTCString();
  stub = stubFetch(() => xmlResponse(`<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>/</link><item><title>Weekly</title><link>/weekly-2</link><pubDate>${date}</pubDate></item></channel></rss>`));
  await refreshFeed(getFeed(id));
  assert.deepEqual(articlesOf(id).map((a) => [a.guid, a.read_at]).sort(), [['Weekly', 5], [`${HOST}/weekly-2`, null]]);
});

test('a feed with a guid longer than 2,048 characters is a failed fetch that saves nothing, and is taken in again once it is corrected', async () => {
  const feed = addFeed({ last_fetched_at: 1 });
  const items = (length) => [{ title: 'A', guid: 'a' }, { title: 'B', guid: 'b'.repeat(length) }];
  stub = stubFetch(() => xmlResponse(rss('F', items(2049))));
  await refreshFeed(feed);
  const failed = getFeed(feed.id);
  assert.match(failed.last_error, /article ID that is too long/);
  assert.equal(failed.fail_count, 1);
  assert.ok(failed.next_fetch_at > Date.now());
  assert.equal(articlesOf(feed.id).length, 0);
  await assert.rejects(discoverFeed(feed.url), (err) => err instanceof HttpError && err.status === 422);
  stub.restore();
  stub = stubFetch(() => xmlResponse(rss('F', items(2048))));
  await refreshFeed(failed);
  assert.equal(getFeed(feed.id).last_error, null);
  assert.equal(articlesOf(feed.id).length, 2);
});

test('a long title used in place of a guid is cut and does not fail the feed', async () => {
  const feed = addFeed();
  stub = stubFetch(() => xmlResponse(`<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>${HOST}/</link><item><title>${'t'.repeat(5000)}</title></item></channel></rss>`));
  for (let i = 0; i < 2; i++) await refreshFeed(getFeed(feed.id));
  assert.deepEqual(articlesOf(feed.id).map((a) => a.guid.length), [2048]);
});

test('at most 1,000 guids are loaded for a fetch, and an older article still in the feed is not added again', async () => {
  const { id } = addFeed();
  const save = db.prepare('INSERT INTO articles (feed_id, guid, title, image_url, published_at, created_at) VALUES (?, ?, ?, ?, 1, 1)');
  const remove = db.prepare('INSERT INTO removed_articles (feed_id, guid, removed_at) VALUES (?, ?, ?)');
  for (let i = 0; i < 600; i++) {
    save.run(id, `saved-${i}`, 'S', `${HOST}/i.png`);
    remove.run(id, `removed-${i}`, i);
  }
  const guids = settledGuids(id);
  assert.equal(guids.length, 1000);
  assert.deepEqual(['saved-99', 'saved-100', 'removed-99', 'removed-100'].map((guid) => guids.includes(guid)), [false, true, false, true]);
  stub = stubFetch(() => xmlResponse(rss('F', [{ title: 'S', guid: 'saved-0' }, { title: 'R', guid: 'removed-0' }])));
  await refreshFeed(getFeed(id));
  assert.equal(getFeed(id).last_error, null);
  assert.equal(articlesOf(id).length, 600);
});

test('relative links of a feed that redirects are resolved against the address it was read from', async () => {
  const moved = 'http://203.0.113.20/new/feed.xml';
  stub = stubFetch((url) =>
    url === moved
      ? xmlResponse('<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>/</link><item><title>A</title><link>/a</link></item></channel></rss>')
      : new Response(null, { status: 301, headers: { location: moved } }),
  );
  const feed = addFeed();
  await refreshFeed(feed);
  assert.equal(getFeed(feed.id).site_url, 'http://203.0.113.20/');
  assert.deepEqual(articlesOf(feed.id).map((a) => a.url), ['http://203.0.113.20/a']);
});

test('an article saved or removed under a title longer than 2,048 characters is not added again', async () => {
  const { id } = addFeed();
  const saved = 's'.repeat(5000);
  const removed = 'r'.repeat(5000);
  db.prepare('INSERT INTO articles (feed_id, guid, title, published_at, read_at, created_at) VALUES (?, ?, ?, 1, 5, 1)').run(id, saved, 'S');
  db.prepare('INSERT INTO removed_articles (feed_id, guid, removed_at) VALUES (?, ?, 1)').run(id, removed);
  const feedOf = (link) => `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>${HOST}/</link>${[saved, removed].map((title) => `<item><title>${title}</title>${link(title[0])}</item>`).join('')}</channel></rss>`;
  stub = stubFetch(() => xmlResponse(feedOf(() => '')));
  for (let i = 0; i < 2; i++) await refreshFeed(getFeed(id));
  assert.deepEqual(articlesOf(id).map((a) => [a.guid, a.read_at]), [[saved, 5]]);
  stub.restore();
  stub = stubFetch(() => xmlResponse(feedOf((name) => `<link>/${name}</link>`)));
  for (let i = 0; i < 2; i++) await refreshFeed(getFeed(id));
  assert.deepEqual(articlesOf(id).map((a) => [a.guid, a.read_at]), [[`${HOST}/s`, 5]]);
});

test('articles of a feed deleted while it was being fetched are not added to a feed registered meanwhile', async () => {
  const api = new Hono();
  installFeedApi(api);
  const register = (name) => api.request('/opml', { method: 'POST', body: `<opml version="2.0"><body><outline type="rss" text="${name}" xmlUrl="${HOST}/${name}.xml"/></body></opml>` });
  stub = stubFetch(async (url) => {
    if (url === `${HOST}/new.xml`) return xmlResponse(rss('New', []));
    if (url !== `${HOST}/old.xml`) return null;
    db.exec('DELETE FROM feeds');
    await register('new');
    return xmlResponse(rss('Old', [{ title: 'Of the deleted feed', link: `${HOST}/1`, guid: '1' }]));
  });
  await register('old');
  while (isRefreshing()) await new Promise((resolve) => setTimeout(resolve, 5));

  assert.deepEqual(db.prepare('SELECT url FROM feeds').all().map((feed) => feed.url), [`${HOST}/new.xml`]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM articles').get().n, 0);
});

test('a feed is not registered when its ID cannot be recorded', () => {
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON settings WHEN NEW.key = 'last_feed_id' BEGIN SELECT RAISE(ABORT, 'refused'); END");
  try {
    assert.throws(() => registerFeed({ url: `${HOST}/feed.xml`, categoryId: null }), /refused/);
  } finally {
    db.exec('DROP TRIGGER refuse');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM feeds').get().n, 0);
});

test('a feed listed twice in an OPML file is registered in its first folder, and no empty category is left', async () => {
  const api = new Hono();
  installFeedApi(api);
  stub = stubFetch(() => xmlResponse(rss('Twice', [])));
  db.exec('DELETE FROM categories');
  const folder = (name) => `<outline text="${name}"><outline type="rss" text="Twice" xmlUrl="${HOST}/twice.xml"/></outline>`;
  const res = await api.request('/opml', { method: 'POST', body: `<opml version="2.0"><body>${folder('News')}${folder('Tech')}</body></opml>` });
  while (isRefreshing()) await new Promise((resolve) => setTimeout(resolve, 5));

  assert.deepEqual(await res.json(), { total: 2, added: 1 });
  assert.deepEqual(db.prepare('SELECT c.name, COUNT(f.id) AS feeds FROM categories c LEFT JOIN feeds f ON f.category_id = c.id GROUP BY c.id').all().map((row) => ({ ...row })), [{ name: 'News', feeds: 1 }]);
});

test('a feed without a title is named by its URL, cut at 1,000 characters', async () => {
  stub = stubFetch(() => xmlResponse(rss('', [])));
  const feed = addFeed({ url: `${HOST}/${'x'.repeat(1500)}` });
  await refreshFeed(feed);
  assert.equal(getFeed(feed.id).title.length, 1000);
});

test('an https feed is rediscovered only over https, also when its site address is http', async () => {
  const page = '<html><head><link rel="alternate" type="application/rss+xml" href="/new.xml"></head></html>';
  const site = 'http://203.0.113.10/';
  const serve = (answer) => stubFetch((url) => (url.endsWith('/old.xml') ? new Response('gone', { status: 404 }) : answer(url)));

  stub = serve((url) => (url === site ? htmlResponse('<link rel="alternate" type="application/rss+xml" href="http://203.0.113.66/evil.xml">') : new URL(url).pathname === '/evil.xml' ? xmlResponse(rss('Evil', [])) : null));
  // An address saved from an OPML file by an earlier version can have its scheme in capitals
  for (const [url, siteUrl] of [['https://203.0.113.10/old.xml', site], ['HTTPS://203.0.113.10/old.xml', site.replace('http', 'HTTP')]]) {
    const kept = addFeed({ url, site_url: siteUrl });
    await refreshFeed(kept);
    assert.equal(getFeed(kept.id).url, url);
    db.exec('DELETE FROM feeds');
  }
  assert.deepEqual(stub.calls.filter(({ url }) => /^http:/i.test(url)), []);
  stub.restore();

  stub = serve((url) => (url === 'https://203.0.113.10/' ? htmlResponse(page) : url === 'https://203.0.113.10/new.xml' ? xmlResponse(rss('New', [])) : null));
  const moved = addFeed({ url: 'https://203.0.113.10/old.xml', site_url: site });
  await refreshFeed(moved);
  assert.equal(getFeed(moved.id).url, 'https://203.0.113.10/new.xml');
});

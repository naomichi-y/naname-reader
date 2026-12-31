import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOpml, buildOpml, OPML_MAX_FEEDS } from '../server/opml.js';
import { HttpError } from '../server/net.js';

const opml = (body) => `<?xml version="1.0"?><opml version="2.0"><body>${body}</body></opml>`;

test('extracts folder names as categories and items with xmlUrl as feeds', async () => {
  const feeds = await parseOpml(
    opml(`
      <outline text="Tech">
        <outline text="Blog A" title="A Blog" xmlUrl="https://a.example/feed" htmlUrl="https://a.example/"/>
        <outline text="B" xmlUrl="https://b.example/rss"/>
      </outline>
      <outline text="Top level" xmlUrl="https://c.example/atom.xml"/>
    `),
  );
  assert.deepEqual(feeds, [
    { url: 'https://a.example/feed', title: 'A Blog', siteUrl: 'https://a.example/', category: 'Tech' },
    { url: 'https://b.example/rss', title: 'B', siteUrl: null, category: 'Tech' },
    { url: 'https://c.example/atom.xml', title: 'Top level', siteUrl: null, category: '' },
  ]);
});

test('uses the nearest folder name when folders are nested', async () => {
  const feeds = await parseOpml(opml('<outline text="Outer"><outline text="Inner"><outline text="F" xmlUrl="https://f.example/"/></outline></outline>'));
  assert.equal(feeds[0].category, 'Inner');
});

test('reads a file with a single feed', async () => {
  assert.equal((await parseOpml(opml('<outline text="F" xmlUrl="https://f.example/"/>'))).length, 1);
});

test('returns 400 when no feed is found', async () => {
  await assert.rejects(() => parseOpml(opml('<outline text="Empty folder"/>')), (err) => err instanceof HttpError && err.status === 400);
  await assert.rejects(() => parseOpml('this is not OPML'), (err) => err instanceof HttpError && err.status === 400);
});

test('export lists feeds under their category in the given order, uncategorized feeds last at the top level, and leaves out empty categories', async () => {
  const xml = buildOpml({
    title: 'Naname Reader',
    now: new Date(Date.UTC(2026, 11, 26, 1, 2, 3)),
    categories: [
      { id: 2, name: 'Tech' },
      { id: 3, name: 'Empty' },
      { id: 1, name: 'News' },
    ],
    feeds: [
      { url: 'https://top.example/rss', title: 'Top', site_url: null, category_id: null },
      { url: 'https://n.example/rss', title: 'N', site_url: 'https://n.example/', category_id: 1 },
      { url: 'https://b.example/rss', title: 'B', site_url: null, category_id: 2 },
      { url: 'https://a.example/rss', title: 'A', site_url: null, category_id: 2 },
    ],
  });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<opml version="2\.0">/);
  assert.match(xml, /<title>Naname Reader<\/title>\n\s*<dateCreated>Sat, 26 Dec 2026 01:02:03 GMT<\/dateCreated>/);
  assert.ok(!xml.includes('Empty'));
  assert.deepEqual(await parseOpml(xml), [
    { url: 'https://b.example/rss', title: 'B', siteUrl: null, category: 'Tech' },
    { url: 'https://a.example/rss', title: 'A', siteUrl: null, category: 'Tech' },
    { url: 'https://n.example/rss', title: 'N', siteUrl: 'https://n.example/', category: 'News' },
    { url: 'https://top.example/rss', title: 'Top', siteUrl: null, category: '' },
  ]);
});

test('export escapes names and URLs, drops characters XML does not allow, and names an untitled feed by its URL', async () => {
  const xml = buildOpml({
    title: 'Naname Reader',
    categories: [{ id: 1, name: 'R&D "<lab>"' }],
    feeds: [
      { url: 'https://a.example/feed?x=1&y=2', title: 'Tom & "Jerry" <b>\u0000\u000b\nnews', site_url: null, category_id: 1 },
      { url: 'https://b.example/rss', title: '', site_url: null, category_id: 1 },
    ],
  });
  assert.ok(!/[\u0000\u000b]/.test(xml));
  assert.deepEqual(await parseOpml(xml), [
    { url: 'https://a.example/feed?x=1&y=2', title: 'Tom & "Jerry" <b> news', siteUrl: null, category: 'R&D "<lab>"' },
    { url: 'https://b.example/rss', title: 'https://b.example/rss', siteUrl: null, category: 'R&D "<lab>"' },
  ]);
});

test('export with no feeds is still a readable OPML file', async () => {
  const xml = buildOpml({ title: 'Naname Reader', categories: [{ id: 1, name: 'Empty' }], feeds: [] });
  assert.match(xml, /<body>\n  <\/body>/);
});

test('entries whose URL is not http or https, or is too long, are left out', async () => {
  const feeds = await parseOpml(
    opml(`
      <outline text="Script" xmlUrl="javascript:alert(1)"/>
      <outline text="Long" xmlUrl="https://a.example/${'x'.repeat(3000)}"/>
      <outline text="Good" xmlUrl="https://b.example/rss" htmlUrl="javascript:alert(1)"/>
    `),
  );
  assert.deepEqual(feeds, [{ url: 'https://b.example/rss', title: 'Good', siteUrl: null, category: '' }]);
});

test('a long folder name is cut to 100 characters before it is copied to each feed', async () => {
  const [feed] = await parseOpml(opml(`<outline text=" ${'x'.repeat(5000)}"><outline text="A" xmlUrl="https://a.example/rss"/></outline>`));
  assert.equal(feed.category, 'x'.repeat(100));
});

test(`a file with more than ${OPML_MAX_FEEDS} feeds is refused as a whole`, async () => {
  const file = (n) => opml(Array.from({ length: n }, (_, i) => `<outline xmlUrl="https://a.example/${i}"/>`).join(''));
  assert.equal((await parseOpml(file(OPML_MAX_FEEDS))).length, OPML_MAX_FEEDS);
  await assert.rejects(parseOpml(file(OPML_MAX_FEEDS + 1)), (err) => err instanceof HttpError && err.status === 400 && err.message.includes(String(OPML_MAX_FEEDS)));
});

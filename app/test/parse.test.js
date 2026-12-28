import './helpers/env.js';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { parse, ParseLimitError, PARSE_TIMEOUT_MS, PARSE_MEMORY_MB } from '../server/parse.js';
import { HTML_MAX_CHARS } from '../server/limits.js';
import { rss, HOST } from './helpers/fetch.js';

// The longest time the main thread did not answer while work() ran
async function longestBlock(work) {
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 10);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  return longest;
}
const feedOf = (html) => rss('F', [{ title: 'A', guid: 'a', html }]);

test('parsing is stopped at 10 seconds or 512 MB', () => {
  assert.deepEqual([PARSE_TIMEOUT_MS, PARSE_MEMORY_MB], [10_000, 512]);
});

test('a feed that keeps the parser busy is given up on at the time limit, without blocking the server, and the next feed is read', async () => {
  const text = feedOf('<'.repeat(300_000));
  const blocked = await longestBlock(() => assert.rejects(parse('feed', [text, { feedUrl: HOST }], { timeoutMs: 1000 }), ParseLimitError));
  assert.ok(blocked < 500, `blocked for ${blocked} ms`);
  const next = await parse('feed', [feedOf('<p>ok</p>'), { feedUrl: HOST }]);
  assert.equal(next.items[0].content, '<p>ok</p>');
});

const longLink = `${HOST}/${'p'.repeat(1900)}/`;
const links = (n) => '<a href=a>x</a>'.repeat(n);

test('a small feed whose links grow past 10 million characters is refused, in one item or over several', async () => {
  assert.equal(HTML_MAX_CHARS, 10_000_000);
  const one = rss('F', [{ title: 'A', guid: 'a', link: longLink, html: links(6000) }]);
  const several = rss('F', Array.from({ length: 6 }, (_, i) => ({ title: 'A', guid: `${i}`, link: longLink, html: links(1000) })));
  for (const text of [one, several]) {
    assert.ok(text.length < 200_000);
    await assert.rejects(parse('feed', [text, { feedUrl: HOST }]), ParseLimitError);
  }
  const { items } = await parse('feed', [rss('F', [{ title: 'A', guid: 'a', link: longLink, html: links(1000) }]), { feedUrl: HOST }]);
  assert.ok(items[0].content.length > 1_900_000);
});

test('more documents than workers are all answered', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => parse('feed', [rss(`F${i}`, []), { feedUrl: HOST }])));
  assert.deepEqual(results.map((r) => r.title), Array.from({ length: 8 }, (_, i) => `F${i}`));
});

test('items that need no work are skipped', async () => {
  const text = rss('F', [{ title: 'A', guid: 'a' }, { title: 'B', guid: 'b' }]);
  assert.deepEqual((await parse('feed', [text, { feedUrl: HOST, skip: ['a'] }])).items.map((i) => i.guid), ['b']);
});

test('an empty entry does not stop an Atom feed', async () => {
  for (const empty of ['<entry></entry>', '<entry/>', '<entry>\n</entry >', '<entry><!-- hidden --></entry>', '<entry> <!-- a --> <!-- b --> </entry>', '<entry>text</entry>', '<entry><![CDATA[]]></entry>', '<entry><?x y?></entry>']) {
    const text = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>F</title>${empty}<entry><title>A</title><id>a</id><link href="${HOST}/a"/></entry></feed>`;
    assert.deepEqual((await parse('feed', [text, { feedUrl: HOST }]))?.items.map((i) => i.guid), ['a']);
  }
});

test('an empty entry is taken out without changing the same text inside CDATA or a comment', async () => {
  const text = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>F</title><!-- <entry/> --><entry/><entry><title><![CDATA[Understanding <entry/> tags]]></title><id>a</id><link href="${HOST}/a"/></entry><entry></entry></feed>`;
  assert.deepEqual((await parse('feed', [text, { feedUrl: HOST }]))?.items.map((i) => [i.guid, i.title]), [['a', 'Understanding <entry/> tags']]);
});

test('an empty item does not stop the feed', async () => {
  for (const empty of ['<item></item>', '<item/>']) {
    const text = rss('F', [{ title: 'A', guid: 'a' }]).replace('<item>', `${empty}<item>`);
    assert.deepEqual((await parse('feed', [text, { feedUrl: HOST }])).items.map((i) => i.guid), ['a']);
  }
});

const text = `<p>${'Some text of the article, long enough to be taken as its body. '.repeat(20)}</p>`;
test('a long base address or a long title does not make the full text of a page expensive', async () => {
  const base = `<base href="https://a.example/${'A'.repeat(1_000_000)}/">`;
  const links = '<a href=x></a>'.repeat(3000);
  const page = `<!doctype html><html><head>${base}<title>${'a '.repeat(300_000)}</title></head><body><article><h1>${'b '.repeat(300_000)}</h1>${text}<p>${links}</p></article></body></html>`;
  const html = await parse('fullText', [page, 'https://site.example/']);
  assert.match(html, /Some text of the article/);
  assert.ok(html.length < 2_000_000);
});

test('a server started with node --watch reads feeds too', async () => {
  const code = `
    const { parse } = await import(${JSON.stringify(new URL('../server/parse.js', import.meta.url).href)});
    const feed = await parse('feed', [${JSON.stringify(rss('Watched', []))}, { feedUrl: '${HOST}' }]);
    console.log('title:', feed?.title);
    process.exit(0);
  `;
  // What node --watch sets in the process it starts
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, WATCH_REPORT_DEPENDENCIES: '1' } });
  assert.match(stdout, /title: Watched/);
});

test('HTML is made plain text, cut at the given length', async () => {
  assert.equal(await parse('text', ['<p>One</p><p>two &amp; three</p>', 7]), 'One two');
  assert.equal(await parse('text', [null, 7]), '');
});

test('HTML that would become longer than the limit after sanitizing is refused as too large', async () => {
  assert.equal(await parse('clean', ['<p onclick="x">a</p>', null, 1000]), '<p>a</p>');
  await assert.rejects(parse('clean', ['<a href="/x">x</a>'.repeat(100), 'https://a.example/', 1000]), ParseLimitError);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanHtml, toText, toTitle } from '../server/sanitize.js';

const BASE = 'https://example.com/blog/post';

test('scripts and event attributes are removed', () => {
  const html = cleanHtml('<p onclick="steal()">Body</p><script>alert(1)</script><style>p{}</style>', BASE);
  assert.equal(html, '<p>Body</p>');
});

test('links are made absolute and open in a new tab', () => {
  const html = cleanHtml('<a href="/about" class="x">About us</a>', BASE);
  assert.match(html, /href="https:\/\/example\.com\/about"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /class=/);
});

test('the URL is dropped from a javascript: link', () => {
  const html = cleanHtml('<a href="javascript:alert(1)">Press</a>', BASE);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /Press/);
});

test('images are made absolute and lazy-loaded', () => {
  const html = cleanHtml('<img src="img/a.png" alt="Figure" onerror="x()">', BASE);
  assert.match(html, /src="https:\/\/example\.com\/blog\/img\/a\.png"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /alt="Figure"/);
  assert.doesNotMatch(html, /onerror/);
});

test('an image with its real URL in a lazy-loading attribute uses that URL', () => {
  const html = cleanHtml('<img src="placeholder.gif" data-src="https://cdn.example.com/real.jpg">', BASE);
  assert.match(html, /src="https:\/\/cdn\.example\.com\/real\.jpg"/);
});

test('images without a URL are removed', () => {
  assert.equal(cleanHtml('<p>Before</p><img alt="None"><p>After</p>', BASE), '<p>Before</p><p>After</p>');
});

test('disallowed tags such as iframe are removed', () => {
  const html = cleanHtml('<iframe src="https://evil.example/"></iframe><figure><figcaption>Caption</figcaption></figure>', BASE);
  assert.doesNotMatch(html, /iframe/);
  assert.match(html, /<figcaption>Caption<\/figcaption>/);
});

test('toText strips tags, decodes entities and collapses whitespace to one space', () => {
  assert.equal(toText('<p>A &amp; B</p>\n\n<p>C&nbsp;&lt;D&gt;</p>'), 'A & B C <D>');
  assert.equal(toText(''), '');
  assert.equal(toText(null), '');
});

test('the images of a picture are made absolute, and a source left with no image is removed', () => {
  const html = cleanHtml(
    '<picture><source srcset="img/a.webp 1x, /img/a,w_800.webp 2x" type="image/webp"><source srcset="javascript:x()"><source data-srcset="//cdn.example.com/b.avif"><img src="img/a.png"></picture>',
    BASE,
  );
  assert.match(html, /<source srcset="https:\/\/example\.com\/blog\/img\/a\.webp 1x, https:\/\/example\.com\/img\/a,w_800\.webp 2x" type="image\/webp">/);
  assert.match(html, /<source srcset="https:\/\/cdn\.example\.com\/b\.avif">/);
  assert.equal(html.match(/<source/g).length, 2);
  assert.doesNotMatch(html, /javascript/);
});

test('a title keeps angle brackets that are not a pair of formatting tags', () => {
  assert.equal(toTitle('Why Vec<T> beats <div> soup'), 'Why Vec<T> beats <div> soup');
  assert.equal(toTitle('a < b &amp;&amp; c > d'), 'a < b && c > d');
  assert.equal(toTitle('<em>New</em>: <code>Option<T></code>\n  explained'), 'New: Option<T> explained');
  assert.equal(toTitle('<script>alert(1)</script>'), '<script>alert(1)</script>');
  assert.equal(toTitle(undefined), '');
});

test('text taken from HTML keeps a space where a paragraph, line or list item ends', () => {
  assert.equal(toText('<p>First.</p><p>Second.</p>'), 'First. Second.');
  assert.equal(toText('<ul><li>One</li><li>Two</li></ul>Three<br>Four'), 'One Two Three Four');
  assert.equal(toText('<h2>Title</h2><div>Body with <b>bold</b>text</div>'), 'Title Body with boldtext');
  assert.equal(toText('<p>a</p>'.repeat(3)), 'a a a');
});

test('a srcset with a very long run of commas is read in a short time', () => {
  const srcset = `a${','.repeat(160000)}b, /x.png 2x`;
  const started = Date.now();
  const html = cleanHtml(`<picture><source srcset="${srcset}"><img src="/i.png"></picture>`, 'http://203.0.113.1/');
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  assert.match(html, /http:\/\/203\.0\.113\.1\/x\.png 2x/);
});

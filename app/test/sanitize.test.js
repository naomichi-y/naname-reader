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

const within = (ms, run) => {
  const start = performance.now();
  const result = run();
  const took = performance.now() - start;
  assert.ok(took < ms, `took ${took} ms`);
  return result;
};

test('a URL over 2,048 characters is dropped, and so is a base that long', () => {
  const long = 'x'.repeat(3000);
  assert.equal(cleanHtml(`<a href="https://a.example/${long}">t</a>`), '<a>t</a>');
  assert.equal(cleanHtml(`<img src="https://a.example/${long}">`), '');
  assert.equal(cleanHtml('<a href="x">t</a>', `https://a.example/${long}/`), '<a>t</a>');
});

test('many images without a source or many iframes are dropped in linear time', () => {
  const body = 'a'.repeat(1_000_000);
  assert.equal(within(5000, () => cleanHtml(`${body}${'<img>'.repeat(100_000)}`)), body);
  assert.equal(within(5000, () => cleanHtml(`${'<b>'.repeat(900)}${'<iframe>x</iframe>'.repeat(50_000)}`)).includes('x'), false);
});

test('a srcset candidate with a descriptor that cannot be read is dropped, and nothing is written to the log', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const html = cleanHtml('<picture><source srcset="https://a.example/1.png foo, https://a.example/2.png 2x, https://a.example/3.png 300w"></picture>');
  assert.match(html, /srcset="https:\/\/a\.example\/2\.png 2x, https:\/\/a\.example\/3\.png 300w"/);
  assert.equal(log.mock.callCount(), 0);
});

test('an iframe that is self-closed or never closed is removed without the text after it', () => {
  assert.equal(cleanHtml('<p>a</p><iframe src="https://x.example/z"/><p>rest</p>'), '<p>a</p><p>rest</p>');
  assert.equal(cleanHtml('<p>a</p><iframe src="https://x.example/z"><p>rest</p>'), '<p>a</p><p>rest</p>');
  assert.equal(cleanHtml('<iframe/><p>a</p><iframe srcdoc="<p>in</p>">no</iframe><p>b</p>'), '<p>a</p><p>b</p>');
  assert.equal(cleanHtml('<!-- <iframe> --><p>a</p><iframe></iframe><p>b</p>'), '<p>a</p><p>b</p>');
  assert.doesNotMatch(cleanHtml('<ifr<iframe></iframe>ame src="https://x.example/">x</iframe><scr<!-- -->ipt>alert(1)</script><p>b</p>'), /<(?!\/?p>)/);
});

test('iframes and comments that are never closed are read in linear time', () => {
  for (const part of ['<iframe>', '<iframe a="', '<!--', '<script>', '<iframe/>']) within(5000, () => cleanHtml(part.repeat(100_000)));
});

test('an image whose URL is not http or https is removed', () => {
  assert.equal(cleanHtml('<p>a</p><img src="data:image/gif;base64,R0lGOD" alt="x"><img src="cid:1" alt="y"><p>b</p>', BASE), '<p>a</p><p>b</p>');
});

test('what looks like a comment or a tag inside an attribute value does not remove text', () => {
  const html = cleanHtml('<p>one</p><img alt="How <!-- works <iframe>" src="/a.png"><p>two</p><!-- ad --><p>three</p><iframe></iframe><p>four</p>', BASE);
  assert.match(html, /^<p>one<\/p><img [^>]*src="https:\/\/example\.com\/a\.png"[^]*<p>two<\/p><p>three<\/p><p>four<\/p>$/);
});

test('an iframe that is never closed does not take the text up to the end of a later one', () => {
  assert.equal(cleanHtml('<iframe src="https://x.example/1"><p>body</p><iframe src="https://x.example/2"></iframe><p>end</p>'), '<p>body</p><p>end</p>');
});

test('HTML that would become longer than the limit is refused, whichever attribute makes it grow', () => {
  const base = `https://a.example/${'p'.repeat(1000)}/`;
  for (const html of ['<a href=a>x</a>'.repeat(20), '<img src=a>'.repeat(20), `<picture><source srcset="${'a 1x, '.repeat(20)}"></picture>`, 'x'.repeat(10_001)]) {
    assert.throws(() => cleanHtml(html, base, 10_000), RangeError);
    assert.ok(cleanHtml(html, base, 30_000).length > 10_000);
  }
  assert.equal(cleanHtml(`<picture><source srcset="${'a bad, '.repeat(20)}"></picture><p>ok</p>`, base, 10_000), '<picture></picture><p>ok</p>', 'a URL that is dropped does not count');
  const script = `<a href="javascript:${'x'.repeat(1000)}">x</a>`;
  assert.equal(cleanHtml(script.repeat(20), base, 10_000), '<a>x</a>'.repeat(20), 'a link whose scheme is not allowed does not count');
  assert.throws(() => cleanHtml(`<a href="mailto:${'x'.repeat(1000)}">x</a>`.repeat(20), base, 10_000), RangeError);
});

test('a srcset size with a space that HTML does not know is dropped, and nothing is written to the log', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  for (const space of ['&nbsp;', '&#11;', '&#8195;']) {
    assert.equal(cleanHtml(`<picture><source srcset="https://a.example/1.png 1w${space}1h, https://a.example/2.png 2w"></picture>`), '<picture><source srcset="https://a.example/2.png 2w"></source></picture>');
  }
  assert.match(cleanHtml('<picture><source srcset="https://a.example/1.png 10w  20h"></picture>'), /1\.png 10w {1,2}20h/);
  assert.equal(log.mock.callCount(), 0);
});

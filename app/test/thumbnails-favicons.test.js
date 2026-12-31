import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { findOgImage } from '../server/thumbnails.js';
import { findIcon } from '../server/favicons.js';

const BASE = 'https://example.com/posts/1';

test('finds the OGP image and makes a relative URL absolute', () => {
  assert.equal(findOgImage('<meta property="og:image" content="/img/og.png">', BASE), 'https://example.com/img/og.png');
});

test('uses twitter:image when og:image is missing', () => {
  assert.equal(
    findOgImage(`<meta name='twitter:image' content='https://cdn.example.com/t.jpg'>`, BASE),
    'https://cdn.example.com/t.jpg',
  );
});

test('prefers og:image when both og:image and twitter:image exist', () => {
  const html = '<meta name="twitter:image" content="https://a.example/t.jpg"><meta property="og:image" content="https://a.example/og.jpg">';
  assert.equal(findOgImage(html, BASE), 'https://a.example/og.jpg');
});

test('&amp; in a URL is decoded to &', () => {
  assert.equal(
    findOgImage('<meta property="og:image" content="https://a.example/i?w=1&amp;h=2">', BASE),
    'https://a.example/i?w=1&h=2',
  );
});

test('returns null when no image is given or it is not http/https', () => {
  assert.equal(findOgImage('<meta property="og:title" content="Title">', BASE), null);
  assert.equal(findOgImage('<meta property="og:image" content="data:image/png;base64,AAAA">', BASE), null);
});

test('icon uses rel="icon" and falls back to apple-touch-icon', () => {
  assert.equal(findIcon('<link rel="shortcut icon" href="/static/fav.png">', BASE), 'https://example.com/static/fav.png');
  assert.equal(findIcon('<link rel="apple-touch-icon" href="touch.png">', BASE), 'https://example.com/posts/touch.png');
  assert.equal(
    findIcon('<link rel="apple-touch-icon" href="/touch.png"><link rel="icon" href="/fav.ico">', BASE),
    'https://example.com/fav.ico',
  );
});

test('unquoted attributes are read too', () => {
  assert.equal(findIcon('<link rel=icon href=/f.ico>', BASE), 'https://example.com/f.ico');
});

test('falls back to /favicon.ico when no icon is given', () => {
  assert.equal(findIcon('<link rel="stylesheet" href="/a.css">', BASE), 'https://example.com/favicon.ico');
});

test('a page of tags that are never closed is scanned in a short time, and a tag that follows is still read', () => {
  const PAGE_BYTES = 512 * 1024;
  const LIMIT_MS = 2000;
  for (const [name, find, tail, expected] of [
    ['meta', findOgImage, '<meta property="og:image" content="/img/og.png">', 'https://example.com/img/og.png'],
    ['link', findIcon, '<link rel="icon" href="/icon.png">', 'https://example.com/icon.png'],
  ]) {
    const unclosed = `<${name} `.repeat(Math.floor(PAGE_BYTES / (name.length + 2)));
    const started = Date.now();
    find(unclosed, BASE);
    assert.equal(find(unclosed + tail, BASE), expected);
    assert.ok(Date.now() - started < LIMIT_MS, `${name}: took ${Date.now() - started} ms`);
  }
});

test('a tag longer than the limit is skipped and the tags after it are read', () => {
  const long = `<meta property="og:image" content="/${'a'.repeat(5000)}.png">`;
  assert.equal(findOgImage(`${long}<meta name="twitter:image" content="/img/tw.png">`, BASE), 'https://example.com/img/tw.png');
});

test('an icon given as data: or with another scheme is passed over for the next one, and /favicon.ico is used when none is left', () => {
  const placeholder = '<link rel="shortcut icon" type=image/png href="data:image/png;base64,iVBORw0KGgo=">';
  assert.equal(findIcon(`${placeholder}<link rel=icon href=https://example.com/real.ico>`, BASE), 'https://example.com/real.ico');
  assert.equal(findIcon(`${placeholder}<link rel="icon" href="javascript:alert(1)">`, BASE), 'https://example.com/favicon.ico');
});

test('an image or icon URL over 2,048 characters is dropped, and so is a page address that long', () => {
  const long = 'x'.repeat(3000);
  assert.equal(findOgImage(`<meta property="og:image" content="https://a.example/${long}.png">`, BASE), null);
  assert.equal(findOgImage('<meta property="og:image" content="a.png">', `https://a.example/${long}/`), null);
  assert.equal(findIcon(`<link rel="icon" href="https://a.example/${long}.png"><link rel="icon" href="/b.png">`, BASE), 'https://example.com/b.png');
  assert.equal(findIcon('<link rel="icon" href="a.png">', `https://a.example/${long}/`), 'https://a.example/favicon.ico');
});

test('a long page address is not copied for each link of a page', () => {
  const base = `https://a.example/${'x'.repeat(16_000)}/`;
  let built = 0;
  const { URL: Original } = globalThis;
  globalThis.URL = class extends Original {
    constructor(...args) {
      super(...args);
      built += this.href.length;
    }
  };
  try {
    findIcon('<link href=a>'.repeat(5000), base);
  } finally {
    globalThis.URL = Original;
  }
  assert.ok(built < 1_000_000, `${built} characters of addresses were built`);
});

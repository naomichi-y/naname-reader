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

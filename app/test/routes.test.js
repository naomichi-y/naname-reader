import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPath, parsePath, sameScope } from '../web/src/routes.js';

const cases = [
  ['/', { type: 'home' }, null],
  ['/articles/12', { type: 'home' }, 12],
  ['/recommended', { type: 'home', id: 'recommended' }, null],
  ['/recommended/articles/12', { type: 'home', id: 'recommended' }, 12],
  ['/search/BQML/articles/12', { type: 'search', id: 'BQML' }, 12],
  ['/feeds', { type: 'all' }, null],
  ['/feeds/articles/12', { type: 'all' }, 12],
  ['/feeds/3', { type: 'feed', id: 3 }, null],
  ['/feeds/3/articles/9', { type: 'feed', id: 3 }, 9],
  ['/categories/2', { type: 'category', id: 2 }, null],
  ['/categories/none', { type: 'category', id: null }, null],
  ['/categories/none/articles/4', { type: 'category', id: null }, 4],
  ['/bookmarks', { type: 'bookmarks' }, null],
  ['/bookmarks/articles/7', { type: 'bookmarks' }, 7],
  ['/history', { type: 'history' }, null],
  ['/history/articles/7', { type: 'history' }, 7],
  ['/ask', { type: 'ask' }, null],
  ['/ask/articles/12', { type: 'ask' }, 12],
  ['/recommendations', { type: 'recommendations' }, null],
  ['/analytics', { type: 'analytics', id: null }, null],
  ['/analytics/translate', { type: 'analytics', id: 'translate' }, null],
  ['/analytics/summary', { type: 'analytics', id: 'summary' }, null],
  ['/settings', { type: 'settings', id: null }, null],
  ['/settings/feeds', { type: 'settings', id: 'feeds' }, null],
  ['/settings/account', { type: 'settings', id: 'account' }, null],
];

for (const [path, scope, articleId] of cases) {
  test(`${path} round-trips through build and parse`, () => {
    assert.equal(buildPath(scope, articleId), path);
    assert.deepEqual(parsePath(path), { scope, articleId });
  });
}

test('search term is encoded into the URL and decoded when parsed', () => {
  const scope = { type: 'search', id: 'aws café/100%' };
  const path = buildPath(scope, null);
  assert.equal(path, `/search/${encodeURIComponent('aws café/100%')}`);
  assert.deepEqual(parsePath(path).scope, scope);
});

test('a search term of only "." or ".." goes in ?q= because the browser would drop it from the path', () => {
  for (const query of ['.', '..', '...']) {
    const path = buildPath({ type: 'search', id: query }, null);
    assert.equal(path, `/search?q=${encodeURIComponent(query)}`);
    const url = new URL(path, 'https://example.com');
    assert.deepEqual(parsePath(url.pathname, url.search).scope, { type: 'search', id: query });
  }
  assert.equal(buildPath({ type: 'search', id: 'node.js' }, null), '/search/node.js');
});

test('a search term with broken encoding is searched as the raw string', () => {
  assert.deepEqual(parsePath('/search/%E0%A4%A').scope, { type: 'search', id: '%E0%A4%A' });
});

test('an article of a search for only dots goes in ?article=, next to the term', () => {
  const scope = { type: 'search', id: '..' };
  const path = buildPath(scope, 12);
  assert.equal(path, '/search?q=..&article=12');
  const url = new URL(path, 'https://example.com');
  assert.deepEqual(parsePath(url.pathname, url.search), { scope, articleId: 12 });
});

test('an article ID that is not a number is ignored on the tile screens', () => {
  assert.deepEqual(parsePath('/articles/x'), { scope: { type: 'home' }, articleId: null });
  assert.deepEqual(parsePath('/search/articles'), { scope: { type: 'search', id: 'articles' }, articleId: null });
  assert.deepEqual(parsePath('/search/BQML/articles/x'), { scope: { type: 'search', id: 'BQML' }, articleId: null });
  assert.deepEqual(parsePath('/search', '?q=..&article=x'), { scope: { type: 'search', id: '..' }, articleId: null });
});

test('unknown tabs of analytics and settings are treated as the first tab', () => {
  assert.deepEqual(parsePath('/analytics/unknown').scope, { type: 'analytics', id: null });
  assert.deepEqual(parsePath('/settings/unknown').scope, { type: 'settings', id: null });
});

test('URLs of the removed X page and of former tabs open as the remaining pages', () => {
  assert.deepEqual(parsePath('/x'), { scope: { type: 'all' }, articleId: null });
  assert.deepEqual(parsePath('/x/keywords/4/posts/1867000000000000001'), { scope: { type: 'all' }, articleId: null });
  assert.deepEqual(parsePath('/settings/x').scope, { type: 'settings', id: null });
  assert.deepEqual(parsePath('/analytics/feeds').scope, { type: 'analytics', id: null });
});

test('sameScope is true only when both type and ID match', () => {
  assert.equal(sameScope({ type: 'feed', id: 1 }, { type: 'feed', id: 1 }), true);
  assert.equal(sameScope({ type: 'feed', id: 1 }, { type: 'feed', id: 2 }), false);
  assert.equal(sameScope({ type: 'feed', id: 1 }, { type: 'category', id: 1 }), false);
});

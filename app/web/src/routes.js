// A null category id means uncategorized. For settings and analytics, id is the tab (null is the first tab)
export const sameScope = (a, b) => a.type === b.type && a.id === b.id;

export function buildPath(scope, articleId) {
  let base = '';
  if (scope.type === 'analytics') return scope.id ? `/analytics/${scope.id}` : '/analytics';
  if (scope.type === 'settings') return scope.id ? `/settings/${scope.id}` : '/settings';
  if (scope.type === 'home') return scope.id === 'recommended' ? '/recommended' : '/';
  if (scope.type === 'recommendations') return '/recommendations';
  if (scope.type === 'search') {
    // A path of only "." or ".." is interpreted by the browser as a parent directory and removed (even when encoded), so put it in ?q=
    return /^\.+$/.test(scope.id) ? `/search?q=${encodeURIComponent(scope.id)}` : `/search/${encodeURIComponent(scope.id)}`;
  }
  if (scope.type === 'all') base = '/feeds';
  else if (scope.type === 'bookmarks') base = '/bookmarks';
  else if (scope.type === 'feed') base = `/feeds/${scope.id}`;
  else if (scope.type === 'category') base = `/categories/${scope.id ?? 'none'}`;
  return articleId ? `${base}/articles/${articleId}` : base;
}

export function parsePath(pathname, search = '') {
  const parts = pathname.split('/').filter(Boolean);
  const number = (value) => (/^\d+$/.test(value || '') ? Number(value) : null);
  // The old /articles/12 form and removed screens (such as /x) open as all articles
  let scope = parts.length ? { type: 'all' } : { type: 'home' };
  if (parts[0] === 'search' && parts[1]) {
    let query = parts[1];
    try {
      query = decodeURIComponent(parts[1]);
    } catch {}
    return { scope: { type: 'search', id: query }, articleId: null };
  }
  if (parts[0] === 'search' && new URLSearchParams(search).get('q')) {
    return { scope: { type: 'search', id: new URLSearchParams(search).get('q') }, articleId: null };
  }
  if (parts[0] === 'analytics') {
    return { scope: { type: 'analytics', id: ['translate', 'summary'].includes(parts[1]) ? parts[1] : null }, articleId: null };
  }
  if (parts[0] === 'settings') {
    return { scope: { type: 'settings', id: ['feeds', 'account'].includes(parts[1]) ? parts[1] : null }, articleId: null };
  }
  if (parts[0] === 'recommended') return { scope: { type: 'home', id: 'recommended' }, articleId: null };
  if (parts[0] === 'recommendations') return { scope: { type: 'recommendations' }, articleId: null };
  if (parts[0] === 'bookmarks') {
    scope = { type: 'bookmarks' };
    parts.splice(0, 1);
  } else if (parts[0] === 'feeds' && number(parts[1]) != null) {
    scope = { type: 'feed', id: number(parts[1]) };
    parts.splice(0, 2);
  } else if (parts[0] === 'feeds') {
    parts.splice(0, 1);
  } else if (parts[0] === 'categories' && (parts[1] === 'none' || number(parts[1]) != null)) {
    scope = { type: 'category', id: number(parts[1]) };
    parts.splice(0, 2);
  }
  return { scope, articleId: parts[0] === 'articles' ? number(parts[1]) : null };
}

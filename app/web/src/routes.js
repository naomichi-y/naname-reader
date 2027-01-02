// A null category id means uncategorized. For settings and analytics, id is the tab (null is the first tab)
export const sameScope = (a, b) => a.type === b.type && a.id === b.id;

export function buildPath(scope, articleId) {
  let base = '';
  if (scope.type === 'analytics') return scope.id ? `/analytics/${scope.id}` : '/analytics';
  if (scope.type === 'settings') return scope.id ? `/settings/${scope.id}` : '/settings';
  if (scope.type === 'home') {
    const article = articleId ? `/articles/${articleId}` : '';
    return scope.id === 'recommended' ? `/recommended${article}` : article || '/';
  }
  if (scope.type === 'recommendations') return '/recommendations';
  if (scope.type === 'ask') return articleId ? `/ask/articles/${articleId}` : '/ask';
  if (scope.type === 'search') {
    // A path of only "." or ".." is interpreted by the browser as a parent directory and removed (even when encoded), so put it in ?q=
    if (/^\.+$/.test(scope.id)) return `/search?q=${encodeURIComponent(scope.id)}${articleId ? `&article=${articleId}` : ''}`;
    return `/search/${encodeURIComponent(scope.id)}${articleId ? `/articles/${articleId}` : ''}`;
  }
  if (scope.type === 'all') base = '/feeds';
  else if (scope.type === 'bookmarks') base = '/bookmarks';
  else if (scope.type === 'history') base = '/history';
  else if (scope.type === 'feed') base = `/feeds/${scope.id}`;
  else if (scope.type === 'category') base = `/categories/${scope.id ?? 'none'}`;
  return articleId ? `${base}/articles/${articleId}` : base;
}

export function parsePath(pathname, search = '') {
  const parts = pathname.split('/').filter(Boolean);
  const number = (value) => (/^\d+$/.test(value || '') ? Number(value) : null);
  // Removed screens (such as /x) open as all articles
  let scope = parts.length ? { type: 'all' } : { type: 'home' };
  if (parts[0] === 'articles') return { scope: { type: 'home' }, articleId: number(parts[1]) };
  if (parts[0] === 'search' && parts[1]) {
    let query = parts[1];
    try {
      query = decodeURIComponent(parts[1]);
    } catch {}
    return { scope: { type: 'search', id: query }, articleId: parts[2] === 'articles' ? number(parts[3]) : null };
  }
  const params = new URLSearchParams(search);
  if (parts[0] === 'search' && params.get('q')) {
    return { scope: { type: 'search', id: params.get('q') }, articleId: number(params.get('article')) };
  }
  if (parts[0] === 'analytics') {
    return { scope: { type: 'analytics', id: ['translate', 'summary'].includes(parts[1]) ? parts[1] : null }, articleId: null };
  }
  if (parts[0] === 'settings') {
    return { scope: { type: 'settings', id: ['feeds', 'account'].includes(parts[1]) ? parts[1] : null }, articleId: null };
  }
  if (parts[0] === 'recommended') return { scope: { type: 'home', id: 'recommended' }, articleId: parts[1] === 'articles' ? number(parts[2]) : null };
  if (parts[0] === 'ask') return { scope: { type: 'ask' }, articleId: parts[1] === 'articles' ? number(parts[2]) : null };
  if (parts[0] === 'recommendations') return { scope: { type: 'recommendations' }, articleId: null };
  if (parts[0] === 'bookmarks' || parts[0] === 'history') {
    scope = { type: parts[0] };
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

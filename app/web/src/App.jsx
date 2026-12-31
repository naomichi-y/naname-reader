import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, onRequestSuccess } from './api.js';
import { buildPath, parsePath, sameScope } from './routes.js';
import { t } from './i18n.js';
import { applySettings } from './language.js';
import { UNCATEGORIZED } from './format.js';
import { shownStore } from './panes.jsx';
import { Sidebar } from './sidebar.jsx';
import { ArticleList } from './article-list.jsx';
import { ArticlePreview } from './article-preview.jsx';
import { ReaderDialog } from './reader-dialog.jsx';
import { ShortcutsDialog } from './shortcuts-dialog.jsx';
import { HomeView, SearchView } from './home.jsx';
import { RecommendationsView } from './recommendations.jsx';
import { AnalyticsView } from './analytics.jsx';
import { SettingsView } from './settings.jsx';
import { AddFeedDialog, EditDialog } from './feed-dialogs.jsx';

const SCREENS_WITHOUT_LIST = ['home', 'search', 'recommendations', 'analytics', 'settings'];
const TILE_BACK_WAIT_MS = 1000;
const formDialogOpen = () => Boolean(document.querySelector('dialog.dialog[open]'));

const MERGE_MAX_PAGES = 10;
// The order of every list: newest first, then the larger ID
const byNewest = (a, b) => b.published_at - a.published_at || b.id - a.id;
const isAfter = (a, b) => a.published_at < b.published_at || (a.published_at === b.published_at && a.id <= b.id);

export default function App() {
  const [feeds, setFeeds] = useState([]);
  const [feedsLoaded, setFeedsLoaded] = useState(false);
  const [categories, setCategories] = useState([]);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [me, setMe] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLocation] = useState(() => parsePath(window.location.pathname, window.location.search));
  const [scope, setScope] = useState(initialLocation.scope);
  const [unreadOnly, setUnreadOnly] = useState(() => localStorage.getItem('unreadOnly') !== '0');
  const [articles, setArticles] = useState([]);
  const [next, setNext] = useState(null);
  const [listLoading, setListLoading] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [article, setArticle] = useState(null);
  const [fullLoading, setFullLoading] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  const notify = useCallback((text, kind = 'info', source = null) => setNotice({ text, kind, source, key: Date.now() }), []);
  // An error is shown until it is closed, so it remembers what raised it and goes away when that succeeds later: the request that failed, or an action of several requests that names itself
  const fail = useCallback((err) => notify(err.message, 'error', err.request ?? null), [notify]);
  const failAs = useCallback((source, err) => notify(err.message, 'error', source), [notify]);
  const settle = useCallback((source) => setNotice((shown) => (shown?.kind === 'error' && shown.source === source ? null : shown)), []);
  useEffect(() => onRequestSuccess(settle), [settle]);

  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    api.me().then(setMe).catch(() => {});
    api
      .settings()
      .then(applySettings)
      .catch(() => {});
  }, []);

  // Everything outside an open modal dialog is inert and under its backdrop, so a notice is drawn inside the dialog while one is open
  // The notice lives in one element that is moved, so that it is not drawn again (and announced again) when a dialog opens or closes
  const [noticeBox] = useState(() => document.createElement('div'));
  const placeNotice = () => {
    const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
    if (noticeBox.parentNode !== host) host.append(noticeBox);
  };
  // Before the screen is painted, and once more after a dialog mounted in the same render has opened
  useLayoutEffect(placeNotice);
  useEffect(placeNotice);
  useEffect(() => () => noticeBox.remove(), [noticeBox]);

  const loadFeeds = useCallback(async () => {
    const data = await api.feeds();
    setFeeds(data.feeds);
    setFeedsLoaded(true);
    setCategories(data.categories);
    setBookmarkCount(data.bookmarks);
    setRefreshing(data.refreshing);
    settle('feeds');
  }, [settle]);
  const failFeeds = useCallback((err) => failAs('feeds', err), [failAs]);

  const opmlImported = async ({ total, added }) => {
    setAdding(false);
    notify(t('feeds.opml_imported', { total, added }));
    await loadFeeds().catch(failFeeds);
  };

  useEffect(() => {
    loadFeeds().catch(failFeeds);
  }, [loadFeeds, failFeeds]);

  useEffect(() => {
    const timer = setInterval(() => loadFeeds().catch(() => {}), refreshing ? 3000 : 60000);
    return () => clearInterval(timer);
  }, [refreshing, loadFeeds]);

  // The browser can bring the page back from memory after logout: the request then gets 401 and leads to the login page
  useEffect(() => {
    const onShow = (e) => e.persisted && loadFeeds().catch(() => {});
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, [loadFeeds]);

  const requestSeq = useRef(0);
  const loadArticles = useCallback(async () => {
    const seq = ++requestSeq.current;
    if (SCREENS_WITHOUT_LIST.includes(scope.type)) {
      setArticles([]);
      setNext(null);
      setListLoading(false);
      return;
    }
    setListLoading(true);
    try {
      const data = await api.articles(scope, { unread: unreadOnly });
      if (seq !== requestSeq.current) return;
      setArticles(data.articles);
      setNext(data.next);
      settle('list');
    } catch (err) {
      if (seq === requestSeq.current) failAs('list', err);
    } finally {
      if (seq === requestSeq.current) setListLoading(false);
    }
  }, [scope, unreadOnly, failAs, settle]);

  useEffect(() => {
    loadArticles();
  }, [loadArticles]);

  const listRef = useRef({ articles, next });
  listRef.current = { articles, next };
  // Refetching and replacing the list would drop what "load more" added and lose the reading position, so add only the new articles
  const mergeNewArticles = useCallback(async () => {
    if (SCREENS_WITHOUT_LIST.includes(scope.type)) return;
    const seq = requestSeq.current;
    try {
      // While older articles are still to be loaded, the new ones can fill more than one page: read on until the last article listed, so that none is skipped
      const last = listRef.current.next ? listRef.current.articles.at(-1) : null;
      const found = [];
      let data;
      let before;
      for (let page = 0; page < MERGE_MAX_PAGES; page++) {
        data = await api.articles(scope, { unread: unreadOnly, before });
        if (seq !== requestSeq.current) return;
        found.push(...data.articles);
        const tail = data.articles.at(-1);
        if (!last || !tail || isAfter(tail, last) || !data.next) break;
        before = data.next;
      }
      // What comes after the last article listed is left to "load more", which continues from there
      const fresh = last ? found.filter((a) => !isAfter(a, last)) : found;
      setArticles((list) => {
        const known = new Set(list.map((a) => a.id));
        const added = fresh.filter((a) => !known.has(a.id));
        if (!added.length) return list;
        return [...added, ...list].sort(byNewest);
      });
      setNext((current) => current ?? data.next);
      settle('merge');
    } catch (err) {
      if (seq === requestSeq.current) failAs('merge', err);
    }
  }, [scope, unreadOnly, failAs, settle]);
  // A dialog that was dismissed while its request ran finishes with the callback of the list shown then: the list shown now is merged
  const mergeRef = useRef(mergeNewArticles);
  mergeRef.current = mergeNewArticles;
  const wasRefreshing = useRef(false);
  useEffect(() => {
    if (wasRefreshing.current && !refreshing) mergeNewArticles();
    wasRefreshing.current = refreshing;
  }, [refreshing, mergeNewArticles]);

  // If another list was opened while loading, discard the result
  const loadingMore = useRef(null);
  const loadMore = () => {
    if (!next) return Promise.resolve([]);
    // A load still running for the list shown before is not the one asked for now
    const seq = requestSeq.current;
    if (loadingMore.current?.seq !== seq) {
      const pending = { seq };
      pending.promise = fetchMore().finally(() => {
        if (loadingMore.current === pending) loadingMore.current = null;
      });
      loadingMore.current = pending;
    }
    return loadingMore.current.promise;
  };
  const fetchMore = async () => {
    const seq = requestSeq.current;
    try {
      const data = await api.articles(scope, { unread: unreadOnly, before: next });
      if (seq !== requestSeq.current) return [];
      setArticles((list) => {
        const known = new Set(list.map((a) => a.id));
        // After a merge into a list that had no more to load, the next page holds articles newer than the ones listed last: keep the order of the list
        return [...list, ...data.articles.filter((a) => !known.has(a.id))].sort(byNewest);
      });
      setNext(data.next);
      settle('more');
      const shown = new Set(articles.map((a) => a.id));
      return data.articles.filter((a) => !shown.has(a.id));
    } catch (err) {
      if (seq === requestSeq.current) failAs('more', err);
      return [];
    }
  };
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;

  const applyRead = useCallback((id, feedId, readAt) => {
    setArticles((list) => list.map((a) => (a.id === id ? { ...a, read_at: readAt } : a)));
    setArticle((a) => (a && a.id === id ? { ...a, read_at: readAt } : a));
    setFeeds((list) =>
      list.map((f) => (f.id === feedId ? { ...f, unread: Math.max(0, f.unread + (readAt ? -1 : 1)) } : f)),
    );
  }, []);

  // Do not send again if asked before the same article's toggle completes (so the unread count is not adjusted twice)
  const readPending = useRef(new Set());
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const setRead = useCallback(
    async (target, read, { auto = false } = {}) => {
      if (Boolean(target.read_at) === read || readPending.current.has(target.id)) return;
      readPending.current.add(target.id);
      const screen = scopeRef.current;
      try {
        const { read_at } = await api.setRead(target.id, read);
        applyRead(target.id, target.feed_id, read_at);
        settle('read');
      } catch (err) {
        // Marking as read on opening was not asked for: once another screen is open, its failure says nothing to the user there
        if (!auto || screen === scopeRef.current) failAs('read', err);
      } finally {
        readPending.current.delete(target.id);
      }
    },
    [applyRead, failAs, settle],
  );

  const [tileArticle, setTileArticle] = useState(null);
  // When pressed in succession, open only the last article pressed
  const tileSeq = useRef(0);
  const openTileArticle = useCallback(
    async (item) => {
      const seq = ++tileSeq.current;
      try {
        const data = await api.article(item.id);
        // The entry of the dialog closed just before is still being taken out of the history
        await tileBack.current?.done;
        // Not over a dialog that was opened while the article was loading (the list of keyboard shortcuts)
        if (seq !== tileSeq.current || document.querySelector('dialog[open]')) return;
        // An entry of its own in the history, so that the browser's Back closes the dialog and stays on the tiles
        if (!window.history.state?.tile) window.history.pushState({ tile: true }, '', window.location.href);
        setTileArticle(data.article);
        settle('open');
        setRead(data.article, true, { auto: true });
      } catch (err) {
        failAs('open', err);
      }
    },
    [setRead, failAs, settle],
  );
  const tileOpen = useRef(false);
  tileOpen.current = Boolean(tileArticle);
  const dropTileArticle = useCallback(() => {
    // There is no preview, so reverting "show translation too" to original only is done here
    if (tileOpen.current) shownStore.set(null);
    tileSeq.current++; // Even if an article is loading, do not open it after closing
    setTileArticle(null);
  }, []);
  const tileBack = useRef(null);
  const closeTileArticle = useCallback(() => {
    dropTileArticle();
    if (!window.history.state?.tile || tileBack.current) return;
    let finish;
    const pending = { done: new Promise((resolve) => (finish = resolve)), finish };
    tileBack.current = pending;
    window.history.back();
    // Without this, a Back that the browser never reports would keep every later tile from opening
    setTimeout(() => {
      if (tileBack.current !== pending) return;
      tileBack.current = null;
      // The entry is still the current one: left marked, Forward could never get past it later
      if (window.history.state?.tile) window.history.replaceState(null, '', window.location.href);
      finish();
    }, TILE_BACK_WAIT_MS);
  }, [dropTileArticle]);

  // Removing a bookmark in the bookmark list does not remove it from the list right away (a mistaken press can be undone)
  const setBookmark = useCallback(
    async (target, bookmarked) => {
      try {
        const { bookmarked_at } = await api.setBookmark(target.id, bookmarked);
        setArticles((list) => list.map((a) => (a.id === target.id ? { ...a, bookmarked_at } : a)));
        setArticle((a) => (a && a.id === target.id ? { ...a, bookmarked_at } : a));
        setTileArticle((a) => (a && a.id === target.id ? { ...a, bookmarked_at } : a));
        if (Boolean(target.bookmarked_at) !== bookmarked) setBookmarkCount((n) => Math.max(0, n + (bookmarked ? 1 : -1)));
        settle('bookmark');
      } catch (err) {
        failAs('bookmark', err);
      }
    },
    [failAs, settle],
  );

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const openArticle = useCallback(
    async (item) => {
      // Set at once, so that what is asked for before the next render sees this article as the one open
      selectedIdRef.current = item.id;
      setSelectedId(item.id);
      setArticle(null);
      try {
        const data = await api.article(item.id);
        // If another article or screen was opened while loading, do not apply the result to the screen
        if (selectedIdRef.current !== item.id) return;
        const needsFull = Boolean(data.article.url && !data.article.full_html);
        setArticle(data.article);
        setFullLoading(needsFull);
        settle('open');
        setRead(data.article, true, { auto: true });
        if (needsFull) {
          const current = () => selectedIdRef.current === item.id;
          try {
            const full = await api.fullText(item.id);
            if (current()) setArticle((a) => (a && a.id === item.id ? { ...a, ...full.article } : a));
          } catch {
          } finally {
            if (current()) setFullLoading(false);
          }
        }
      } catch (err) {
        setSelectedId((id) => (id === item.id ? null : id));
        failAs('open', err);
      }
    },
    [setRead, failAs, settle],
  );

  useEffect(() => {
    // A reload drops the tile dialog but keeps its entry: left as it is, Forward could never get past it
    if (window.history.state?.tile) window.history.replaceState(null, '', window.location.href);
    if (initialLocation.articleId) openArticle({ id: initialLocation.articleId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An error belongs to the screen and the list it was raised on
  useEffect(() => {
    setNotice((shown) => (shown?.kind === 'error' ? null : shown));
  }, [scope, unreadOnly]);

  const urlSynced = useRef(false);
  useEffect(() => {
    const path = buildPath(scope, selectedId);
    if (path !== window.location.pathname + window.location.search) {
      if (urlSynced.current) window.history.pushState(null, '', path);
      else window.history.replaceState(null, '', path);
    }
    urlSynced.current = true;
  }, [scope, selectedId]);

  useEffect(() => {
    const onPop = () => {
      // The entry of a tile dialog that is no longer open (reached with Forward) shows nothing of its own
      if (window.history.state?.tile) return window.history.back();
      if (tileBack.current) {
        // The dialog was closed on the screen already: a tile pressed since then must not be dropped
        tileBack.current.finish();
        tileBack.current = null;
        return;
      }
      const loc = parsePath(window.location.pathname, window.location.search);
      setScope((prev) => (sameScope(prev, loc.scope) ? prev : loc.scope));
      setReaderOpen(false);
      setShortcutsOpen(false);
      dropTileArticle();
      if (!loc.articleId) {
        setSelectedId(null);
        setArticle(null);
      } else if (loc.articleId !== selectedIdRef.current) {
        openArticle({ id: loc.articleId });
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openArticle, dropTileArticle]);

  useEffect(() => {
    document.title = article?.title ? `${article.title} - Naname Reader` : 'Naname Reader';
  }, [article?.title]);

  const closeArticle = () => {
    setSelectedId(null);
    setArticle(null);
  };
  const selectScope = (s) => {
    setScope(s);
    closeArticle();
    setSidebarOpen(false);
  };

  // The full-text dialog belongs to the open article: with none open (another screen, a failed load) it must not come back with the next one
  useEffect(() => {
    if (selectedId == null) setReaderOpen(false);
  }, [selectedId]);

  // Not while the full-text dialog is open: it is taken down while its next article loads, and would come back over the list
  const openShortcuts = useCallback(() => {
    if (!readerOpen) setShortcutsOpen(true);
  }, [readerOpen]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      // The keys act on the list behind a small dialog (a feed, a category, the list of keys): not while one is open. The full-text dialog shows the open article, so they stay
      if (formDialogOpen()) return;
      if (e.key === '?') return void (document.querySelector('dialog[open], [role="menu"]') || openShortcuts());
      const index = articles.findIndex((a) => a.id === selectedId);
      if (e.key === 'j' && articles[index + 1]) openArticle(articles[index + 1]);
      else if (e.key === 'j' && articles.length && index === articles.length - 1) {
        // If another article was opened while the next page was loading, leave it open
        loadMoreRef.current().then(([first]) => first && selectedIdRef.current === selectedId && !formDialogOpen() && openArticle(first));
      }
      else if (e.key === 'k' && index > 0) openArticle(articles[index - 1]);
      else if (e.key === 'v' && /^https?:\/\//i.test(article?.url ?? '')) window.open(article.url, '_blank', 'noopener');
      else if (e.key === 'm' && article) setRead(article, !article.read_at);
      else if (e.key === 'b' && article) setBookmark(article, !article.bookmarked_at);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [articles, selectedId, article, openArticle, setRead, setBookmark, openShortcuts]);

  useEffect(() => {
    document.querySelector('.item.selected')?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  const groups = useMemo(() => {
    const build = (id, name) => {
      const items = feeds.filter((f) => f.category_id === id);
      return { id, name, items, unread: items.reduce((sum, f) => sum + f.unread, 0) };
    };
    const list = categories.map((c) => build(c.id, c.name));
    const uncategorized = build(null, UNCATEGORIZED);
    return uncategorized.items.length ? [...list, uncategorized] : list;
  }, [feeds, categories]);
  const scopeTitle =
    scope.type === 'bookmarks'
      ? t('nav.bookmarks')
      : scope.type === 'feed'
      ? feeds.find((f) => f.id === scope.id)?.title || t('feeds.title')
      : scope.type === 'category'
        ? groups.find((g) => g.id === scope.id)?.name || UNCATEGORIZED
        : t('nav.all_articles');

  const changeUnreadOnly = (value) => {
    setUnreadOnly(value);
    localStorage.setItem('unreadOnly', value ? '1' : '0');
  };

  const markAllRead = async () => {
    if (!confirm(t('articles.mark_all_read_confirm', { title: scopeTitle }))) return;
    try {
      await api.markAllRead(scope);
      await Promise.all([loadFeeds(), loadArticles()]);
      settle('markAllRead');
    } catch (err) {
      failAs('markAllRead', err);
    }
  };

  const refreshAll = async () => {
    try {
      await api.refreshAll();
      await loadFeeds();
      settle('refreshAll');
    } catch (err) {
      failAs('refreshAll', err);
    }
  };

  const clearingBookmarks = useRef(false);
  const clearBookmarks = async () => {
    if (clearingBookmarks.current || !confirm(t('bookmarks.remove_all_confirm', { n: bookmarkCount }))) return;
    clearingBookmarks.current = true;
    try {
      await api.clearBookmarks();
      closeArticle();
      await Promise.all([loadFeeds(), loadArticles()]);
      settle('clearBookmarks');
    } catch (err) {
      failAs('clearBookmarks', err);
    } finally {
      clearingBookmarks.current = false;
    }
  };

  const removeFeed = async (feed) => {
    if (!confirm(t('feeds.delete.confirm', { title: feed.title || feed.url }))) return;
    try {
      await api.removeFeed(feed.id);
      await loadFeeds();
      settle('removeFeed');
    } catch (err) {
      failAs('removeFeed', err);
    }
  };

  const removeCategory = async (group) => {
    const message = group.items.length
      ? t('feeds.category.delete_confirm_move', { name: group.name, n: group.items.length })
      : t('feeds.category.delete_confirm', { name: group.name });
    if (!confirm(message)) return;
    try {
      await api.removeCategory(group.id);
      await loadFeeds();
      settle('removeCategory');
    } catch (err) {
      failAs('removeCategory', err);
    }
  };

  return (
    <div className={`app ${selectedId ? 'reading' : ''} ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <Sidebar
        scope={scope}
        onSelect={selectScope}
        me={me}
        groups={groups}
        feeds={feeds}
        categories={categories}
        setFeeds={setFeeds}
        setCategories={setCategories}
        bookmarkCount={bookmarkCount}
        refreshing={refreshing}
        onReload={loadFeeds}
        onRefreshAll={refreshAll}
        onAddFeed={() => setAdding({ categoryId: scope.type === 'category' ? scope.id : null })}
        onShortcuts={openShortcuts}
        onError={fail}
      />
      <div className="backdrop" onClick={() => setSidebarOpen(false)} />

      {scope.type === 'settings' ? (
        <SettingsView
          tab={scope.id ?? 'general'}
          me={me}
          onTab={(tab) => selectScope({ type: 'settings', id: tab === 'general' ? null : tab })}
          onError={fail}
          onIcon={(icon) => setMe((current) => ({ ...current, icon }))}
          groups={groups}
          onMenu={() => setSidebarOpen(true)}
          onAddFeed={(categoryId) => setAdding({ categoryId })}
          onEdit={setEditing}
          onRemoveFeed={removeFeed}
          onRemoveCategory={removeCategory}
        />
      ) : scope.type === 'analytics' ? (
        <AnalyticsView
          tab={scope.id || 'feeds'}
          onTab={(tab) => selectScope({ type: 'analytics', id: tab === 'feeds' ? null : tab })}
          onMenu={() => setSidebarOpen(true)}
          onError={fail}
        />
      ) : scope.type === 'home' ? (
        <HomeView
          view={scope.id}
          onView={(id) => selectScope(id ? { type: 'home', id } : { type: 'home' })}
          feedCount={feedsLoaded ? feeds.length : null}
          onAddFeed={() => setAdding({ categoryId: null })}
          onImported={opmlImported}
          refreshing={refreshing}
          onOpenArticle={openTileArticle}
          onMenu={() => setSidebarOpen(true)}
          onError={fail}
        />
      ) : scope.type === 'recommendations' ? (
        <RecommendationsView
          feeds={feeds}
          onAdd={(url) => setAdding({ categoryId: null, url })}
          onMenu={() => setSidebarOpen(true)}
          onError={fail}
        />
      ) : scope.type === 'search' ? (
        <SearchView
          query={scope.id}
          onOpenArticle={openTileArticle}
          onMenu={() => setSidebarOpen(true)}
          onError={fail}
        />
      ) : (
        <>
          <ArticleList
            scope={scope}
            title={scopeTitle}
            articles={articles}
            selectedId={selectedId}
            loading={listLoading}
            refreshing={refreshing}
            hasFeeds={feeds.length > 0}
            hasMore={Boolean(next)}
            unreadOnly={unreadOnly}
            bookmarkCount={bookmarkCount}
            onMenu={() => setSidebarOpen(true)}
            onUnreadOnly={changeUnreadOnly}
            onMarkAllRead={markAllRead}
            onClearBookmarks={clearBookmarks}
            onOpen={openArticle}
            onMore={loadMore}
          />
          <ArticlePreview
            article={article}
            setArticle={setArticle}
            selectedId={selectedId}
            fullLoading={fullLoading}
            readerOpen={readerOpen}
            me={me}
            onBack={closeArticle}
            onRead={setRead}
            onBookmark={setBookmark}
            onOpenReader={() => setReaderOpen(true)}
          />
        </>
      )}

      {adding && (
        <AddFeedDialog
          categories={categories}
          defaultCategoryId={adding.categoryId ?? null}
          defaultUrl={adding.url ?? ''}
          onClose={() => setAdding(false)}
          onAdded={async (feed, added) => {
            setAdding(false);
            notify(t('feeds.added', { title: feed.title, n: added }));
            // The dialog also opens over a list of articles, which gets the articles of the new feed without losing its place
            await Promise.all([loadFeeds(), mergeRef.current()]).catch(fail);
          }}
          onImported={opmlImported}
        />
      )}

      {editing && (
        <EditDialog
          target={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await Promise.all([loadFeeds(), loadArticles()]).catch(fail);
          }}
        />
      )}

      {readerOpen && article && (
        <ReaderDialog
          article={article}
          me={me}
          onClose={() => setReaderOpen(false)}
          onBookmark={setBookmark}
          onLoaded={(loaded) => setArticle((a) => (a && a.id === loaded.id ? { ...a, ...loaded, read_at: a.read_at } : a))}
        />
      )}

      {tileArticle && <ReaderDialog key={tileArticle.id} article={tileArticle} me={me} onClose={closeTileArticle} onBookmark={setBookmark} onLoaded={() => {}} />}

      {shortcutsOpen && <ShortcutsDialog onClose={closeShortcuts} />}

      {notice &&
        createPortal(
          <div key={notice.key} className={`notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'} onClick={() => setNotice(null)}>
            {notice.text}
            {notice.kind === 'error' && (
              <button type="button" className="notice-close" aria-label={t('common.close')}>
                ×
              </button>
            )}
          </div>,
          noticeBox,
        )}
    </div>
  );
}

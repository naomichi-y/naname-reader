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
import { AskView } from './ask.jsx';
import { RecommendationsView } from './recommendations.jsx';
import { AnalyticsView } from './analytics.jsx';
import { SettingsView } from './settings.jsx';
import { AddFeedDialog, EditDialog } from './feed-dialogs.jsx';

const SCREENS_WITHOUT_LIST = ['home', 'search', 'ask', 'recommendations', 'analytics', 'settings'];
const TILE_SCREENS = ['home', 'search', 'ask'];
const TILE_BACK_WAIT_MS = 1000;
const formDialogOpen = () => Boolean(document.querySelector('dialog.dialog[open]'));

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
  // The list the articles are of. Another one is drawn once before its load starts, and must not be called empty then
  const list = useMemo(() => ({ scope, unreadOnly }), [scope, unreadOnly]);
  const [loadedList, setLoadedList] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [article, setArticle] = useState(null);
  const [fullLoading, setFullLoading] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(adding);
  addingRef.current = adding;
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

  // An import started in a dialog closes that dialog only: not one opened since, after that dialog was dismissed
  const opmlImported = async ({ total, added }, dialog) => {
    if (dialog && addingRef.current === dialog) setAdding(false);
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
      setLoadedList(list);
      settle('list');
    } catch (err) {
      if (seq === requestSeq.current) failAs('list', err);
    } finally {
      if (seq === requestSeq.current) setListLoading(false);
    }
  }, [list, scope, unreadOnly, failAs, settle]);

  useEffect(() => {
    loadArticles();
  }, [loadArticles]);

  // Refetching and replacing the list would drop what "load more" added and lose the reading position, so add only the new articles
  const mergeNewArticles = useCallback(async () => {
    // A fetch of the feeds adds nothing to the articles that were read, and they are not in the order of publication
    if (SCREENS_WITHOUT_LIST.includes(scope.type) || scope.type === 'history') return;
    const seq = requestSeq.current;
    try {
      const data = await api.articles(scope, { unread: unreadOnly });
      if (seq !== requestSeq.current) return;
      setArticles((list) => {
        const known = new Set(list.map((a) => a.id));
        const added = data.articles.filter((a) => !known.has(a.id));
        if (!added.length) return list;
        return [...added, ...list].sort((a, b) => b.published_at - a.published_at || b.id - a.id);
      });
      setNext((current) => current ?? data.next);
      settle('merge');
    } catch (err) {
      if (seq === requestSeq.current) failAs('merge', err);
    }
  }, [scope, unreadOnly, failAs, settle]);
  const wasRefreshing = useRef(false);
  useEffect(() => {
    // A list that could not be loaded has nothing to add to: load it again
    if (wasRefreshing.current && !refreshing) (loadedList === list ? mergeNewArticles : loadArticles)();
    wasRefreshing.current = refreshing;
  }, [refreshing, loadedList, list, mergeNewArticles, loadArticles]);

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
        return [...list, ...data.articles.filter((a) => !known.has(a.id))];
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

  const applyRead = useCallback((id, feedId, readAt, changed) => {
    setArticles((list) => list.map((a) => (a.id === id ? { ...a, read_at: readAt } : a)));
    setArticle((a) => (a && a.id === id ? { ...a, read_at: readAt } : a));
    // The article was already in this state on the server: the counts shown may be older than that
    if (changed === false) return void loadFeeds().catch(() => {});
    setFeeds((list) =>
      list.map((f) => (f.id === feedId ? { ...f, unread: Math.max(0, f.unread + (readAt ? -1 : 1)) } : f)),
    );
  }, [loadFeeds]);

  // Do not send again if asked before the same article's toggle completes (so the unread count is not adjusted twice)
  const readPending = useRef(new Set());
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const setRead = useCallback(
    async (target, read, { auto = false } = {}) => {
      if (Boolean(target.read_at) === read) {
        // Opening an article that is already read records when it was last opened. The server leaves an unread article as it is, so a recording that arrives late, or was decided on an article loaded before it was marked as unread, does not undo that
        if (auto) api.recordOpening(target.id).catch(() => {});
        return;
      }
      if (readPending.current.has(target.id)) return;
      readPending.current.add(target.id);
      const screen = scopeRef.current;
      try {
        const { read_at, changed } = await api.setRead(target.id, read);
        applyRead(target.id, target.feed_id, read_at, changed);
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
  const tileOpen = useRef(false);
  const tileBack = useRef(null);
  // Steps back over the entry of the dialog, onto the tiles
  const leaveTileEntry = useCallback(() => {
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
      if (window.history.state?.tile) window.history.replaceState(null, '', buildPath(scopeRef.current, null));
      finish();
    }, TILE_BACK_WAIT_MS);
  }, []);
  const openTileArticle = useCallback(
    async (item) => {
      const seq = ++tileSeq.current;
      const screen = scopeRef.current;
      try {
        const data = await api.article(item.id);
        // The entry of the dialog closed just before is still being taken out of the history
        await tileBack.current?.done;
        // Not over a dialog that was opened while the article was loading (the list of keyboard shortcuts)
        if (seq !== tileSeq.current || screen !== scopeRef.current) return;
        // A dialog that a reload does not open again leaves its entry, as one that was closed does
        if (document.querySelector('dialog[open]')) return tileOpen.current || leaveTileEntry();
        // An entry of its own in the history, so that the browser's Back closes the dialog and stays on the tiles
        const path = buildPath(screen, data.article.id);
        if (window.history.state?.tile) window.history.replaceState({ tile: true }, '', path);
        else window.history.pushState({ tile: true }, '', path);
        setTileArticle(data.article);
        settle('open');
        setRead(data.article, true, { auto: true });
      } catch (err) {
        // An article that is no longer asked for (another tile pressed, another screen opened) says nothing to the user
        if (seq !== tileSeq.current || screen !== scopeRef.current) return;
        if (!tileOpen.current) leaveTileEntry();
        failAs('open', err);
      }
    },
    [setRead, failAs, settle, leaveTileEntry],
  );
  tileOpen.current = Boolean(tileArticle);
  const dropTileArticle = useCallback(() => {
    // There is no preview, so reverting "show translation too" to original only is done here
    if (tileOpen.current) shownStore.set(null);
    tileSeq.current++; // Even if an article is loading, do not open it after closing
    setTileArticle(null);
  }, []);
  const closeTileArticle = useCallback(() => {
    dropTileArticle();
    leaveTileEntry();
  }, [dropTileArticle, leaveTileEntry]);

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
            if (current()) setArticle((a) => (a && a.id === item.id ? { ...a, ...full.article, read_at: a.read_at, bookmarked_at: a.bookmarked_at } : a));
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
    const { scope: first, articleId } = initialLocation;
    if (!TILE_SCREENS.includes(first.type)) {
      if (articleId) openArticle({ id: articleId });
      return;
    }
    // Closing the dialog steps back in the history: opened from a link, the tiles need an entry below the one of the dialog. After a reload they have it
    if (Boolean(articleId) !== Boolean(window.history.state?.tile)) {
      window.history.replaceState(null, '', buildPath(first, null));
      // The URL of the article stays while it loads, for a reload or a login in between
      if (articleId) window.history.pushState({ tile: true }, '', buildPath(first, articleId));
    }
    if (articleId) openTileArticle({ id: articleId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An error belongs to the screen and the list it was raised on
  useEffect(() => {
    setNotice((shown) => (shown?.kind === 'error' ? null : shown));
  }, [scope, unreadOnly]);

  const urlSynced = useRef(false);
  useEffect(() => {
    // After a reload with a tile dialog open, the entry is the one of the dialog and keeps its URL
    const tileEntry = !urlSynced.current && window.history.state?.tile;
    const path = buildPath(scope, selectedId);
    if (!tileEntry && path !== window.location.pathname + window.location.search) {
      // Another screen opened while the article of a reloaded tile dialog was still loading takes over the entry of that dialog
      const stale = window.history.state?.tile && !tileOpen.current && !tileBack.current;
      // The same tiles pressed again have their entry below already
      if (stale && path === buildPath(parsePath(window.location.pathname, window.location.search).scope, null)) leaveTileEntry();
      else if (urlSynced.current && !stale) window.history.pushState(null, '', path);
      else window.history.replaceState(null, '', path);
    }
    urlSynced.current = true;
  }, [scope, selectedId, leaveTileEntry]);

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
      // A feed still being added must not open itself over the screen that Back or Forward leads to
      setAdding(false);
      setEditing(null);
      dropTileArticle();
      const articleId = TILE_SCREENS.includes(loc.scope.type) ? null : loc.articleId;
      if (!articleId) {
        setSelectedId(null);
        setArticle(null);
      } else if (articleId !== selectedIdRef.current) {
        openArticle({ id: articleId });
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

  const articleIndex = articles.findIndex((a) => a.id === selectedId);
  const hasNextArticle = Boolean(articles[articleIndex + 1]) || (articles.length > 0 && articleIndex === articles.length - 1 && Boolean(next));
  // More presses while the next page loads would each open its first article
  const steppingPage = useRef(false);
  const openNextArticle = useCallback(() => {
    const index = articles.findIndex((a) => a.id === selectedId);
    if (articles[index + 1]) openArticle(articles[index + 1]);
    else if (articles.length && index === articles.length - 1 && !steppingPage.current) {
      steppingPage.current = true;
      // If another article was opened while the next page was loading, leave it open
      loadMoreRef
        .current()
        .then(([first]) => first && selectedIdRef.current === selectedId && !formDialogOpen() && openArticle(first))
        .finally(() => {
          steppingPage.current = false;
        });
    }
  }, [articles, selectedId, openArticle]);
  const openPreviousArticle = useCallback(() => {
    const index = articles.findIndex((a) => a.id === selectedId);
    if (index > 0) openArticle(articles[index - 1]);
  }, [articles, selectedId, openArticle]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      // The keys act on the list behind a small dialog (a feed, a category, the list of keys): not while one is open. The full-text dialog shows the open article, so they stay
      if (formDialogOpen()) return;
      if (e.key === '?') return void (document.querySelector('dialog[open], [role="menu"]') || openShortcuts());
      if (e.key === 'j') openNextArticle();
      else if (e.key === 'k') openPreviousArticle();
      else if (e.key === 'v' && /^https?:\/\//i.test(article?.url ?? '')) window.open(article.url, '_blank', 'noopener');
      else if (e.key === 'm' && article) setRead(article, !article.read_at);
      else if (e.key === 'b' && article) setBookmark(article, !article.bookmarked_at);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [article, openNextArticle, openPreviousArticle, setRead, setBookmark, openShortcuts]);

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
      : scope.type === 'history'
      ? t('nav.history')
      : scope.type === 'feed'
      ? feeds.find((f) => f.id === scope.id)?.title || t('feeds.title')
      : scope.type === 'category'
        ? groups.find((g) => g.id === scope.id)?.name || UNCATEGORIZED
        : t('nav.all_articles');

  // The article of the URL is selected only after the first drawing, so that the list gets an entry of its own in the history
  const openingId = urlSynced.current || TILE_SCREENS.includes(initialLocation.scope.type) ? null : initialLocation.articleId;

  // The heading keeps its height until the name arrives
  const titleKnown = feedsLoaded || !['feed', 'category'].includes(scope.type) || scope.id == null;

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
        feedsLoaded={feedsLoaded}
        categories={categories}
        setFeeds={setFeeds}
        setCategories={setCategories}
        bookmarkCount={bookmarkCount}
        refreshing={refreshing}
        onReload={loadFeeds}
        onRefreshAll={refreshAll}
        onAddFeed={() => setAdding({ categoryId: scope.type === 'category' && categories.some((c) => c.id === scope.id) ? scope.id : null, open: true })}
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
          feedsLoaded={feedsLoaded}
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
          openId={tileArticle?.id}
          onOpenArticle={openTileArticle}
          onMenu={() => setSidebarOpen(true)}
          onError={fail}
        />
      ) : scope.type === 'ask' ? (
        <AskView me={me} onOpenArticle={openTileArticle} onMenu={() => setSidebarOpen(true)} />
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
          openId={tileArticle?.id}
          onOpenArticle={openTileArticle}
          onMenu={() => setSidebarOpen(true)}
          onError={fail}
        />
      ) : (
        <>
          <ArticleList
            scope={scope}
            title={titleKnown ? scopeTitle : null}
            articles={articles}
            selectedId={selectedId}
            loading={listLoading || loadedList !== list || (!feedsLoaded && !['bookmarks', 'history'].includes(scope.type))}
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
            selectedId={selectedId ?? openingId}
            fullLoading={fullLoading}
            readerOpen={readerOpen}
            me={me}
            onBack={closeArticle}
            onPrevious={articleIndex > 0 ? openPreviousArticle : null}
            onNext={articleIndex >= 0 && hasNextArticle ? openNextArticle : null}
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
            // A dialog that was dismissed while adding still ends here: it must not close a dialog opened since, nor take the user to another screen
            const current = addingRef.current === adding;
            if (current) setAdding(false);
            notify(t('feeds.added', { title: feed.title, n: added }));
            // Added from the sidebar, the feed is opened as when its row is pressed, which shows its articles whatever list was open
            if (current && adding.open) {
              // The list of feeds is loaded below: until then the heading and the sidebar need the feed to name it
              setFeeds((list) => (list.some((f) => f.id === feed.id) ? list : [...list, { ...feed, unread: feed.unread ?? added }]));
              selectScope({ type: 'feed', id: feed.id });
            }
            await loadFeeds().catch(fail);
          }}
          onImported={(result) => opmlImported(result, adding)}
          onError={fail}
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
          onLoaded={(loaded) => setArticle((a) => (a && a.id === loaded.id ? { ...a, ...loaded, read_at: a.read_at, bookmarked_at: a.bookmarked_at } : a))}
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

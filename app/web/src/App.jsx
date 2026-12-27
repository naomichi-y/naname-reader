import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { buildPath, parsePath, sameScope } from './routes.js';
import { locale, t } from './i18n.js';
import { applySettings, useLanguage } from './language.js';
import { timeAgo, UNCATEGORIZED } from './format.js';
import { BookmarkIcon, BrandMark, ExpandIcon, ExternalIcon, Spinner } from './icons.jsx';
import { AccountPhoto, Count, Favicon } from './ui.jsx';
import { CutNotice, OriginalOnlyToggle, PaneDivider, shownStore, splitStyles, TranslationPaneClose, useOriginalOnly, useResetShown, useSplitRatio, useSyncedScroll } from './panes.jsx';
import { CopyUrlButton, SummaryButton } from './article-actions.jsx';
import { ReaderDialog } from './reader-dialog.jsx';
import { ChatButton, ChatPanel } from './chat.jsx';
import { HomeView, SearchForm, SearchView } from './home.jsx';
import { RecommendationsView } from './recommendations.jsx';
import { AnalyticsView } from './analytics.jsx';
import { SettingsView } from './settings.jsx';
import { AddFeedDialog, EditDialog } from './feed-dialogs.jsx';

export default function App() {
  const [feeds, setFeeds] = useState([]);
  const [feedsLoaded, setFeedsLoaded] = useState(false);
  const [categories, setCategories] = useState([]);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [accountMenu, setAccountMenu] = useState(false);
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
  const [translateError, setTranslateError] = useState(null);
  const [readerOpen, setReaderOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);

  const notify = useCallback((text, kind = 'info') => setNotice({ text, kind, key: Date.now() }), []);
  const fail = useCallback((err) => notify(err.message, 'error'), [notify]);

  useEffect(() => {
    if (!notice) return;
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

  useEffect(() => {
    if (!accountMenu) return;
    const onKey = (e) => e.key === 'Escape' && setAccountMenu(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [accountMenu]);

  const logout = async () => {
    setAccountMenu(false);
    const res = await api.logout().catch(() => null);
    if (!res?.ok) return notify(t('nav.log_out_error'), 'error');
    window.location.href = '/auth/logged-out';
  };

  const loadFeeds = useCallback(async () => {
    const data = await api.feeds();
    setFeeds(data.feeds);
    setFeedsLoaded(true);
    setCategories(data.categories);
    setBookmarkCount(data.bookmarks);
    setRefreshing(data.refreshing);
  }, []);

  const opmlImported = async ({ total, added }) => {
    setAdding(false);
    notify(t('feeds.opml_imported', { total, added }));
    await loadFeeds().catch(fail);
  };

  useEffect(() => {
    loadFeeds().catch(fail);
  }, [loadFeeds, fail]);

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
    if (['home', 'search', 'recommendations', 'analytics', 'settings'].includes(scope.type)) {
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
    } catch (err) {
      if (seq === requestSeq.current) fail(err);
    } finally {
      if (seq === requestSeq.current) setListLoading(false);
    }
  }, [scope, unreadOnly, fail]);

  useEffect(() => {
    loadArticles();
  }, [loadArticles]);

  // Refetching and replacing the list would drop what "load more" added and lose the reading position, so add only the new articles
  const mergeNewArticles = useCallback(async () => {
    if (['home', 'search', 'recommendations', 'analytics', 'settings'].includes(scope.type)) return;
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
    } catch (err) {
      if (seq === requestSeq.current) fail(err);
    }
  }, [scope, unreadOnly, fail]);
  const wasRefreshing = useRef(false);
  useEffect(() => {
    if (wasRefreshing.current && !refreshing) mergeNewArticles();
    wasRefreshing.current = refreshing;
  }, [refreshing, mergeNewArticles]);

  // If another list was opened while loading, discard the result
  const loadingMore = useRef(false);
  const loadMore = async () => {
    if (!next || loadingMore.current) return;
    loadingMore.current = true;
    const seq = requestSeq.current;
    try {
      const data = await api.articles(scope, { unread: unreadOnly, before: next });
      if (seq !== requestSeq.current) return;
      setArticles((list) => {
        const known = new Set(list.map((a) => a.id));
        return [...list, ...data.articles.filter((a) => !known.has(a.id))];
      });
      setNext(data.next);
    } catch (err) {
      if (seq === requestSeq.current) fail(err);
    } finally {
      loadingMore.current = false;
    }
  };

  const applyRead = useCallback((id, feedId, readAt) => {
    setArticles((list) => list.map((a) => (a.id === id ? { ...a, read_at: readAt } : a)));
    setArticle((a) => (a && a.id === id ? { ...a, read_at: readAt } : a));
    setFeeds((list) =>
      list.map((f) => (f.id === feedId ? { ...f, unread: Math.max(0, f.unread + (readAt ? -1 : 1)) } : f)),
    );
  }, []);

  // Do not send again if asked before the same article's toggle completes (so the unread count is not adjusted twice)
  const readPending = useRef(new Set());
  const setRead = useCallback(
    async (target, read) => {
      if (Boolean(target.read_at) === read || readPending.current.has(target.id)) return;
      readPending.current.add(target.id);
      try {
        const { read_at } = await api.setRead(target.id, read);
        applyRead(target.id, target.feed_id, read_at);
      } catch (err) {
        fail(err);
      } finally {
        readPending.current.delete(target.id);
      }
    },
    [applyRead, fail],
  );

  const [tileArticle, setTileArticle] = useState(null);
  // When pressed in succession, open only the last article pressed
  const tileSeq = useRef(0);
  const openTileArticle = useCallback(
    async (item) => {
      const seq = ++tileSeq.current;
      try {
        const data = await api.article(item.id);
        if (seq !== tileSeq.current) return;
        setTileArticle(data.article);
        setRead(data.article, true);
      } catch (err) {
        fail(err);
      }
    },
    [setRead, fail],
  );
  const closeTileArticle = useCallback(() => {
    // There is no preview, so reverting "show translation too" to original only is done here
    shownStore.set(null);
    tileSeq.current++; // Even if an article is loading, do not open it after closing
    setTileArticle(null);
  }, []);

  // Removing a bookmark in the bookmark list does not remove it from the list right away (a mistaken press can be undone)
  const setBookmark = useCallback(
    async (target, bookmarked) => {
      try {
        const { bookmarked_at } = await api.setBookmark(target.id, bookmarked);
        setArticles((list) => list.map((a) => (a.id === target.id ? { ...a, bookmarked_at } : a)));
        setArticle((a) => (a && a.id === target.id ? { ...a, bookmarked_at } : a));
        setTileArticle((a) => (a && a.id === target.id ? { ...a, bookmarked_at } : a));
        if (Boolean(target.bookmarked_at) !== bookmarked) setBookmarkCount((n) => Math.max(0, n + (bookmarked ? 1 : -1)));
      } catch (err) {
        fail(err);
      }
    },
    [fail],
  );

  const openArticle = useCallback(
    async (item) => {
      setSelectedId(item.id);
      setArticle(null);
      try {
        const data = await api.article(item.id);
        // If another article or screen was opened while loading, do not apply the result to the screen
        if (selectedIdRef.current !== item.id) return;
        const needsFull = Boolean(data.article.url && !data.article.full_html);
        setArticle(data.article);
        setFullLoading(needsFull);
        setRead(data.article, true);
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
        fail(err);
      }
    },
    [setRead, fail],
  );

  const body = article && (article.full_html || article.content_html);
  const translation = article && (article.full_html ? article.translated_full_html : article.translated_html);
  const translationCut = Boolean(article && (article.full_html ? article.translated_full_cut : article.translated_cut));
  // Do not translate while the full text is being fetched (so both the feed content and the full text are not translated and billed twice)
  const shownTarget = article ? `article-${article.id}` : null;
  const originalOnly = useOriginalOnly(shownTarget);
  useResetShown(shownTarget);
  const [originalSize, translationSize] = splitStyles(useSplitRatio());
  const language = useLanguage();
  const needsTranslation = Boolean(
    article && !article.same_language && !originalOnly && !fullLoading && !(article.translated_title && (translation || !body)),
  );
  const articleId = article?.id;
  const translatingFull = Boolean(article?.full_html);

  useEffect(() => {
    setTranslateError(null);
    if (!needsTranslation) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const data = await api.translate(articleId, translatingFull);
        if (cancelled) return;
        // same_language: an article that turned out to be in the translation language already. Do not show the translation pane
        const { translated_title, translated_html, translated_full_html, translated_cut, translated_full_cut, same_language } = data.article;
        setArticle((a) => (a && a.id === articleId ? { ...a, translated_title, translated_html, translated_full_html, translated_cut, translated_full_cut, same_language } : a));
      } catch (err) {
        if (!cancelled) setTranslateError(err.message);
      }
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [articleId, translatingFull, needsTranslation]);

  // Summaries are not made automatically (each press is billed)
  const [summaryState, setSummaryState] = useState({ id: null, loading: false, error: null });
  const summaryOpen = Boolean(article && summaryState.id === article.id);
  const toggleSummary = async () => {
    const id = article.id;
    if (summaryOpen) return setSummaryState({ id: null, loading: false, error: null });
    if (article.summary) return setSummaryState({ id, loading: false, error: null });
    setSummaryState({ id, loading: true, error: null });
    try {
      const data = await api.summarize(id);
      // Take in only the summary (also taking in the full text the server fetched would change what is shown and translated)
      setArticle((a) => (a && a.id === id ? { ...a, summary: data.article.summary } : a));
      setSummaryState((s) => (s.id === id ? { ...s, loading: false } : s));
    } catch (err) {
      setSummaryState((s) => (s.id === id ? { ...s, loading: false, error: err.message } : s));
    }
  };

  const originalPane = useRef(null);
  const translationPane = useRef(null);
  useSyncedScroll(originalPane, translationPane, `${articleId}-${Boolean(article?.same_language)}-${originalOnly}`);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  useEffect(() => {
    if (initialLocation.articleId) openArticle({ id: initialLocation.articleId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      const loc = parsePath(window.location.pathname, window.location.search);
      setScope((prev) => (sameScope(prev, loc.scope) ? prev : loc.scope));
      setReaderOpen(false);
      if (!loc.articleId) {
        setSelectedId(null);
        setArticle(null);
      } else if (loc.articleId !== selectedIdRef.current) {
        openArticle({ id: loc.articleId });
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openArticle]);

  useEffect(() => {
    document.title = article?.title ? `${article.title} - Naname Reader` : 'Naname Reader';
  }, [article?.title]);

  const selectScope = (s) => {
    setScope(s);
    setSelectedId(null);
    setArticle(null);
    setSidebarOpen(false);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const index = articles.findIndex((a) => a.id === selectedId);
      if (e.key === 'j' && articles[index + 1]) openArticle(articles[index + 1]);
      else if (e.key === 'k' && index > 0) openArticle(articles[index - 1]);
      else if (e.key === 'v' && /^https?:\/\//i.test(article?.url ?? '')) window.open(article.url, '_blank', 'noopener');
      else if (e.key === 'm' && article) setRead(article, !article.read_at);
      else if (e.key === 'b' && article) setBookmark(article, !article.bookmarked_at);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [articles, selectedId, article, openArticle, setRead, setBookmark]);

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
  const totalUnread = feeds.reduce((sum, f) => sum + f.unread, 0);

  const dragging = useRef(null);
  const [dropHint, setDropHint] = useState(null);

  const dropTarget = (e, kind, id) => {
    const drag = dragging.current;
    if (!drag) return null;
    if (drag.kind === 'feed' && kind === 'category') return 'into';
    if (drag.kind === 'category') return null;
    if (drag.kind !== kind || drag.id === id || id == null) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
  };

  // Categories with many feeds do not fit on screen and cannot be targeted by upper/lower halves, so decide by direction rather than position:
  // before when brought from below, after when brought from above. Uncategorized is always last, so place it just before that
  const groupDropTarget = (id) => {
    const drag = dragging.current;
    if (!drag || drag.kind !== 'category' || drag.id === id) return null;
    if (id == null) return 'before';
    const from = categories.findIndex((c) => c.id === drag.id);
    const to = categories.findIndex((c) => c.id === id);
    return from > to ? 'before' : 'after';
  };

  // The browser's own auto-scroll sometimes does not work, so scroll manually when nearing the top or bottom edge while dragging
  const DRAG_SCROLL_EDGE = 48;
  const DRAG_SCROLL_STEP = 14;
  const scrollWhileDragging = (e) => {
    if (!dragging.current) return;
    const nav = e.currentTarget;
    const rect = nav.getBoundingClientRect();
    if (e.clientY < rect.top + DRAG_SCROLL_EDGE) nav.scrollTop -= DRAG_SCROLL_STEP;
    else if (e.clientY > rect.bottom - DRAG_SCROLL_EDGE) nav.scrollTop += DRAG_SCROLL_STEP;
  };

  const moveItem = (list, id, targetId, where) => {
    const item = list.find((x) => x.id === id);
    const rest = list.filter((x) => x.id !== id);
    const index = rest.findIndex((x) => x.id === targetId);
    rest.splice(where === 'after' ? index + 1 : index, 0, item);
    return rest;
  };

  const applyDrop = async (drag, kind, id, where) => {
    try {
      if (drag.kind === 'category') {
        const list =
          id == null
            ? [...categories.filter((c) => c.id !== drag.id), categories.find((c) => c.id === drag.id)]
            : moveItem(categories, drag.id, id, where);
        setCategories(list);
        await api.reorder({ kind: 'categories', ids: list.map((c) => c.id) });
      } else {
        const categoryId = where === 'into' ? id : feeds.find((f) => f.id === id).category_id;
        const moved = feeds.map((f) => (f.id === drag.id ? { ...f, category_id: categoryId } : f));
        const list =
          where === 'into'
            ? [...moved.filter((f) => f.id !== drag.id), moved.find((f) => f.id === drag.id)]
            : moveItem(moved, drag.id, id, where);
        setFeeds(list);
        await api.reorder({
          kind: 'feeds',
          category_id: categoryId,
          ids: list.filter((f) => f.category_id === categoryId).map((f) => f.id),
        });
      }
    } catch (err) {
      fail(err);
      loadFeeds().catch(() => {});
    }
  };

  const sortable = (kind, id, draggable = true) => ({
    draggable,
    onDragStart: (e) => {
      dragging.current = { kind, id };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `${kind}:${id}`);
    },
    onDragEnd: () => {
      dragging.current = null;
      setDropHint(null);
    },
    onKeyDown: (e) => {
      if (!draggable || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const list = kind === 'category' ? categories : feeds.filter((f) => f.category_id === feeds.find((x) => x.id === id)?.category_id);
      const neighbor = list[list.findIndex((x) => x.id === id) + (e.key === 'ArrowUp' ? -1 : 1)];
      if (neighbor) applyDrop({ kind, id }, kind, neighbor.id, e.key === 'ArrowUp' ? 'before' : 'after');
    },
    onDragOver: (e) => {
      const where = dropTarget(e, kind, id);
      if (!where) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropHint((hint) => (hint && hint.kind === kind && hint.id === id && hint.where === where ? hint : { kind, id, where }));
    },
    onDrop: (e) => {
      const where = dropTarget(e, kind, id);
      const drag = dragging.current;
      // Whatever this row does not handle is left to the outside (the category group)
      if (!where || !drag) return;
      dragging.current = null;
      setDropHint(null);
      e.preventDefault();
      applyDrop(drag, kind, id, where);
    },
  });
  const groupSortable = (id) => ({
    onDragOver: (e) => {
      const where = groupDropTarget(id);
      if (!where) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropHint((hint) => (hint && hint.kind === 'group' && hint.id === id && hint.where === where ? hint : { kind: 'group', id, where }));
    },
    onDrop: (e) => {
      const where = groupDropTarget(id);
      const drag = dragging.current;
      if (!where || !drag) return;
      dragging.current = null;
      setDropHint(null);
      e.preventDefault();
      applyDrop(drag, 'category', id, where);
    },
  });
  const dropClass = (kind, id) => (dropHint && dropHint.kind === kind && dropHint.id === id ? ` drop-${dropHint.where}` : '');

  const scopeTitle =
    scope.type === 'bookmarks'
      ? t('nav.bookmarks')
      : scope.type === 'feed'
      ? feeds.find((f) => f.id === scope.id)?.title || t('feeds.title')
      : scope.type === 'category'
        ? groups.find((g) => g.id === scope.id)?.name || UNCATEGORIZED
        : t('nav.all_articles');

  const markAllRead = async () => {
    if (!confirm(t('articles.mark_all_read_confirm', { title: scopeTitle }))) return;
    try {
      await api.markAllRead(scope);
      await Promise.all([loadFeeds(), loadArticles()]);
    } catch (err) {
      fail(err);
    }
  };

  const clearingBookmarks = useRef(false);
  const clearBookmarks = async () => {
    if (clearingBookmarks.current || !confirm(t('bookmarks.remove_all_confirm', { n: bookmarkCount }))) return;
    clearingBookmarks.current = true;
    try {
      await api.clearBookmarks();
      setSelectedId(null);
      await Promise.all([loadFeeds(), loadArticles()]);
    } catch (err) {
      fail(err);
    } finally {
      clearingBookmarks.current = false;
    }
  };

  const removeFeed = async (feed) => {
    if (!confirm(t('feeds.delete.confirm', { title: feed.title || feed.url }))) return;
    try {
      await api.removeFeed(feed.id);
      await loadFeeds();
    } catch (err) {
      fail(err);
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
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className={`app ${selectedId ? 'reading' : ''} ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <aside className="sidebar">
        <a
          className="brand"
          href="/"
          aria-label={t('nav.logo_home')}
          onClick={(e) => {
            e.preventDefault();
            selectScope({ type: 'home' });
          }}
        >
          <BrandMark />
          <span className="brand-name">
            Naname <strong>Reader</strong>
          </span>
        </a>

        <SearchForm
          query={scope.type === 'search' ? scope.id : ''}
          onSearch={(query) => selectScope({ type: 'search', id: query })}
        />

        <nav className="nav" onDragOver={scrollWhileDragging}>
          <button
            className={`nav-row ${scope.type === 'home' ? 'active' : ''}`}
            onClick={() => selectScope({ type: 'home' })}
          >
            <span className="nav-label">{t('nav.home')}</span>
          </button>

          <button
            className={`nav-row ${scope.type === 'all' ? 'active' : ''}`}
            onClick={() => selectScope({ type: 'all' })}
          >
            <span className="nav-label">{t('nav.all_articles')}</span>
            <Count value={totalUnread} />
          </button>
          <button
            className={`nav-row ${scope.type === 'bookmarks' ? 'active' : ''}`}
            onClick={() => selectScope({ type: 'bookmarks' })}
          >
            <span className="nav-label">{t('nav.bookmarks')}</span>
            <Count value={bookmarkCount} />
          </button>
          {language.canSummarize && (
            <button
              className={`nav-row ${scope.type === 'recommendations' ? 'active' : ''}`}
              onClick={() => selectScope({ type: 'recommendations' })}
            >
              <span className="nav-label">{t('nav.recommendations')}</span>
            </button>
          )}

          {groups.map((group) => (
            <div key={group.id ?? 'none'} className={`group${dropClass('group', group.id)}`} {...groupSortable(group.id)}>
              <div
                className={`nav-row category ${sameScope(scope, { type: 'category', id: group.id }) ? 'active' : ''}${dropClass('category', group.id)}`}
                title={group.id == null ? undefined : t('nav.reorder_hint')}
                {...sortable('category', group.id, group.id != null)}
              >
                <button className="nav-main" onClick={() => selectScope({ type: 'category', id: group.id })}>
                  <span className="nav-label">{group.name}</span>
                  <Count value={group.unread} />
                </button>
              </div>
              {group.items.map((feed) => (
                <div
                  key={feed.id}
                  className={`nav-row feed ${sameScope(scope, { type: 'feed', id: feed.id }) ? 'active' : ''}${dropClass('feed', feed.id)}`}
                  title={t('nav.reorder_hint')}
                  {...sortable('feed', feed.id)}
                >
                  <button className="nav-main" onClick={() => selectScope({ type: 'feed', id: feed.id })}>
                    <Favicon feed={feed} />
                    <span className="nav-label">{feed.title || feed.url}</span>
                    {feed.last_error && (
                      <span className="warn" title={t('feeds.fetch_failed', { error: feed.last_error })}>
                        !
                      </span>
                    )}
                    <Count value={feed.unread} />
                  </button>
                </div>
              ))}
            </div>
          ))}
          {!feeds.length && <p className="hint">{t('nav.empty')}</p>}
        </nav>

        <div className="sidebar-foot">
          <button
            className="link"
            disabled={refreshing}
            onClick={() => api.refreshAll().then(loadFeeds).catch(fail)}
          >
            {refreshing ? t('nav.refreshing') : t('nav.refresh_all')}
          </button>
        </div>
        {me?.login && (
          <div className="account">
            {accountMenu && (
              <>
                <div className="account-backdrop" onClick={() => setAccountMenu(false)} />
                <div className="account-menu" role="menu">
                  <p className="account-email">{me.login}</p>
                  <button
                    role="menuitem"
                    className={scope.type === 'analytics' ? 'current' : ''}
                    onClick={() => {
                      setAccountMenu(false);
                      selectScope({ type: 'analytics', id: null });
                    }}
                  >
                    {t('analytics.title')}
                  </button>
                  <button
                    role="menuitem"
                    className={scope.type === 'settings' ? 'current' : ''}
                    onClick={() => {
                      setAccountMenu(false);
                      selectScope({ type: 'settings', id: null });
                    }}
                  >
                    {t('settings.title')}
                  </button>
                  <button role="menuitem" onClick={logout}>
                    {t('nav.log_out')}
                  </button>
                </div>
              </>
            )}
            <button
              className="account-button"
              aria-haspopup="menu"
              aria-expanded={accountMenu}
              onClick={() => setAccountMenu((open) => !open)}
            >
              <AccountPhoto me={me} />
              <span className="account-name">{me.login}</span>
              <span className="account-caret" aria-hidden="true">
                ⋯
              </span>
            </button>
          </div>
        )}
      </aside>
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
      <section className="list">
        <header className="list-head">
          <button className="menu" aria-label={t('nav.open_menu')} onClick={() => setSidebarOpen(true)}>
            ☰
          </button>
          <h1>{scopeTitle}</h1>
          {scope.type !== 'bookmarks' && (
            <>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => {
                    setUnreadOnly(e.target.checked);
                    localStorage.setItem('unreadOnly', e.target.checked ? '1' : '0');
                  }}
                />
                {t('articles.unread_only')}
              </label>
              <button className="link" onClick={markAllRead} disabled={!articles.length}>
                {t('articles.mark_all_read')}
              </button>
            </>
          )}
          {scope.type === 'bookmarks' && (
            <button className="link" onClick={clearBookmarks} disabled={!bookmarkCount}>
              {t('bookmarks.remove_all')}
            </button>
          )}
        </header>

        <div className="items">
          {articles.map((a) => (
            <button
              key={a.id}
              className={`item ${a.read_at ? 'read' : ''} ${a.id === selectedId ? 'selected' : ''}`}
              onClick={() => openArticle(a)}
            >
              <span className="item-text">
                <span className="item-title">{a.title}</span>
                <span className="item-snippet">{a.snippet}</span>
                <span className="item-meta">
                  {a.bookmarked_at && (
                    <span className="item-bookmark" title={t('bookmarks.bookmarked')}>
                      ★
                    </span>
                  )}
                  {scope.type !== 'feed' && <span className="item-feed">{a.feed_title}</span>}
                  <span>{timeAgo(a.published_at)}</span>
                </span>
              </span>
              {a.image_url && (
                <img
                  className="item-thumb"
                  src={a.image_url}
                  alt=""
                  loading="lazy"
                  onError={(e) => e.currentTarget.remove()}
                />
              )}
            </button>
          ))}
          {!articles.length && !listLoading && (
            <p className="empty">
              {scope.type === 'bookmarks'
                ? t('bookmarks.empty')
                : refreshing
                ? t('articles.fetching')
                : unreadOnly && feeds.length
                  ? t('articles.empty_unread')
                  : t('articles.empty')}
            </p>
          )}
          {next && (
            <button className="more" onClick={loadMore}>
              {t('articles.load_more')}
            </button>
          )}
        </div>
      </section>

      <main className="preview">
        {!selectedId && <p className="empty">{t('articles.preview_empty')}</p>}
        {selectedId && !article && <p className="empty">{t('common.loading')}</p>}
        {article && !readerOpen && <ChatPanel article={article} me={me} />}
        {article && (
          <>
            <div className="preview-bar">
              <button
                className="link back"
                onClick={() => {
                  setSelectedId(null);
                  setArticle(null);
                }}
              >
                {t('articles.back_to_list')}
              </button>
              {fullLoading && <span className="toolbar-status">{t('articles.fetching_full_text')}</span>}
              <button className="link" onClick={() => setRead(article, !article.read_at)}>
                {article.read_at ? t('articles.mark_unread') : t('articles.mark_read')}
              </button>
            </div>

            <div className="pane" key={`original-${article.id}`} ref={originalPane} style={originalSize}>
              <article>
                <h1>
                  {article.url ? (
                    <a href={article.url} target="_blank" rel="noopener noreferrer">
                      {article.title}
                    </a>
                  ) : (
                    article.title
                  )}
                </h1>
                <div className="title-actions">
                  {article.url && (
                    <>
                      <button
                        className="open-reader"
                        title={t('reader.open')}
                        aria-label={t('reader.open')}
                        onClick={() => setReaderOpen(true)}
                      >
                        <ExpandIcon />
                      </button>
                      <a
                        className="open-reader open-original"
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t('articles.open_original')}
                        aria-label={t('articles.open_original')}
                      >
                        <ExternalIcon />
                      </a>
                      <CopyUrlButton url={article.url} />
                    </>
                  )}
                  <SummaryButton open={summaryOpen} onClick={toggleSummary} />
                  <ChatButton />
                  <OriginalOnlyToggle value={originalOnly} target={shownTarget} />
                  <button
                    className={`open-reader open-original ${article.bookmarked_at ? 'bookmarked' : ''}`}
                    title={article.bookmarked_at ? t('bookmarks.remove') : t('bookmarks.add')}
                    aria-label={article.bookmarked_at ? t('bookmarks.remove') : t('bookmarks.add')}
                    aria-pressed={Boolean(article.bookmarked_at)}
                    onClick={() => setBookmark(article, !article.bookmarked_at)}
                  >
                    <BookmarkIcon />
                  </button>
                </div>
                <p className="article-meta">
                  {article.feed_title}
                  {article.author && `${t('common.separator')}${article.author}`}
                  {t('common.separator')}
                  {new Date(article.published_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
                {summaryOpen && (
                  <section className="summary" lang={language.code} aria-live="polite">
                    <p className="summary-label">{t('summary.label')}</p>
                    {article.summary && <p className="summary-text">{article.summary}</p>}
                    {summaryState.loading && <p className="hint"><Spinner />{t('summary.loading')}</p>}
                    {summaryState.error && <p className="dialog-error">{summaryState.error}</p>}
                  </section>
                )}
                {body ? (
                  <div className="content" dangerouslySetInnerHTML={{ __html: body }} />
                ) : (
                  <p className="hint">
                    {fullLoading
                      ? t('articles.fetching_text')
                      : t('articles.text_error')}
                  </p>
                )}
              </article>
            </div>

            {!article.same_language && !originalOnly && (
              <>
              <PaneDivider />
              <div className="pane translation" key={`translation-${article.id}`} lang={language.code} ref={translationPane} style={translationSize}>
                <TranslationPaneClose />
                <article>
                  <p className="pane-label">{t('translation.pane_label', { language: language.name })}</p>
                  {article.translated_title && <h1>{article.translated_title}</h1>}
                  {translation && (
                    <CutNotice show={translationCut}>
                      <div className="content" dangerouslySetInnerHTML={{ __html: translation }} />
                    </CutNotice>
                  )}
                  {translateError && <p className="dialog-error">{translateError}</p>}
                  {needsTranslation && !translateError && <p className="hint"><Spinner />{t('translation.loading')}</p>}
                </article>
              </div>
              </>
            )}
          </>
        )}
      </main>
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
            await loadFeeds().catch(fail);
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

      {notice && (
        <div key={notice.key} className={`notice ${notice.kind}`} role="status" onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}
    </div>
  );
}

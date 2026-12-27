import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './api.js';
import { buildPath, parsePath, sameScope } from './routes.js';
import { t, locale } from './i18n.js';

const UNCATEGORIZED = t('feeds.uncategorized');
const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
const languageListeners = new Set();
const NONE = 'none';
// canTranslate and canSummarize stay false until the settings arrive, so the icons do not flash when nothing is chosen
let languageSetting = { code: 'ja', name: t('language.ja'), canTranslate: false, canSummarize: false };
const applySettings = (s) =>
  languageStore.set({
    code: s.language,
    name: s.languages.find((l) => l.code === s.language)?.name ?? s.language,
    canTranslate: s.translate_engine !== NONE,
    canSummarize: s.llm_model !== NONE,
  });
const languageStore = {
  subscribe: (listener) => {
    languageListeners.add(listener);
    return () => languageListeners.delete(listener);
  },
  get: () => languageSetting,
  set: (value) => {
    languageSetting = value;
    languageListeners.forEach((listener) => listener());
  },
};
const useLanguage = () => useSyncExternalStore(languageStore.subscribe, languageStore.get);

// Merely opening an article does not translate it (a translation is made only when requested with the icon). Not saved in the browser
localStorage.removeItem('showTranslation'); // Remove the value previously saved in the browser
const shownListeners = new Set();
let shownTarget = null;
const shownStore = {
  subscribe: (listener) => {
    shownListeners.add(listener);
    return () => shownListeners.delete(listener);
  },
  get: () => shownTarget,
  set: (target) => {
    if (shownTarget === target) return;
    shownTarget = target;
    shownListeners.forEach((listener) => listener());
  },
};
const useOriginalOnly = (target) => useSyncExternalStore(shownStore.subscribe, shownStore.get) !== target || !target;
const useResetShown = (target) => useEffect(() => () => shownStore.set(null), [target]);

const SPLIT_DEFAULT = 0.5;
const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;
const SPLIT_STEP = 0.05;
const clampSplit = (value) => (Number.isFinite(value) ? Math.min(Math.max(value, SPLIT_MIN), SPLIT_MAX) : SPLIT_DEFAULT);
const splitListeners = new Set();
let splitRatio = clampSplit(Number.parseFloat(localStorage.getItem('splitRatio') ?? ''));
const splitStore = {
  subscribe: (listener) => {
    splitListeners.add(listener);
    return () => splitListeners.delete(listener);
  },
  get: () => splitRatio,
  // This is called many times while dragging, so save only when the operation ends (save)
  set: (value) => {
    splitRatio = clampSplit(value);
    splitListeners.forEach((listener) => listener());
  },
  save: () => localStorage.setItem('splitRatio', String(splitRatio)),
};
const useSplitRatio = () => useSyncExternalStore(splitStore.subscribe, splitStore.get);
const splitStyles = (ratio) => [{ flexGrow: ratio * 100 }, { flexGrow: (1 - ratio) * 100 }];

function PaneDivider() {
  const ratio = useSplitRatio();
  const ref = useRef(null);
  const move = (e) => {
    const el = ref.current;
    if (!el.hasPointerCapture(e.pointerId)) return;
    const top = el.previousElementSibling.getBoundingClientRect().top;
    const bottom = el.nextElementSibling.getBoundingClientRect().bottom;
    const room = bottom - top - el.offsetHeight;
    if (room > 0) splitStore.set((e.clientY - el.offsetHeight / 2 - top) / room);
  };
  const set = (value) => {
    splitStore.set(value);
    splitStore.save();
  };
  return (
    <div
      ref={ref}
      className="pane-divider"
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('translation.split.aria')}
      aria-valuemin={SPLIT_MIN * 100}
      aria-valuemax={SPLIT_MAX * 100}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      title={t('translation.split.hint')}
      onPointerDown={(e) => {
        // Prevent text selection from starting
        e.preventDefault();
        ref.current.focus();
        ref.current.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={() => splitStore.save()}
      onPointerCancel={() => splitStore.save()}
      onDoubleClick={() => set(SPLIT_DEFAULT)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        set(ratio + (e.key === 'ArrowUp' ? -SPLIT_STEP : SPLIT_STEP));
      }}
    />
  );
}

function OriginalOnlyToggle({ value, target }) {
  const language = useLanguage();
  const label = value ? t('translation.show_translation', { language: language.name }) : t('translation.show_original_only');
  if (!language.canTranslate) return null;
  return (
    <button
      className="open-reader"
      title={label}
      aria-label={label}
      aria-pressed={value}
      onClick={() => shownStore.set(value ? target : null)}
    >
      <TranslateIcon />
    </button>
  );
}

// Shown before the translation and again where it stops
function CutNotice({ show, children }) {
  const notice = show && <p className="hint">{t('translation.cut_notice')}</p>;
  return (
    <>
      {notice}
      {children}
      {notice}
    </>
  );
}

function TranslationPaneClose() {
  const language = useLanguage();
  const label = t('translation.close_pane', { language: language.name });
  return (
    <div className="pane-close-row">
      <button className="pane-close" title={label} aria-label={label} onClick={() => shownStore.set(null)}>
        ×
      </button>
    </div>
  );
}

function timeAgo(ts) {
  const min = Math.round((ts - Date.now()) / 60000);
  if (Math.abs(min) < 60) return rtf.format(min, 'minute');
  if (Math.abs(min) < 60 * 24) return rtf.format(Math.round(min / 60), 'hour');
  if (Math.abs(min) < 60 * 24 * 30) return rtf.format(Math.round(min / 60 / 24), 'day');
  return new Date(ts).toLocaleDateString(locale);
}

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

// The translation has the same paragraph structure as the original, so map positions per paragraph. When the paragraph counts differ, match by the ratio to the whole
function useSyncedScroll(refA, refB, key) {
  useEffect(() => {
    const a = refA.current;
    const b = refB.current;
    if (!a || !b) return;

    const blocks = (pane) => {
      let el = pane.querySelector('.content');
      if (!el) return [];
      while (el.children.length === 1 && el.firstElementChild.children.length) el = el.firstElementChild;
      return [...el.children];
    };
    const topOf = (pane, el) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;

    const sync = (from, to) => {
      const byRatio = () => {
        const max = from.scrollHeight - from.clientHeight;
        to.scrollTop = max > 0 ? (from.scrollTop / max) * (to.scrollHeight - to.clientHeight) : 0;
      };
      const src = blocks(from);
      const dst = blocks(to);
      if (!src.length || src.length !== dst.length) return byRatio();

      const y = from.scrollTop;
      const firstTop = topOf(from, src[0]);
      if (y <= firstTop) {
        to.scrollTop = firstTop > 0 ? (y / firstTop) * topOf(to, dst[0]) : 0;
        return;
      }
      const i = src.findIndex((el) => topOf(from, el) + el.offsetHeight > y);
      if (i < 0) return byRatio();
      const progress = Math.min(Math.max((y - topOf(from, src[i])) / (src[i].offsetHeight || 1), 0), 1);
      to.scrollTop = topOf(to, dst[i]) + progress * dst[i].offsetHeight;
    };

    // Use only the side being operated as the reference (so the synced side's scroll is not sent back)
    let active = null;
    let frame = 0;
    const cleanups = [];
    for (const [pane, other] of [[a, b], [b, a]]) {
      const activate = () => {
        active = pane;
      };
      const onScroll = () => {
        active ??= pane;
        if (active !== pane) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => sync(pane, other));
      };
      for (const type of ['pointerenter', 'pointerdown', 'wheel', 'touchstart', 'focusin']) {
        pane.addEventListener(type, activate, { passive: true });
        cleanups.push(() => pane.removeEventListener(type, activate));
      }
      pane.addEventListener('scroll', onScroll, { passive: true });
      cleanups.push(() => pane.removeEventListener('scroll', onScroll));
    }
    return () => {
      cancelAnimationFrame(frame);
      cleanups.forEach((fn) => fn());
    };
  }, [refA, refB, key]);
}

// Close only when pressed outside the frame and released outside the frame (so dragging a text selection in an input out past the edge does not close it)
function useBackdropClose(ref) {
  const pressedOutside = useRef(false);
  const isOutside = (e) => {
    if (e.target !== ref.current) return false;
    const rect = ref.current.getBoundingClientRect();
    return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
  };
  return {
    onMouseDown: (e) => {
      pressedOutside.current = isOutside(e);
    },
    onClick: (e) => {
      if (pressedOutside.current && isOutside(e)) ref.current.close();
    },
  };
}

function CategorySelect({ categories, value, onChange }) {
  return (
    <select
      aria-label={t('feeds.category.title')}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
    >
      <option value="">{UNCATEGORIZED}</option>
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

function EditDialog({ target, categories, onClose, onSaved }) {
  const isFeed = target.type === 'feed';
  const ref = useRef(null);
  const [title, setTitle] = useState(isFeed ? target.feed.title : '');
  const [categoryId, setCategoryId] = useState(isFeed ? target.feed.category_id : null);
  const [name, setName] = useState(target.category?.name || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    ref.current.showModal();
  }, []);
  const backdropClose = useBackdropClose(ref);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isFeed) await api.updateFeed(target.feed.id, { title, category_id: categoryId });
      else if (target.type === 'new-category') await api.addCategory(name);
      else if (name.trim() !== target.category.name) await api.renameCategory(target.category.id, name);
      await onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const heading = isFeed ? t('feeds.edit.title') : target.type === 'new-category' ? t('feeds.category.add') : t('feeds.category.rename_title');

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} {...backdropClose}>
      <form onSubmit={submit}>
        <h2>{heading}</h2>
        {isFeed ? (
          <>
            <label>
              {t('feeds.edit.feed_title')}
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </label>
            <label>
              {t('feeds.category.title')}
              <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
            </label>
          </>
        ) : (
          <label>
            {t('feeds.category.name')}
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
          </label>
        )}
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="link" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function ReaderDialog({ article, me, onClose, onLoaded, onBookmark }) {
  const ref = useRef(null);
  const [doc, setDoc] = useState(article);
  const [error, setError] = useState(null);
  const [translateError, setTranslateError] = useState(null);
  const originalPane = useRef(null);
  const translationPane = useRef(null);
  // The state is shared with the preview (the preview side also reverts it)
  const shownTarget = `article-${article.id}`;
  const originalOnly = useOriginalOnly(shownTarget);
  const [originalSize, translationSize] = splitStyles(useSplitRatio());
  useSyncedScroll(originalPane, translationPane, `${doc.same_language}-${Boolean(error)}-${originalOnly}`);
  const [summary, toggleSummary] = useSummary(article.summary, async () => {
    const data = await api.summarize(article.id);
    onLoaded({ id: article.id, summary: data.article.summary });
    return data.article.summary;
  });

  useEffect(() => {
    ref.current.showModal();
  }, []);
  const backdropClose = useBackdropClose(ref);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let current = article;
      try {
        if (!current.full_html) current = (await api.fullText(article.id)).article;
        if (cancelled) return;
        setDoc(current);
        onLoaded(current);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id]);

  const language = useLanguage();
  const needsTranslation = Boolean(doc.full_html && !doc.same_language && !doc.translated_full_html && !originalOnly);
  useEffect(() => {
    if (!needsTranslation) return;
    let cancelled = false;
    setTranslateError(null);
    api
      .translate(article.id, true)
      .then((data) => {
        if (cancelled) return;
        setDoc(data.article);
        onLoaded(data.article);
      })
      .catch((err) => {
        if (!cancelled) setTranslateError(err.message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id, needsTranslation]);

  return (
    <dialog ref={ref} className="reader" onClose={onClose} {...backdropClose}>
      <header className="reader-head">
        <span className="reader-actions">
          {article.url && (
            <a className="open-reader" href={article.url} target="_blank" rel="noopener noreferrer" title={t('articles.open_original')} aria-label={t('articles.open_original')}>
              <ExternalIcon />
            </a>
          )}
          {article.url && <CopyUrlButton url={article.url} />}
          <SummaryButton open={summary.open} onClick={toggleSummary} />
          <ChatButton />
          {!error && <OriginalOnlyToggle value={originalOnly} target={shownTarget} />}
          <button
            className={`open-reader ${article.bookmarked_at ? 'bookmarked' : ''}`}
            title={article.bookmarked_at ? t('bookmarks.remove') : t('bookmarks.add')}
            aria-label={article.bookmarked_at ? t('bookmarks.remove') : t('bookmarks.add')}
            aria-pressed={Boolean(article.bookmarked_at)}
            onClick={() => onBookmark(article, !article.bookmarked_at)}
          >
            <BookmarkIcon />
          </button>
          <button className="reader-close" aria-label={t('common.close')} onClick={onClose}>
            ×
          </button>
        </span>
      </header>

      <div className="pane" ref={originalPane} style={originalSize}>
        <article>
          <h1>{doc.title}</h1>
          <p className="article-meta">{doc.feed_title}</p>
          <SummarySection state={summary} />
          {doc.full_html && <div className="content" dangerouslySetInnerHTML={{ __html: doc.full_html }} />}
          {!doc.full_html && !error && <p className="hint">{t('reader.fetching')}</p>}
          {error && doc.content_html && <p className="hint">{t('reader.fallback_notice', { reason: error })}</p>}
          {error && doc.content_html && <div className="content" dangerouslySetInnerHTML={{ __html: doc.content_html }} />}
          {error && !doc.content_html && (
            <p className="dialog-error">
              {error} {article.url && t('reader.open_original_hint')}
            </p>
          )}
        </article>
      </div>

      {!doc.same_language && !error && !originalOnly && <PaneDivider />}
      {!doc.same_language && !error && !originalOnly && (
        <div className="pane translation" lang={language.code} ref={translationPane} style={translationSize}>
          <TranslationPaneClose />
          <article>
            <p className="pane-label">{t('translation.pane_label', { language: language.name })}</p>
            {doc.translated_title && <h1>{doc.translated_title}</h1>}
            {doc.translated_full_html && (
              <CutNotice show={Boolean(doc.translated_full_cut)}>
                <div className="content" dangerouslySetInnerHTML={{ __html: doc.translated_full_html }} />
              </CutNotice>
            )}
            {translateError && <p className="dialog-error">{translateError}</p>}
            {!doc.translated_full_html && !translateError && <p className="hint"><Spinner />{t('translation.loading')}</p>}
          </article>
        </div>
      )}
      <ChatPanel article={article} me={me} />
    </dialog>
  );
}

const CHAT_MAX_QUESTION_CHARS = 2000;
const chatListeners = new Set();
let chatOpen = false;
let focusChat = false;
const chatStore = {
  subscribe(listener) {
    chatListeners.add(listener);
    return () => chatListeners.delete(listener);
  },
  get: () => chatOpen,
  set(value) {
    chatOpen = value;
    focusChat = value;
    chatListeners.forEach((listener) => listener());
  },
};
const useChatOpen = () => useSyncExternalStore(chatStore.subscribe, chatStore.get);

const CHAT_FOLLOW_PX = 40;
const CHAT_MOVE_STEP_PX = 24;
const CHAT_FIXED_QUERY = '(max-width: 720px)';
const chatOffsetListeners = new Set();
let chatOffset = { x: 0, y: 0 };
const chatOffsetStore = {
  subscribe(listener) {
    chatOffsetListeners.add(listener);
    return () => chatOffsetListeners.delete(listener);
  },
  get: () => chatOffset,
  set(value) {
    if (value.x === chatOffset.x && value.y === chatOffset.y) return;
    chatOffset = value;
    chatOffsetListeners.forEach((listener) => listener());
  },
};

// The panel is moved by an offset from its place at the bottom right, kept inside the screen (inside the dialog when it is in one)
function useChatMove(panel) {
  const offset = useSyncExternalStore(chatOffsetStore.subscribe, chatOffsetStore.get);
  const drag = useRef(null);
  const fixed = () => window.matchMedia(CHAT_FIXED_QUERY).matches;
  const baseRect = () => {
    const rect = panel.current.getBoundingClientRect();
    const { x, y } = chatOffsetStore.get();
    return { left: rect.left - x, right: rect.right - x, top: rect.top - y, bottom: rect.bottom - y };
  };
  const moveTo = (base, x, y) => {
    const bounds = panel.current.closest('dialog')?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    chatOffsetStore.set({
      x: Math.round(Math.max(Math.min(x, bounds.right - base.right), bounds.left - base.left)),
      y: Math.round(Math.max(Math.min(y, bounds.bottom - base.bottom), bounds.top - base.top)),
    });
  };

  useLayoutEffect(() => {
    const fit = () => {
      const { x, y } = chatOffsetStore.get();
      if (!fixed() && panel.current.offsetWidth) moveTo(baseRect(), x, y);
    };
    // The dialog is shown only after this effect, and the panel has no size until then
    const observer = new ResizeObserver(() => !drag.current && fit());
    observer.observe(panel.current);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onHandle = (e) => !e.target.closest('button') && !fixed();
  return {
    style: { transform: `translate(${offset.x}px, ${offset.y}px)` },
    handle: {
      tabIndex: 0,
      title: t('chat.move'),
      'aria-label': t('chat.move'),
      onPointerDown: (e) => {
        if (e.button !== 0 || !onHandle(e)) return;
        drag.current = { base: baseRect(), from: chatOffsetStore.get(), x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e) => {
        const d = drag.current;
        if (d) moveTo(d.base, d.from.x + e.clientX - d.x, d.from.y + e.clientY - d.y);
      },
      onPointerUp: () => {
        drag.current = null;
      },
      onPointerCancel: () => {
        drag.current = null;
      },
      onDoubleClick: (e) => {
        if (onHandle(e)) chatOffsetStore.set({ x: 0, y: 0 });
      },
      onKeyDown: (e) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!step || e.target !== e.currentTarget || fixed()) return;
        e.preventDefault();
        const { x, y } = chatOffsetStore.get();
        moveTo(baseRect(), x + step[0] * CHAT_MOVE_STEP_PX, y + step[1] * CHAT_MOVE_STEP_PX);
      },
    },
  };
}

function ChatButton() {
  const language = useLanguage();
  const open = useChatOpen();
  if (!language.canSummarize) return null;
  const label = open ? t('chat.close') : t('chat.open');
  return (
    <button className={`open-reader ${open ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={open} onClick={() => chatStore.set(!open)}>
      <ChatIcon />
    </button>
  );
}

function ChatPanel({ article, me }) {
  const language = useLanguage();
  const open = useChatOpen();
  if (!open || !language.canSummarize) return null;
  return <ChatBox key={article.id} article={article} me={me} />;
}

function ChatMessage({ role, me, status = false, children }) {
  const user = role === 'user';
  return (
    <div className={`chat-row ${user ? 'user' : 'assistant'}`}>
      {user ? me && <AccountPhoto me={me} /> : <span className="chat-avatar"><BrandMark /></span>}
      <p className={status ? 'chat-status' : `chat-message ${user ? 'user' : 'assistant'}`}>{children}</p>
    </div>
  );
}

// Kept outside the panel, because it is mounted anew in the preview, in the dialog and for each article while an answer is being written
const EMPTY_CHAT = { messages: null, pending: null, error: null, draft: '', answers: 0 };
const chats = new Map();
const chatsListeners = new Set();
const chatsStore = {
  subscribe(listener) {
    chatsListeners.add(listener);
    return () => chatsListeners.delete(listener);
  },
  get: (id) => chats.get(id) ?? EMPTY_CHAT,
  update(id, change) {
    const current = chatsStore.get(id);
    chats.set(id, { ...current, ...(typeof change === 'function' ? change(current) : change) });
    chatsListeners.forEach((listener) => listener());
  },
};

async function sendChat(id) {
  const { draft, pending, messages } = chatsStore.get(id);
  const question = draft.trim();
  if (!question || pending || !messages) return;
  chatsStore.update(id, { error: null, draft: '', pending: { question, text: '' } });
  try {
    const saved = await api.askChat(id, question, (delta) =>
      chatsStore.update(id, (chat) => ({ pending: { ...chat.pending, text: chat.pending.text + delta } })),
    );
    chatsStore.update(id, (chat) => ({ messages: saved, pending: null, answers: chat.answers + 1 }));
  } catch (err) {
    chatsStore.update(id, (chat) => ({ error: err.message, pending: null, draft: chat.draft || question }));
  }
}

function ChatBox({ article, me }) {
  const { messages, pending, error, draft } = useSyncExternalStore(chatsStore.subscribe, () => chatsStore.get(article.id));
  const [loadError, setLoadError] = useState(null);
  const log = useRef(null);
  const input = useRef(null);
  const panel = useRef(null);
  const move = useChatMove(panel);

  useEffect(() => {
    let cancelled = false;
    const { answers } = chatsStore.get(article.id);
    api
      .chat(article.id)
      .then((data) => {
        // An answer that arrived meanwhile is newer than this response
        if (chatsStore.get(article.id).answers === answers) chatsStore.update(article.id, { messages: data.messages });
      })
      .catch((err) => {
        if (cancelled) return;
        chatsStore.update(article.id, (chat) => ({ messages: chat.messages ?? [] }));
        setLoadError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [article.id]);

  useEffect(() => {
    // Only when the panel was just opened: on a move to another article the focus would take the keys of the shortcuts
    if (focusChat) input.current.focus();
    focusChat = false;
  }, []);

  // The log follows the answer only while its end is in view, so that the start can be read meanwhile
  const follow = useRef(true);
  const onScroll = (e) => {
    const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
    follow.current = scrollHeight - scrollTop - clientHeight < CHAT_FOLLOW_PX;
  };

  useEffect(() => {
    if (follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, pending, error, loadError]);

  const send = () => {
    follow.current = true;
    setLoadError(null);
    sendChat(article.id);
  };

  return (
    <aside className="chat" ref={panel} style={move.style} aria-label={t('chat.title')}>
      <header className="chat-head" {...move.handle}>
        <strong>{t('chat.title')}</strong>
        <button className="reader-close" aria-label={t('chat.close')} onClick={() => chatStore.set(false)}>
          ×
        </button>
      </header>
      <div className="chat-log" ref={log} onScroll={onScroll} aria-live="polite">
        <ChatMessage role="assistant">{t('chat.greeting', { title: article.title })}</ChatMessage>
        {!messages && <p className="chat-status"><Spinner />{t('common.loading')}</p>}
        {messages?.map((m) => (
          <ChatMessage key={m.id} role={m.role} me={me}>{m.content}</ChatMessage>
        ))}
        {pending && <ChatMessage role="user" me={me}>{pending.question}</ChatMessage>}
        {pending && (
          <ChatMessage role="assistant" status={!pending.text}>
            {pending.text || <><Spinner />{t('chat.answering')}</>}
          </ChatMessage>
        )}
        {(error || loadError) && <p className="dialog-error">{error || loadError}</p>}
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          ref={input}
          rows={2}
          maxLength={CHAT_MAX_QUESTION_CHARS}
          aria-label={t('chat.question')}
          placeholder={t('chat.placeholder')}
          value={draft}
          onChange={(e) => chatsStore.update(article.id, { draft: e.target.value })}
          onKeyDown={(e) => {
            // Enter also confirms a conversion in an input method, and that must not send. Safari marks it with keyCode 229 only
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            send();
          }}
        />
        <button type="submit" className="primary" disabled={!draft.trim() || Boolean(pending) || !messages}>
          {t('chat.send')}
        </button>
      </form>
    </aside>
  );
}

function useSummary(initial, load) {
  const [state, setState] = useState({ open: false, loading: false, error: null, text: initial || null });
  const toggle = async () => {
    if (state.open) return setState((s) => ({ ...s, open: false, error: null }));
    if (state.text || state.loading) return setState((s) => ({ ...s, open: true }));
    setState((s) => ({ ...s, open: true, loading: true, error: null }));
    try {
      const text = await load();
      setState((s) => ({ ...s, loading: false, text }));
    } catch (err) {
      setState((s) => ({ ...s, loading: false, error: err.message }));
    }
  };
  return [state, toggle];
}

function SummaryButton({ open, onClick }) {
  const language = useLanguage();
  const label = open ? t('summary.close') : t('summary.summarize_in', { language: language.name });
  if (!language.canSummarize) return null;
  return (
    <button className={`open-reader ${open ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={open} onClick={onClick}>
      <SummaryIcon />
    </button>
  );
}

function SummarySection({ state }) {
  const language = useLanguage();
  if (!state.open) return null;
  return (
    <section className="summary" lang={language.code} aria-live="polite">
      <p className="summary-label">{t('summary.label')}</p>
      {state.text && <p className="summary-text">{state.text}</p>}
      {state.loading && <p className="hint"><Spinner />{t('summary.loading')}</p>}
      {state.error && <p className="dialog-error">{state.error}</p>}
    </section>
  );
}

const COPIED_MS = 1500;
function CopyUrlButton({ url }) {
  const [state, setState] = useState('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);
  if (!url) return null;
  const label = state === 'copied' ? t('articles.url_copied') : state === 'failed' ? t('articles.copy_failed') : t('articles.copy_url');
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => setState('copied'),
      () => setState('failed'),
    );
  return (
    <button className={`open-reader ${state === 'copied' ? 'active' : ''}`} title={label} aria-label={label} onClick={copy}>
      {state === 'copied' ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

const HOME_PAGE_SIZE = 24;

function TileView({ title, note, tools, lead, data, empty, resetKey, onOpenArticle, onMenu }) {
  const [opened, setOpened] = useState(() => new Set());

  const tiles = data?.articles ?? [];

  const [shown, setShown] = useState(HOME_PAGE_SIZE);
  const bodyRef = useRef(null);
  const moreRef = useRef(null);
  const hasMore = shown < tiles.length;
  useEffect(() => {
    // When refetched in the background on the same screen (only data changes), keep the reading position
    setShown(HOME_PAGE_SIZE);
    bodyRef.current?.scrollTo(0, 0);
  }, [resetKey]);
  useEffect(() => {
    if (!hasMore || !moreRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setShown((n) => n + HOME_PAGE_SIZE),
      { root: bodyRef.current, rootMargin: '600px' },
    );
    observer.observe(moreRef.current);
    return () => observer.disconnect();
    // If the end is still visible after adding, keep loading
  }, [hasMore, shown]);

  return (
    <section className="page home">
      <header className="list-head">
        <button className="menu" aria-label={t('nav.open_menu')} onClick={onMenu}>
          ☰
        </button>
        <h1>
          {title}
          {note && <small>{note}</small>}
        </h1>
        {tools}
      </header>

      <div className="home-body" ref={bodyRef}>
        {!data && <p className="empty">{t('common.loading')}</p>}
        {lead}
        {data && !tiles.length && empty && (typeof empty === 'string' ? <p className="empty">{empty}</p> : empty)}
        <div className="tiles">
          {tiles.slice(0, shown).map((item) => (
            <button
              key={item.id}
              className={`tile ${item.read_at || opened.has(item.id) ? 'read' : ''}`}
              onClick={() => {
                setOpened((ids) => new Set(ids).add(item.id));
                onOpenArticle(item);
              }}
            >
              {item.image_url && (
                <img className="tile-image" src={item.image_url} alt="" loading="lazy" onError={(e) => e.currentTarget.remove()} />
              )}
              <span className="tile-title">{item.title}</span>
              {!item.image_url && <span className="tile-text">{item.snippet}</span>}
              <span className="tile-meta">
                <span className="tile-source">{item.feed_title}</span>
                <span>{timeAgo(item.published_at)}</span>
              </span>
            </button>
          ))}
        </div>
        {hasMore && (
          <p className="tiles-more" ref={moreRef}>
            {t('common.loading')}
          </p>
        )}
      </div>
    </section>
  );
}

function HomeView({ view, onView, feedCount, onAddFeed, onImported, ...props }) {
  const language = useLanguage();
  const recommended = view === 'recommended';
  const tools = (language.canSummarize || recommended) && (
    <div className="view-switch" role="group" aria-label={t('home.view.aria')}>
      <button aria-pressed={!recommended} onClick={() => onView(null)}>
        {t('home.view.newest')}
      </button>
      <button aria-pressed={recommended} onClick={() => onView('recommended')}>
        {t('home.view.recommended')}
      </button>
    </div>
  );
  if (recommended) return <RecommendedArticles {...props} tools={tools} />;
  return <NewestArticles {...props} tools={tools} feedCount={feedCount} start={<HomeStart onAddFeed={onAddFeed} onImported={onImported} onError={props.onError} />} />;
}

function HomeStart({ onAddFeed, onImported, onError }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const importFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || busy) return;
    setBusy(true);
    try {
      await onImported(await api.importOpml(await file.text()));
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="home-start">
      <p>{t('home.start.hint')}</p>
      <div className="home-start-actions">
        <button className="primary" onClick={onAddFeed}>
          {t('feeds.add.button')}
        </button>
        <button className="link" disabled={busy} onClick={() => fileRef.current.click()}>
          {t('feeds.add.import_opml')}
        </button>
        <input ref={fileRef} type="file" accept=".opml,.xml,text/xml" hidden onChange={importFile} />
      </div>
    </div>
  );
}

const HOME_FETCHING_POLL_MS = 3000;

function NewestArticles({ refreshing, onError, feedCount, start, ...view }) {
  const [data, setData] = useState(null);
  const hasArticles = useRef(false);

  useEffect(() => {
    // Tiles being read are not replaced while feeds are fetched; with none on the screen there is nothing to disturb
    if (refreshing && hasArticles.current) return;
    let cancelled = false;
    const load = () =>
      api
        .home()
        .then((d) => {
          if (cancelled) return;
          hasArticles.current = d.articles.length > 0;
          setData(d);
        })
        .catch(onError);
    load();
    const timer = refreshing ? setInterval(() => hasArticles.current || load(), HOME_FETCHING_POLL_MS) : null;
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refreshing, onError, feedCount]);

  const empty = feedCount === 0 ? start : refreshing ? t('articles.fetching') : t('home.empty');
  return <TileView {...view} title={t('nav.home')} data={feedCount === null ? null : data} empty={empty} />;
}

function RecommendedArticles({ refreshing, onError, ...view }) {
  const language = useLanguage();
  const { data, busy, find } = useRecommendations(api.recommendedArticles, api.findRecommendedArticles, refreshing, onError);
  if (!language.canSummarize) {
    return <TileView {...view} title={t('nav.home')} data={{ articles: [] }} empty={t('home.recommended.no_model')} />;
  }
  const enough = data && data.opened >= data.min_opened;
  const status = !data
    ? null
    : !enough
      ? t('recommendations.too_few', { n: data.opened, min: data.min_opened })
      : data.available
        ? t('home.recommended.candidates', { n: data.available, days: data.days })
        : t('home.recommended.no_new', { days: data.days });
  const lead = data && (
    <div className="home-lead">
      {!data.at && <p className="hint settings-note">{t('home.recommended.hint')}</p>}
      <div className="recommend-actions">
        <button className="primary" disabled={busy || !enough || !data.available} onClick={find}>
          {busy && <Spinner />}
          {busy ? t('home.recommended.finding') : data.at ? t('home.recommended.find_again') : t('home.recommended.find')}
        </button>
        <span className="hint">{status}</span>
        {data.at && <span className="hint home-lead-time">{t('home.recommended.made_at', { time: dateTime(data.at) })}</span>}
      </div>
    </div>
  );
  return <TileView {...view} title={t('nav.home')} data={data} lead={lead} empty={data?.at ? t('home.recommended.empty') : null} resetKey={data?.at} />;
}

function SearchForm({ query, onSearch }) {
  const [text, setText] = useState(query);
  useEffect(() => setText(query), [query]);
  return (
    <form
      className="search-form"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSearch(text.trim());
      }}
    >
      <input type="search" aria-label={t('search.aria')} placeholder={t('search.placeholder')} value={text} onChange={(e) => setText(e.target.value)} />
    </form>
  );
}

function SearchView({ query, onError, ...view }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    api
      .search(query)
      .then((d) => cancelled || setData(d))
      .catch(onError);
    return () => {
      cancelled = true;
    };
  }, [query, onError]);

  const total = data ? data.articles.length : null;
  return (
    <TileView
      {...view}
      title={t('search.results_title', { query })}
      note={total != null && t('common.count', { n: total })}
      data={data}
      resetKey={query}
      empty={t('search.empty')}
    />
  );
}

const usd = (value) =>
  value == null ? '—' : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 1 ? 4 : 2 })}`;
const count = (value) => (value ?? 0).toLocaleString(locale);

const monthLabel = (month) => new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString(locale, { year: 'numeric', month: 'long' });

const RECOMMENDATION_POLL_MS = 3000;

function useRecommendations(load, search, reloadKey, onError) {
  const [data, setData] = useState(null);
  const [finding, setFinding] = useState(false);
  const findingRef = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  useEffect(() => {
    load().then((d) => shown.current && setData(d)).catch(onError);
  }, [load, reloadKey, onError]);

  // A search started before this screen was opened again is still running on the server. Wait for it without starting another (each one is billed)
  const running = Boolean(data?.running) && !finding;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => load().then((d) => shown.current && setData(d)).catch(() => {}), RECOMMENDATION_POLL_MS);
    return () => clearInterval(timer);
  }, [load, running]);

  const find = async () => {
    if (findingRef.current) return;
    findingRef.current = true;
    setFinding(true);
    try {
      const d = await search();
      if (shown.current) setData(d);
    } catch (err) {
      onError(err);
    } finally {
      findingRef.current = false;
      if (shown.current) setFinding(false);
    }
  };

  return { data, busy: finding || running, find };
}

function SampleThumbnail({ url }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) return <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />;
  return (
    <span className="recommend-noimage">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 16l5-5 4 4 3-3 6 6M4 4l16 16" />
      </svg>
      {url ? t('recommendations.image_failed') : t('recommendations.no_image')}
    </span>
  );
}

function RecommendationsView({ feeds, onAdd, onMenu, onError }) {
  const language = useLanguage();
  // Reload when a feed is added or deleted, so that "Added" follows the feed list
  const { data, busy, find } = useRecommendations(api.recommendations, api.findRecommendations, feeds.length, onError);
  const enough = data && data.opened >= data.min_opened;

  return (
    <section className="page recommendations">
      <header className="list-head">
        <button className="menu" aria-label={t('nav.open_menu')} onClick={onMenu}>
          ☰
        </button>
        <h1>{t('recommendations.title')}</h1>
      </header>
      <div className="page-body">
        <p className="hint settings-note">{t('recommendations.hint')}</p>
        {!data ? (
          <p className="empty">{t('common.loading')}</p>
        ) : !language.canSummarize ? (
          <p className="dialog-error settings-note">{t('recommendations.no_model')}</p>
        ) : (
          <>
            <div className="recommend-actions">
              <button className="primary" disabled={busy || !enough} onClick={find}>
                {busy && <Spinner />}
                {busy ? t('recommendations.finding') : data.at ? t('recommendations.find_again') : t('recommendations.find')}
              </button>
              <span className="hint">
                {enough ? t('recommendations.opened', { n: data.opened }) : t('recommendations.too_few', { n: data.opened, min: data.min_opened })}
              </span>
              {data.at && <span className="hint home-lead-time">{t('recommendations.made_at', { time: dateTime(data.at) })}</span>}
            </div>
            {data.at && !data.feeds.length && <p className="empty">{t('recommendations.none', { n: data.candidates })}</p>}
            {data.feeds.length > 0 && (
              <div className="settings-group">
                {data.feeds.map((feed) => (
                  <div key={feed.url} className="recommend-feed">
                  <div className="settings-row">
                    <Favicon feed={feed} />
                    <span className="settings-label">
                      {feed.site_url ? (
                        <a href={feed.site_url} target="_blank" rel="noopener noreferrer">
                          {feed.title}
                        </a>
                      ) : (
                        <span>{feed.title}</span>
                      )}
                      <small>{feed.url}</small>
                      {feed.reason && <small className="recommend-reason">{feed.reason}</small>}
                    </span>
                    {feed.subscribed ? (
                      <span className="hint recommend-added">{t('recommendations.added')}</span>
                    ) : (
                      <button className="link" aria-label={t('recommendations.add_aria', { title: feed.title })} onClick={() => onAdd(feed.url)}>
                        {t('recommendations.add')}
                      </button>
                    )}
                  </div>
                  {feed.articles?.length > 0 && (
                    <ul className="recommend-samples" aria-label={t('recommendations.samples_aria', { title: feed.title })}>
                      {feed.articles.map((sample, index) => {
                        const content = (
                          <>
                            <SampleThumbnail url={sample.image_url} />
                            <span className="recommend-sample-title">{sample.title}</span>
                            {sample.published_at && <span className="recommend-sample-date">{timeAgo(sample.published_at)}</span>}
                          </>
                        );
                        return (
                          <li key={index}>
                            {sample.url ? (
                              <a href={sample.url} target="_blank" rel="noopener noreferrer">
                                {content}
                              </a>
                            ) : (
                              <div>{content}</div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function AnalyticsView({ tab, onTab, onMenu, onError }) {
  return (
    <section className="page analytics">
      <header className="list-head">
        <button className="menu" aria-label={t('nav.open_menu')} onClick={onMenu}>
          ☰
        </button>
        <h1>{t('analytics.title')}</h1>
      </header>

      <div className="tabs" role="tablist">
        {[
          ['feeds', t('analytics.feeds.title')],
          ['translate', t('analytics.translation.title')],
          ['summary', t('analytics.summary.title')],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="page-body" role="tabpanel">
        {tab === 'feeds' ? (
          <FeedStatus onError={onError} />
        ) : tab === 'summary' ? (
          <SummaryUsage onError={onError} />
        ) : (
          <TranslateUsage onError={onError} />
        )}
      </div>
    </section>
  );
}

const dateTime = (ts) => new Date(ts).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });

function FeedStatus({ onError }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    api.feedStatus().then(setData).catch(onError);
  }, [onError]);

  if (!data) return <p className="empty">{t('common.loading')}</p>;
  const feeds = data.feeds;
  const failed = feeds.filter((f) => f.last_error);
  const lastFetched = Math.max(0, ...feeds.map((f) => f.last_fetched_at || 0));

  return (
    <>
      <div className="stats">
        <div className="stat">
          <span>{t('analytics.feeds.title')}</span>
          <strong>{t('common.count', { n: count(feeds.length) })}</strong>
        </div>
        <div className="stat">
          <span>{t('analytics.feeds.failures')}</span>
          <strong className={failed.length ? 'stat-error' : ''}>{t('common.count', { n: count(failed.length) })}</strong>
        </div>
        <div className="stat">
          <span>{t('analytics.feeds.last_fetch')}</span>
          <strong>{lastFetched ? timeAgo(lastFetched) : t('analytics.feeds.not_fetched')}</strong>
        </div>
      </div>
      <p className="hint">
        {t('analytics.feeds.hint', { n: data.interval_minutes, now: data.refreshing ? t('analytics.feeds.fetching_now') : '' })}
      </p>

      <h2>{t('analytics.feeds.status_title')}</h2>
      {!feeds.length && <p className="empty">{t('feeds.empty')}</p>}
      {feeds.length > 0 && (
        <table className="usage feed-status">
          <thead>
            <tr>
              <th>{t('analytics.feeds.title')}</th>
              <th>{t('analytics.feeds.status')}</th>
              <th>{t('analytics.feeds.last_fetch')}</th>
              <th>{t('analytics.feeds.latest_article')}</th>
              <th className="num">{t('analytics.feeds.last_7_days')}</th>
              <th className="num">{t('analytics.feeds.articles')}</th>
            </tr>
          </thead>
          <tbody>
            {feeds.map((f) => (
              <tr key={f.id}>
                <td>
                  {f.title || f.url}
                  <small>{f.category || UNCATEGORIZED}</small>
                </td>
                <td className="status">
                  {f.last_error ? (
                    <span className="status-error">{t('analytics.feeds.failed', { error: f.last_error })}</span>
                  ) : f.last_fetched_at ? (
                    t('analytics.feeds.ok')
                  ) : (
                    t('analytics.feeds.not_fetched')
                  )}
                </td>
                <td>{f.last_fetched_at ? dateTime(f.last_fetched_at) : '—'}</td>
                <td>{f.latest_article_at ? dateTime(f.latest_article_at) : '—'}</td>
                <td className="num">{t('common.count', { n: count(f.recent_articles) })}</td>
                <td className="num">{t('common.count', { n: count(f.articles) })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="hint">{t('analytics.feeds.sort_note')}</p>
    </>
  );
}

const SOURCE_LABELS = { article: t('analytics.translation.source_article'), x: t('analytics.translation.source_x'), test: t('analytics.translation.source_test') };

function TranslateUsage({ onError }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    api.translateUsage().then(setData).catch(onError);
  }, [onError]);

  if (!data) return <p className="empty">{t('common.loading')}</p>;
  const months = data.months;
  const current = months.find((m) => m.month === selected) || months[0];
  const max = Math.max(1, ...months.map((m) => m.chars));

  return (
    <>
      {current && (
        <div className="stats">
          <div className="stat">
            <span>{t('analytics.translation.month_total', { month: monthLabel(current.month) })}</span>
            <strong>{t('analytics.translation.chars', { n: count(current.chars) })}</strong>
          </div>
          <div className="stat">
            <span>{t('analytics.est_cost')}</span>
            <strong>{usd(current.cost)}</strong>
          </div>
          <div className="stat">
            <span>{t('analytics.translation.count')}</span>
            <strong>{t('common.times', { n: count(current.translations) })}</strong>
          </div>
        </div>
      )}
      <p className="hint">
        {t('analytics.translation.cost_note', {
          model: data.prices.llm.model === NONE ? t('analytics.translation.no_model') : data.prices.llm.model,
          input: usd(data.prices.llm.input),
          output: usd(data.prices.llm.output),
          google: usd(data.prices.google.per_million),
          deepl: usd(data.prices.deepl.per_million),
        })}
        {months.some((m) => m.engines?.some((e) => e.engine === 'amazon')) &&
          t('analytics.translation.amazon_cost_note', {
            amazon: usd(data.prices.amazon.per_million),
            detect: usd(data.prices.amazon.detect_per_unit),
          })}
      </p>

      <h2>{t('analytics.usage_by_month')}</h2>
      {!months.length && <p className="empty">{t('analytics.translation.empty')}</p>}
      {months.length > 0 && (
        <table className="usage">
          <thead>
            <tr>
              <th>{t('analytics.month')}</th>
              <th className="num">{t('analytics.translation.characters')}</th>
              <th className="num">{t('analytics.est_cost')}</th>
              <th className="num">{t('analytics.translation.count_column')}</th>
              <th className="num">{t('analytics.translation.requests')}</th>
              <th aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className={m.month === current.month ? 'active' : ''} onClick={() => setSelected(m.month)}>
                <td>
                  <button className="link" onClick={() => setSelected(m.month)}>
                    {monthLabel(m.month)}
                  </button>
                </td>
                <td className="num">{t('analytics.translation.chars', { n: count(m.chars) })}</td>
                <td className="num">{usd(m.cost)}</td>
                <td className="num">{t('common.times', { n: count(m.translations) })}</td>
                <td className="num">{t('common.times', { n: count(m.requests) })}</td>
                <td className="bar-cell" aria-hidden="true">
                  <span className="bar" style={{ width: `${(m.chars / max) * 100}%` }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="hint">{t('analytics.translation.period_note')}</p>

      {current && (
        <>
          <h2>{t('analytics.translation.by_type', { month: monthLabel(current.month) })}</h2>
          <table className="usage">
            <thead>
              <tr>
                <th>{t('analytics.translation.type')}</th>
                <th className="num">{t('analytics.translation.count_column')}</th>
                <th className="num">{t('analytics.translation.characters')}</th>
                <th className="num">{t('analytics.est_cost')}</th>
              </tr>
            </thead>
            <tbody>
              {current.sources.map((s) => (
                <tr key={s.source}>
                  <td>{SOURCE_LABELS[s.source] || s.source}</td>
                  <td className="num">{t('common.times', { n: count(s.translations) })}</td>
                  <td className="num">{t('analytics.translation.chars', { n: count(s.chars) })}</td>
                  <td className="num">{usd(s.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2>{t('analytics.translation.by_engine', { month: monthLabel(current.month) })}</h2>
          <table className="usage">
            <thead>
              <tr>
                <th>{t('settings.engine.title')}</th>
                <th className="num">{t('analytics.translation.count_column')}</th>
                <th className="num">{t('analytics.translation.characters')}</th>
                <th className="num">{t('analytics.est_cost')}</th>
              </tr>
            </thead>
            <tbody>
              {current.engines.map((e) => (
                <tr key={e.engine}>
                  <td>{e.name}</td>
                  <td className="num">{t('common.times', { n: count(e.translations) })}</td>
                  <td className="num">{t('analytics.translation.chars', { n: count(e.chars) })}</td>
                  <td className="num">{usd(e.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>{t('analytics.translation.history')}</h2>
      {!data.calls.length && <p className="empty">{t('analytics.empty')}</p>}
      {data.calls.length > 0 && (
        <table className="usage">
          <thead>
            <tr>
              <th>{t('analytics.time')}</th>
              <th>{t('analytics.translation.type')}</th>
              <th>{t('analytics.item')}</th>
              <th className="num">{t('analytics.translation.characters')}</th>
              <th className="num">{t('analytics.est_cost')}</th>
            </tr>
          </thead>
          <tbody>
            {data.calls.map((c) => (
              <tr key={c.id}>
                <td className="nowrap">{dateTime(c.at)}</td>
                <td>
                  {SOURCE_LABELS[c.source] || c.source}{t('common.separator')}{c.part === 'title' ? t('analytics.translation.part_title') : t('analytics.translation.part_body')}
                  <small className="usage-sub">{c.engine_name}</small>
                </td>
                <td>
                  {c.label}
                  {c.error && <span className="failed">{t('analytics.failed')}</span>}
                  {c.error && <small className="failed-reason">{c.error}</small>}
                </td>
                <td className="num">{t('analytics.translation.chars', { n: count(c.chars) })}</td>
                <td className="num">{usd(c.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const callKinds = {
  summary: () => t('analytics.summary.kind_summary'),
  recommend: () => t('analytics.summary.kind_recommend'),
  recommend_articles: () => t('analytics.summary.kind_recommend_articles'),
  chat: () => t('analytics.summary.kind_chat'),
};

function SummaryUsage({ onError }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    api.summaryUsage().then(setData).catch(onError);
  }, [onError]);

  if (!data) return <p className="empty">{t('common.loading')}</p>;
  const current = data.months[0];

  return (
    <>
      {current && (
        <div className="stats">
          <div className="stat">
            <span>{t('analytics.summary.month_total', { month: monthLabel(current.month) })}</span>
            <strong>{t('common.times', { n: count(current.summaries) })}</strong>
          </div>
          <div className="stat">
            <span>{t('analytics.est_cost')}</span>
            <strong>{usd(current.cost)}</strong>
          </div>
        </div>
      )}

      <h2>{t('analytics.usage_by_month')}</h2>
      {!data.months.length && <p className="empty">{t('analytics.empty')}</p>}
      {data.months.length > 0 && (
        <table className="usage">
          <thead>
            <tr>
              <th>{t('analytics.month')}</th>
              <th className="num">{t('analytics.summary.count_column')}</th>
              <th className="num">{t('analytics.summary.recommend_column')}</th>
              <th className="num">{t('analytics.summary.recommend_articles_column')}</th>
              <th className="num">{t('analytics.summary.chat_column')}</th>
              <th className="num">{t('analytics.summary.input')}</th>
              <th className="num">{t('analytics.summary.output')}</th>
              <th className="num">{t('analytics.est_cost')}</th>
            </tr>
          </thead>
          <tbody>
            {data.months.map((m) => (
              <tr key={m.month}>
                <td>{monthLabel(m.month)}</td>
                <td className="num">{t('common.times', { n: count(m.summaries) })}</td>
                <td className="num">{t('common.times', { n: count(m.recommendations) })}</td>
                <td className="num">{t('common.times', { n: count(m.article_recommendations) })}</td>
                <td className="num">{t('common.times', { n: count(m.chats) })}</td>
                <td className="num">{count(m.input_tokens)}</td>
                <td className="num">{count(m.output_tokens)}</td>
                <td className="num">{usd(m.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="hint">
        {t('analytics.summary.cost_note', { input: usd(data.cost_per_million?.input), output: usd(data.cost_per_million?.output), model: data.model === NONE ? t('analytics.summary.no_model') : data.model })}
      </p>

      <h2>{t('analytics.summary.history')}</h2>
      {!data.calls.length && <p className="empty">{t('analytics.empty')}</p>}
      {data.calls.length > 0 && (
        <table className="usage">
          <thead>
            <tr>
              <th>{t('analytics.time')}</th>
              <th>{t('analytics.summary.kind_column')}</th>
              <th>{t('analytics.item')}</th>
              <th className="num">{t('analytics.summary.input')}</th>
              <th className="num">{t('analytics.summary.output')}</th>
              <th className="num">{t('analytics.est_cost')}</th>
            </tr>
          </thead>
          <tbody>
            {data.calls.map((c) => (
              <tr key={c.id}>
                <td className="nowrap">{dateTime(c.at)}</td>
                <td className="nowrap">{(callKinds[c.kind] ?? callKinds.summary)()}</td>
                <td className="wrap">
                  {c.label}
                  {c.error && <span className="failed">{t('analytics.failed')}</span>}
                  {c.error && <small className="failed-reason">{c.error}</small>}
                </td>
                <td className="num">{count(c.input_tokens)}</td>
                <td className="num">{count(c.output_tokens)}</td>
                <td className="num">{usd(c.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const STALE_MONTHS = 6;
function isStale(feed) {
  if (!feed.latest_article_at) return false;
  const limit = new Date();
  limit.setMonth(limit.getMonth() - STALE_MONTHS);
  return feed.latest_article_at < limit.getTime();
}

const byName = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name, locale, { numeric: true }));

function GeneralSettings({ onError }) {
  const [data, setData] = useState(null);
  const [saving, setSaving] = useState(false);
  const [provider, setProvider] = useState(null);
  const [tests, setTests] = useState({});
  const homeCategorySeq = useRef(0);
  const savedSummaries = useClearSaved('summaries', {
    confirm: t('settings.saved.summaries.confirm'),
    delete: t('settings.saved.summaries.delete'),
    deleted: (n) => t('settings.saved.summaries.deleted', { n }),
  });
  const savedChats = useClearSaved('chats', {
    confirm: t('settings.saved.chats.confirm'),
    delete: t('settings.saved.chats.delete'),
    deleted: (n) => t('settings.saved.chats.deleted', { n }),
  });
  const savedTranslations = useClearSaved('translations', {
    confirm: t('settings.saved.translations.confirm'),
    delete: t('settings.saved.translations.delete'),
    deleted: (n) => t('settings.saved.translations.deleted', { n }),
  });

  useEffect(() => {
    api.settings().then(setData).catch(onError);
  }, [onError]);

  if (!data) return <p className="empty">{t('common.loading')}</p>;

  const change = async (settings) => {
    setSaving(true);
    try {
      await api.saveSettings(settings);
      // For the translation language and display language, translations and text in the previous language remain unless the page is reloaded
      window.location.reload();
    } catch (err) {
      setSaving(false);
      onError(err);
    }
  };

  const changeTheme = async (theme) => {
    setSaving(true);
    try {
      setData(await api.saveSettings({ theme }));
      document.documentElement.dataset.theme = theme;
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };
  const themeNames = {
    system: t('settings.theme.system'),
    light: t('settings.theme.light'),
    dark: t('settings.theme.dark'),
    sky: t('settings.theme.sky'),
    violet: t('settings.theme.violet'),
    midnight: t('settings.theme.midnight'),
  };

  const changeHomeDays = async (days) => {
    setSaving(true);
    try {
      setData(await api.saveSettings({ home_days: days }));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const changeHomeCategory = async (id, shown) => {
    const seq = ++homeCategorySeq.current;
    const previous = data.home_categories;
    const next = previous.map((c) => (c.id === id ? { ...c, shown } : c));
    setData((current) => ({ ...current, home_categories: next }));
    try {
      const saved = await api.saveSettings({ home_hidden_categories: next.filter((c) => !c.shown).map((c) => c.id) });
      if (seq === homeCategorySeq.current) setData(saved);
    } catch (err) {
      if (seq === homeCategorySeq.current) setData((current) => ({ ...current, home_categories: previous }));
      onError(err);
    }
  };

  const changeRetention = async (days) => {
    setSaving(true);
    try {
      setData(await api.saveSettings({ article_retention_days: days }));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const current = data.llm_models.find((m) => m.id === data.llm_model);
  const shownProvider = provider ?? current?.provider ?? NONE;
  const providerModels = byName(data.llm_models.filter((m) => m.provider === shownProvider));
  const inProvider = providerModels.some((m) => m.id === data.llm_model);
  const vendors = [...new Map(providerModels.map((m) => [m.vendor, m.vendor_name])).entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  const modelOption = (m) => (
    <option key={m.id} value={m.id} disabled={!m.available}>
      {m.name}
    </option>
  );

  const runTest = async (target) => {
    setTests((all) => ({ ...all, [target]: { running: true } }));
    try {
      const result = await api.testSetting(target);
      setTests((all) => ({ ...all, [target]: { result } }));
    } catch (err) {
      setTests((all) => ({ ...all, [target]: { result: { ok: false, message: err.message } } }));
    }
  };
  const testButton = (target) => (
    <button className="button" disabled={saving || tests[target]?.running} title={t('settings.test.hint')} onClick={() => runTest(target)}>
      {tests[target]?.running ? t('settings.test.running') : t('settings.test.run')}
    </button>
  );
  const testResult = (target) => {
    const result = tests[target]?.result;
    if (!result) return null;
    const seconds = (result.ms / 1000).toFixed(1);
    return result.ok ? (
      <p className="hint settings-note test-ok">{t('settings.test.ok', { name: result.name, seconds, sample: result.sample })}</p>
    ) : (
      <p className="dialog-error settings-note">{t('settings.test.failed', { message: result.message })}</p>
    );
  };

  const listModels = async (id) => {
    setSaving(true);
    try {
      setData(await api.listModels(id));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  // Saved translations and summaries are not made again, so no reload is needed
  const changeQuietly = async (settings) => {
    setSaving(true);
    setTests({});
    try {
      const saved = await api.saveSettings(settings);
      setData(saved);
      applySettings(saved);
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h2 className="settings-section">{t('settings.group.display')}</h2>
      <div className="settings-head">
        <h3>{t('settings.theme.title')}</h3>
      </div>
      <div className="theme-options" role="radiogroup" aria-label={t('settings.theme.title')}>
        {data.themes.map((id) => (
          <label key={id} className="theme-option">
            <input type="radio" name="theme" value={id} checked={data.theme === id} disabled={saving} onChange={() => changeTheme(id)} />
            <span className="theme-preview" aria-hidden="true">
              {(id === 'system' ? ['light', 'dark'] : [id]).map((colors) => (
                <span key={colors} className="theme-chip" data-theme={colors}>
                  <span className="theme-chip-side" />
                  <span className="theme-chip-main">
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
              ))}
            </span>
            <span className="theme-name">{themeNames[id]}</span>
          </label>
        ))}
      </div>
      <p className="hint settings-note">
        {t('settings.theme.hint')}
      </p>

      <div className="settings-head">
        <h3>{t('settings.display_language.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.display_language.title')}
          value={data.display_language}
          disabled={saving}
          onChange={(e) => change({ display_language: e.target.value })}
        >
          {/* Show each language name as the language calls itself (so users can find their own language even after switching to one they cannot read) */}
          {byName(data.display_languages).map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">{t('settings.display_language.hint')}</p>

      <h2 className="settings-section">{t('settings.group.translation')}</h2>
      <div className="settings-head">
        <h3>{t('settings.language.title')}</h3>
      </div>
      <div className="settings-filter">
        <select aria-label={t('settings.language.title')} value={data.language} disabled={saving} onChange={(e) => change({ language: e.target.value })}>
          {byName(data.languages).map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">
        {t('settings.language.hint')}
      </p>

      <div className="settings-head">
        <h3>{t('settings.llm.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.llm.provider')}
          value={shownProvider}
          disabled={saving}
          onChange={(e) => {
            setProvider(e.target.value);
            if (e.target.value === NONE && data.llm_model !== NONE) changeQuietly({ llm_model: NONE });
            if (e.target.value === 'bedrock') listModels('bedrock');
          }}
        >
          <option value={NONE}>{t('settings.llm.none')}</option>
          {byName(data.llm_providers).map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {p.available ? p.name : t('settings.llm.api_key_required', { name: p.name })}
            </option>
          ))}
        </select>
        {shownProvider !== NONE && (
        <select aria-label={t('settings.llm.title')} value={inProvider ? data.llm_model : ''} disabled={saving} onChange={(e) => changeQuietly({ llm_model: e.target.value })}>
          {!inProvider && (
            <option value="" disabled>
              {t('settings.llm.choose_model')}
            </option>
          )}
          {vendors.length > 1
            ? vendors.map(([id, name]) => (
                <optgroup key={id} label={name}>
                  {providerModels.filter((m) => m.vendor === id).map(modelOption)}
                </optgroup>
              ))
            : providerModels.map(modelOption)}
        </select>
        )}
        {data.llm_model !== NONE && testButton('llm')}
        <MoreMenu label={t('settings.saved.menu_llm')}>
          {savedSummaries.item}
          {savedChats.item}
        </MoreMenu>
      </div>
      {testResult('llm')}
      {savedSummaries.result}
      {savedChats.result}
      {data.llm_model_unavailable && <p className="dialog-error settings-note">{t('settings.llm.unavailable', { model: data.llm_model_unavailable })}</p>}
      {data.llm_providers
        .filter((p) => p.id === shownProvider && p.available && p.models_error)
        .map((p) => (
          <p key={p.id} className="dialog-error settings-note">
            {p.models_error !== 'denied'
              ? t('settings.llm.list_error', { name: p.name })
              : p.id === 'bedrock'
                ? t('settings.llm.bedrock_permission_error')
                : t('settings.llm.permission_error', { name: p.name })}
          </p>
        ))}
      <p className="hint settings-note">
        {t('settings.llm.hint', {
          anthropic: data.llm_providers.find((p) => p.id === 'anthropic')?.key_env,
          openai: data.llm_providers.find((p) => p.id === 'openai')?.key_env,
        })}
      </p>

      <div className="settings-head">
        <h3>{t('settings.engine.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.engine.title')}
          value={data.translate_engine}
          disabled={saving}
          onChange={(e) => changeQuietly({ translate_engine: e.target.value })}
        >
          <option value={NONE}>{t('settings.engine.none')}</option>
          {byName(data.translate_engines).map((e) => (
            <option key={e.id} value={e.id} disabled={!e.available}>
              {e.available ? e.name : e.key_env ? t('settings.engine.no_api_key', { name: e.name }) : t('settings.engine.no_model', { name: e.name })}
            </option>
          ))}
        </select>
        {data.translate_engine !== NONE && testButton('translate')}
        <MoreMenu label={t('settings.saved.menu_translate')}>{savedTranslations.item}</MoreMenu>
      </div>
      {testResult('translate')}
      {savedTranslations.result}
      <p className="hint settings-note">
        {t('settings.engine.hint', {
          google: data.translate_engines.find((e) => e.id === 'google')?.key_env,
          deepl: data.translate_engines.find((e) => e.id === 'deepl')?.key_env,
        })}
      </p>

      <h2 className="settings-section">{t('settings.group.recommendations')}</h2>
      <div className="settings-head">
        <h3>{t('settings.recommend.articles_heading')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.recommend.articles_title')}
          value={data.recommend_articles}
          disabled={saving}
          onChange={(e) => change({ recommend_articles: Number(e.target.value) })}
        >
          {data.recommend_articles_choices.map((n) => (
            <option key={n} value={n}>
              {t('settings.recommend.articles', { n })}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">{t('settings.recommend.hint')}</p>

      <h2 className="settings-section">{t('settings.group.home')}</h2>
      <div className="settings-head">
        <h3>{t('settings.home.days_heading')}</h3>
      </div>
      <div className="settings-filter">
        <select aria-label={t('settings.home.title')} value={data.home_days} disabled={saving} onChange={(e) => changeHomeDays(Number(e.target.value))}>
          {data.home_days_choices.map((days) => (
            <option key={days} value={days}>
              {days === 1 ? t('settings.home.one_day') : t('settings.home.days', { n: days })}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">{t('settings.home.hint')}</p>

      {data.home_categories.length > 0 && (
        <>
          <div className="settings-head">
            <h3>{t('settings.home.categories_heading')}</h3>
          </div>
          <div className="settings-filter" role="group" aria-label={t('settings.home.categories_title')}>
            {data.home_categories.map((category) => (
              <label key={category.id} className="toggle settings-check">
                <input type="checkbox" checked={category.shown} onChange={(e) => changeHomeCategory(category.id, e.target.checked)} />
                <span>{category.name ?? t('feeds.uncategorized')}</span>
              </label>
            ))}
          </div>
          <p className="hint settings-note">{t('settings.home.categories_hint')}</p>
        </>
      )}

      <h2 className="settings-section">{t('settings.group.articles')}</h2>
      <div className="settings-head">
        <h3>{t('settings.retention.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.retention.title')}
          value={data.article_retention_days}
          disabled={saving}
          onChange={(e) => changeRetention(Number(e.target.value))}
        >
          {data.article_retention_choices.map((days) => (
            <option key={days} value={days}>
              {days ? t('settings.retention.days', { n: days }) : t('settings.retention.never')}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">
        {t('settings.retention.hint')}
      </p>
    </>
  );
}

// kind is 'translations', 'summaries' or 'chats'
function useClearSaved(kind, text) {
  const { busy, run, result } = useAccountForm();
  const [deleted, setDeleted] = useState(null);

  const clear = () => {
    if (busy || !window.confirm(text.confirm)) return;
    setDeleted(null);
    run(async () => setDeleted((await api.clearSaved(kind)).deleted));
  };

  return {
    item: (
      <button type="button" role="menuitem" className="danger" disabled={busy} onClick={clear}>
        {text.delete}
      </button>
    ),
    result: deleted === null ? result : <p className="hint settings-note test-ok">{text.deleted(deleted)}</p>,
  };
}

const MENU_EDGE_PX = 8;
function MoreMenu({ label, children }) {
  const [open, setOpen] = useState(false);
  const list = useRef(null);
  useLayoutEffect(() => {
    if (!open) return;
    const rect = list.current.getBoundingClientRect();
    const over = rect.right - (window.innerWidth - MENU_EDGE_PX);
    if (over > 0) list.current.style.left = `${-Math.min(over, rect.left - MENU_EDGE_PX)}px`;
  }, [open]);
  return (
    <span className="more-menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="button" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        …
      </button>
      {open && (
        <>
          <div className="account-backdrop" onClick={() => setOpen(false)} />
          <div className="more-menu-list" ref={list} role="menu" aria-label={label} onClick={() => setOpen(false)}>
            {children}
          </div>
        </>
      )}
    </span>
  );
}

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
      <g transform="translate(8 0) skewX(-14)">
        <rect x="8" y="8" width="6" height="48" rx="3" />
        <rect x="20" y="10" width="36" height="11" rx="4" />
        <rect x="20" y="26.5" width="28" height="11" rx="4" opacity="0.5" />
        <rect x="20" y="43" width="18" height="11" rx="4" opacity="0.28" />
      </g>
    </svg>
  );
}

function AccountPhoto({ me, large = false }) {
  const className = `account-photo${large ? ' large' : ''}`;
  return me.icon ? (
    <img className={className} src={`/api/account/icon?v=${me.icon}`} alt="" />
  ) : (
    <span className={`${className} placeholder`} aria-hidden="true">
      {me.login.slice(0, 1).toUpperCase()}
    </span>
  );
}

const ICON_SIZE_PX = 256;

async function squareIcon(file) {
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error(t('account.icon.unreadable'));
  }
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = ICON_SIZE_PX;
  canvas.height = ICON_SIZE_PX;
  canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, ICON_SIZE_PX, ICON_SIZE_PX);
  image.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error(t('account.icon.unreadable'));
  return blob;
}

function IconForm({ me, onIcon }) {
  const fileRef = useRef(null);
  const { busy, run, result } = useAccountForm();

  const choose = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) run(async () => onIcon((await api.uploadIcon(await squareIcon(file))).icon), t('account.icon.saved'));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.icon.title')}</h2>
      </div>
      <div className="icon-form">
        <AccountPhoto me={me} large />
        <button type="button" className="primary" disabled={busy} onClick={() => fileRef.current.click()}>
          {t('account.icon.choose')}
        </button>
        {me.icon && (
          <button type="button" className="link danger" disabled={busy} onClick={() => run(async () => onIcon((await api.removeIcon()).icon), t('account.icon.removed'))}>
            {t('account.icon.remove')}
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('account.icon.file')} hidden onChange={choose} />
      </div>
      {result}
      <p className="hint settings-note">{t('account.icon.hint')}</p>
    </>
  );
}

function AccountSettings({ me, onIcon }) {
  const login = me.login;
  return (
    <>
      <IconForm me={me} onIcon={onIcon} />
      <LoginForm login={login} />
      <PasswordForm />
      <PasskeySettings />
    </>
  );
}

function useAccountForm() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const run = async (action, done) => {
    setBusy(true);
    try {
      await action();
      setMessage({ ok: true, text: done });
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const result = message && <p className={message.ok ? 'hint settings-note test-ok' : 'dialog-error settings-note'}>{message.text}</p>;
  return { busy, run, result, fail: (text) => setMessage({ ok: false, text }) };
}

function PasskeySettings() {
  const [data, setData] = useState(null);
  const [name, setName] = useState('');
  const [current, setCurrent] = useState('');
  const [editing, setEditing] = useState(null);
  const { busy, run, result, fail } = useAccountForm();
  const supported = typeof window.PublicKeyCredential?.parseCreationOptionsFromJSON === 'function';

  useEffect(() => {
    api.passkeys().then(setData).catch((err) => fail(err.message));
  }, []);

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const options = await api.passkeyOptions(current);
      let credential;
      try {
        credential = await navigator.credentials.create({ publicKey: window.PublicKeyCredential.parseCreationOptionsFromJSON(options) });
      } catch (err) {
        // Registering the same device twice gives InvalidStateError; the user cancelling gives NotAllowedError
        throw new Error(err.name === 'InvalidStateError' ? t('account.passkeys.already_registered') : t('account.passkeys.cancelled'));
      }
      setData(await api.addPasskey(name, credential.toJSON()));
      setName('');
      setCurrent('');
    }, t('account.passkeys.registered'));
  };

  const remove = (passkey) => {
    if (!window.confirm(t('account.passkeys.delete_confirm', { name: passkey.name }))) return;
    run(async () => setData(await api.deletePasskey(passkey.id)), t('account.passkeys.deleted'));
  };

  const rename = (e, passkey) => {
    e.preventDefault();
    if (editing.name.trim() === passkey.name) return setEditing(null);
    run(async () => {
      setData(await api.renamePasskey(passkey.id, editing.name));
      setEditing(null);
    }, t('account.passkeys.renamed'));
  };

  const full = data && data.passkeys.length >= data.max;
  return (
    <>
      <div className="settings-head">
        <h2>{t('account.passkeys.title')}</h2>
      </div>
      {data && data.passkeys.length > 0 && (
        <ul className="passkey-list">
          {data.passkeys.map((passkey) => (
            <li key={passkey.id}>
              {editing?.id === passkey.id ? (
                <form className="passkey-rename" onSubmit={(e) => rename(e, passkey)}>
                  <input
                    type="text"
                    autoFocus
                    value={editing.name}
                    onChange={(e) => setEditing({ id: passkey.id, name: e.target.value })}
                    onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                    maxLength={50}
                    aria-label={t('account.passkeys.new_name_aria', { name: passkey.name })}
                    required
                  />
                  <button type="submit" disabled={busy}>
                    {t('common.save')}
                  </button>
                  <button type="button" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </button>
                </form>
              ) : (
                <>
                  <span className="settings-label">
                    <span>{passkey.name}</span>
                    <small>
                      {t('account.passkeys.added_at', { date: dateTime(passkey.created_at) })}
                      {' / '}
                      {passkey.last_used_at ? t('account.passkeys.last_used', { date: dateTime(passkey.last_used_at) }) : t('account.passkeys.never_used')}
                    </small>
                  </span>
                  <button type="button" onClick={() => setEditing({ id: passkey.id, name: passkey.name })} disabled={busy} aria-label={t('account.passkeys.rename_aria', { name: passkey.name })}>
                    {t('account.passkeys.rename')}
                  </button>
                  <button type="button" onClick={() => remove(passkey)} disabled={busy} aria-label={t('account.passkeys.delete_aria', { name: passkey.name })}>
                    {t('common.delete')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {supported && !full && (
        <form className="account-form" onSubmit={submit}>
          <label>
            <span>{t('account.passkeys.name')}</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder={t('account.passkeys.name_placeholder')} required />
          </label>
          <label>
            <span>{t('account.current_password')}</span>
            <input type="password" aria-label={t('account.passkeys.current_password')} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          </label>
          <button type="submit" className="primary" disabled={busy}>
            {t('account.passkeys.add')}
          </button>
        </form>
      )}
      {!supported && <p className="dialog-error settings-note">{t('account.passkeys.unsupported')}</p>}
      {result}
      <p className="hint settings-note">
        {t('account.passkeys.hint', { max: data?.max ?? 10 })}
      </p>
    </>
  );
}

function LoginForm({ login }) {
  const [next, setNext] = useState(login);
  const [current, setCurrent] = useState('');
  const { busy, run, result } = useAccountForm();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await api.changeLogin(current, next);
      window.location.reload();
    }, t('account.id.changed'));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.id.title')}</h2>
      </div>
      <form className="account-form" onSubmit={submit}>
        <label>
          <span>{t('account.id.new')}</span>
          <input type="text" value={next} onChange={(e) => setNext(e.target.value)} maxLength={64} autoComplete="username" required />
        </label>
        <label>
          <span>{t('account.current_password')}</span>
          <input type="password" aria-label={t('account.id.current_password')} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <button type="submit" className="primary" disabled={busy || next.trim() === login}>
          {t('account.change')}
        </button>
      </form>
      {result}
      <p className="hint settings-note">{t('account.id.hint')}</p>
    </>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const { busy, run, result, fail } = useAccountForm();

  const submit = (e) => {
    e.preventDefault();
    if (next !== confirm) return fail(t('account.password.mismatch'));
    run(async () => {
      await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
    }, t('account.password.changed'));
  };

  return (
    <>
      <div className="settings-head">
        <h2>{t('account.password.title')}</h2>
      </div>
      <form className="account-form" onSubmit={submit}>
        <label>
          <span>{t('account.current_password')}</span>
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <label>
          <span>{t('account.password.new')}</span>
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required />
        </label>
        <label>
          <span>{t('account.password.confirm')}</span>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {t('account.change')}
        </button>
      </form>
      {result}
      <p className="hint settings-note">{t('account.password.hint')}</p>
    </>
  );
}

function SettingsView({
  tab,
  onTab,
  me,
  groups,
  onMenu,
  onError,
  onIcon,
  onAddFeed,
  onEdit,
  onRemoveFeed,
  onRemoveCategory,
}) {
  const [selectedId, setSelectedId] = useState(undefined);
  const selected = groups.find((g) => g.id === selectedId) || groups[0] || null;

  return (
    <section className="page settings">
      <header className="list-head">
        <button className="menu" aria-label={t('nav.open_menu')} onClick={onMenu}>
          ☰
        </button>
        <h1>{t('settings.title')}</h1>
      </header>

      <div className="tabs" role="tablist">
        {[
          ['general', t('settings.general')],
          ['feeds', t('feeds.title')],
          ['account', t('account.title')],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="page-body" role="tabpanel">
        {tab === 'general' && <GeneralSettings onError={onError} />}
        {tab === 'account' && me?.login && <AccountSettings me={me} onIcon={onIcon} />}
        {tab === 'feeds' && (
          <>
        <div className="settings-head">
          <h2>{t('feeds.title')}</h2>
          {groups.some((group) => group.items.length > 0) && (
            <a className="link" href="/api/opml" download>
              {t('feeds.export_opml')}
            </a>
          )}
          <button className="link" onClick={() => onEdit({ type: 'new-category' })}>
            {t('feeds.category.add_button')}
          </button>
          <button className="primary" onClick={() => onAddFeed(selected?.id ?? null)}>
            {t('feeds.add.button')}
          </button>
        </div>
        {selected && (
          <div className="settings-filter">
            <select
              aria-label={t('feeds.category.shown')}
              value={selected.id ?? ''}
              onChange={(e) => setSelectedId(e.target.value ? Number(e.target.value) : null)}
            >
              {groups.map((group) => (
                <option key={group.id ?? 'none'} value={group.id ?? ''}>
                  {group.name} ({group.items.length})
                </option>
              ))}
            </select>
            {selected.id !== null && (
              <>
                <button className="link" onClick={() => onEdit({ type: 'category', category: selected })}>
                  {t('feeds.category.rename')}
                </button>
                <button className="link danger" onClick={() => onRemoveCategory(selected)}>
                  {t('feeds.category.delete')}
                </button>
              </>
            )}
          </div>
        )}
        {!selected && <p className="empty">{t('feeds.empty')}</p>}
        {selected && !selected.items.length && <p className="empty">{t('feeds.category.empty')}</p>}
        {selected?.items.length > 0 && (
          <div className="settings-group">
            {selected.items.map((feed) => (
              <div key={feed.id} className="settings-row">
                <Favicon feed={feed} />
                <span className="settings-label">
                  <span>{feed.title || feed.url}</span>
                  <small>{feed.url}</small>
                  {feed.last_error && <small className="settings-error">{t('feeds.fetch_failed', { error: feed.last_error })}</small>}
                  {isStale(feed) && (
                    <small className="settings-stale">
                      <span className="warn" aria-hidden="true">
                        !
                      </span>{' '}
                      {t('feeds.stale_warning', { months: STALE_MONTHS, date: new Date(feed.latest_article_at).toLocaleDateString(locale) })}
                    </small>
                  )}
                </span>
                <button
                  className="link"
                  aria-label={t('feeds.edit.aria', { title: feed.title || feed.url })}
                  onClick={() => onEdit({ type: 'feed', feed })}
                >
                  {t('common.edit')}
                </button>
                <button
                  className="link danger"
                  aria-label={t('feeds.delete.aria', { title: feed.title || feed.url })}
                  onClick={() => onRemoveFeed(feed)}
                >
                  {t('common.delete')}
                </button>
              </div>
            ))}
          </div>
        )}
          </>
        )}

      </div>
    </section>
  );
}

function Icon({ children }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function BookmarkIcon() {
  return (
    <Icon>
      <path d="M4.5 2.5h7v11L8 10.5l-3.5 3z" />
    </Icon>
  );
}

function TranslateIcon() {
  return (
    <Icon>
      <path d="M1.5 3.5h8M5 1.5v2M3 9.5l4-4 1.3-2M3.5 5.5l3.5 3.5M14.5 14.5l-3.3-6.7-3.4 6.7M9 12h4.5" />
    </Icon>
  );
}

function SummaryIcon() {
  return (
    <Icon>
      <path d="M2.5 4h11M2.5 8h11M2.5 12h6" />
    </Icon>
  );
}

function ChatIcon() {
  return (
    <Icon>
      <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
    </Icon>
  );
}

function CopyIcon() {
  return (
    <Icon>
      <path d="M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zM3.5 10.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1" />
    </Icon>
  );
}

function CheckIcon() {
  return (
    <Icon>
      <path d="m3 8.5 3.5 3.5L13 4.5" />
    </Icon>
  );
}

function ExpandIcon() {
  return (
    <Icon>
      <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
    </Icon>
  );
}

function ExternalIcon() {
  return (
    <Icon>
      <path d="M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
    </Icon>
  );
}

function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

function Favicon({ feed }) {
  const [failed, setFailed] = useState(false);
  if (!feed.icon_url || failed) {
    return (
      <span className="favicon placeholder" aria-hidden="true">
        {(feed.title || '?').trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return <img className="favicon" src={feed.icon_url} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

function Count({ value }) {
  return value ? <span className="count">{value}</span> : null;
}

function AddFeedDialog({ categories, defaultCategoryId, defaultUrl, onClose, onAdded, onImported }) {
  const ref = useRef(null);
  const fileRef = useRef(null);
  const [url, setUrl] = useState(defaultUrl);
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    ref.current.showModal();
  }, []);
  const backdropClose = useBackdropClose(ref);

  const run = async (task) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    if (!url.trim() || busy) return;
    run(async () => {
      const { feed, added } = await api.addFeed(url.trim(), categoryId);
      await onAdded(feed, added);
    });
  };

  const importFile = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) run(async () => onImported(await api.importOpml(await file.text())));
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} {...backdropClose}>
      <form onSubmit={submit}>
        <h2>{t('feeds.add.title')}</h2>
        <label>
          {t('feeds.add.url')}
          <input
            type="text"
            inputMode="url"
            placeholder="https://example.com/"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoFocus
          />
        </label>
        <label>
          {t('feeds.category.title')}
          <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
        </label>
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="link import" disabled={busy} onClick={() => fileRef.current.click()}>
            {t('feeds.add.import_opml')}
          </button>
          <input ref={fileRef} type="file" accept=".opml,.xml,text/xml" hidden onChange={importFile} />
          <button type="button" className="link" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !url.trim()}>
            {busy ? t('feeds.add.submitting') : t('feeds.add.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

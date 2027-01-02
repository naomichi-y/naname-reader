import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { sameScope } from './routes.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { useFeedSorting } from './feed-sorting.js';
import { BrandMark, ChevronIcon } from './icons.jsx';
import { AccountPhoto, Count, Favicon } from './ui.jsx';
import { SearchForm } from './home.jsx';

const COLLAPSED_KEY = 'collapsedCategories';
const groupKey = (id) => (id == null ? 'none' : String(id));
const saveCollapsed = (keys) => {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(keys));
  } catch {
    // Storage that cannot be written (private browsing, full) only loses the state at the next load
  }
};
const savedCollapsed = () => {
  try {
    const keys = JSON.parse(localStorage.getItem(COLLAPSED_KEY));
    return Array.isArray(keys) ? keys.map(String) : [];
  } catch {
    return [];
  }
};

function NavRow({ type, label, count, scope, pending, onSelect }) {
  return (
    <button className={`nav-row ${scope.type === type ? 'active' : ''} ${pending ? 'pending' : ''}`} onClick={() => onSelect({ type })}>
      <span className="nav-label">{label}</span>
      <Count value={count} />
    </button>
  );
}

function AccountMenu({ me, scope, onSelect, onShortcuts, onError }) {
  const [accountMenu, setAccountMenu] = useState(false);
  const button = useRef(null);

  useEffect(() => {
    if (!accountMenu) return;
    const onKey = (e) => e.key === 'Escape' && setAccountMenu(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [accountMenu]);

  const logout = async () => {
    setAccountMenu(false);
    const res = await api.logout().catch(() => null);
    if (!res?.ok) return onError(new Error(t('nav.log_out_error')));
    window.location.href = '/auth/logged-out';
  };

  return (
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
                onSelect({ type: 'analytics', id: null });
              }}
            >
              {t('analytics.title')}
            </button>
            <button
              role="menuitem"
              className={scope.type === 'settings' ? 'current' : ''}
              onClick={() => {
                setAccountMenu(false);
                onSelect({ type: 'settings', id: null });
              }}
            >
              {t('settings.title')}
            </button>
            <button
              role="menuitem"
              onClick={() => {
                // The menu item is about to go: the dialog puts the focus back on what had it when it opened
                button.current.focus();
                setAccountMenu(false);
                onShortcuts();
              }}
            >
              {t('shortcuts.title')}
            </button>
            {me.login_required && (
              <button role="menuitem" onClick={logout}>
                {t('nav.log_out')}
              </button>
            )}
          </div>
        </>
      )}
      <button
        className="account-button"
        ref={button}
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
  );
}

export function Sidebar({ scope, onSelect, me, groups, feeds, feedsLoaded, categories, setFeeds, setCategories, bookmarkCount, refreshing, onReload, onRefreshAll, onAddFeed, onShortcuts, onError }) {
  const language = useLanguage();
  const totalUnread = feeds.reduce((sum, f) => sum + f.unread, 0);
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  // Another tab may have saved since this one read the state: a change is applied to what is saved now
  const changeCollapsed = (change) => {
    const next = change(savedCollapsed());
    setCollapsed(next);
    saveCollapsed(next);
  };
  const toggleGroup = (id) => {
    const key = groupKey(id);
    const open = !collapsed.includes(key);
    changeCollapsed((keys) => (open ? [...keys.filter((k) => k !== key), key] : keys.filter((k) => k !== key)));
  };
  // A group without feeds has no button and is shown open, and the ID of a deleted category is given to a later one:
  // the state of a group is forgotten once it has no feeds, so that the next feed put into it is not hidden
  useEffect(() => {
    if (!feedsLoaded) return;
    const hasFeeds = (key) => feeds.some((f) => groupKey(f.category_id) === key);
    if (!collapsed.every(hasFeeds)) changeCollapsed((keys) => keys.filter(hasFeeds));
  }, [feedsLoaded, feeds, collapsed]);
  const { sortable, groupSortable, dropClass, scrollWhileDragging } = useFeedSorting({
    feeds,
    categories,
    setFeeds,
    setCategories,
    onFailed: (err) => {
      onError(err);
      onReload().catch(() => {});
    },
  });

  return (
    <aside className="sidebar">
      <a
        className="brand"
        href="/"
        aria-label={t('nav.logo_home')}
        onClick={(e) => {
          e.preventDefault();
          onSelect({ type: 'home' });
        }}
      >
        <BrandMark />
        <span className="brand-name">
          Naname <strong>Reader</strong>
        </span>
      </a>

      <SearchForm
        query={scope.type === 'search' ? scope.id : ''}
        onSearch={(query) => onSelect({ type: 'search', id: query })}
      />

      <nav className="nav" onDragOver={scrollWhileDragging}>
        <NavRow type="home" label={t('nav.home')} scope={scope} onSelect={onSelect} />
        <NavRow type="all" label={t('nav.all_articles')} count={totalUnread} scope={scope} onSelect={onSelect} />
        <NavRow type="bookmarks" label={t('nav.bookmarks')} count={bookmarkCount} scope={scope} onSelect={onSelect} />
        <NavRow type="history" label={t('nav.history')} scope={scope} onSelect={onSelect} />
        {/* Until the settings arrive these rows only keep their place, so that the feeds do not move down when they appear */}
        {(!language.loaded || language.canSummarize) && <NavRow type="ask" label={t('nav.ask')} pending={!language.loaded} scope={scope} onSelect={onSelect} />}
        {(!language.loaded || language.canSummarize) && <NavRow type="recommendations" label={t('nav.recommendations')} pending={!language.loaded} scope={scope} onSelect={onSelect} />}

        {groups.map((group) => {
          const open = !group.items.length || !collapsed.includes(groupKey(group.id));
          return (
          <div key={group.id ?? 'none'} className={`group${dropClass('group', group.id)}`} {...groupSortable(group.id)}>
            <div
              className={`nav-row category ${sameScope(scope, { type: 'category', id: group.id }) || (!open && scope.type === 'feed' && group.items.some((f) => f.id === scope.id)) ? 'active' : ''}${dropClass('category', group.id)}`}
              title={group.id == null ? group.name : `${group.name}\n${t('nav.reorder_hint')}`}
              {...sortable('category', group.id, group.id != null)}
            >
              {group.items.length ? (
                <button
                  className="group-toggle"
                  aria-expanded={open}
                  aria-label={open ? t('nav.collapse_category', { name: group.name }) : t('nav.expand_category', { name: group.name })}
                  title={open ? t('nav.collapse_category', { name: group.name }) : t('nav.expand_category', { name: group.name })}
                  onClick={() => toggleGroup(group.id)}
                >
                  <ChevronIcon open={open} />
                </button>
              ) : (
                <span className="group-toggle" />
              )}
              <button className="nav-main" onClick={() => onSelect({ type: 'category', id: group.id })}>
                <span className="nav-label">{group.name}</span>
                <Count value={group.unread} />
              </button>
            </div>
            {open && group.items.map((feed) => (
              <div
                key={feed.id}
                className={`nav-row feed ${sameScope(scope, { type: 'feed', id: feed.id }) ? 'active' : ''}${dropClass('feed', feed.id)}`}
                title={`${feed.title || feed.url}\n${t('nav.reorder_hint')}`}
                {...sortable('feed', feed.id)}
              >
                <button className="nav-main" onClick={() => onSelect({ type: 'feed', id: feed.id })}>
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
          );
        })}
        {feedsLoaded && !feeds.length && <p className="hint">{t('nav.empty')}</p>}
      </nav>

      <div className="sidebar-foot">
        <button
          className="link"
          disabled={refreshing}
          onClick={onRefreshAll}
        >
          {refreshing ? t('nav.refreshing') : t('nav.refresh_all')}
        </button>
        <button className="link" onClick={onAddFeed}>
          {t('feeds.add.button')}
        </button>
      </div>
      {me?.login && <AccountMenu me={me} scope={scope} onSelect={onSelect} onShortcuts={onShortcuts} onError={onError} />}
    </aside>
  );
}

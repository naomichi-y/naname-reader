import { t } from './i18n.js';
import { timeAgo } from './format.js';
import { PageHeader } from './ui.jsx';

const JUST_NOW_MS = 60 * 1000;

export function ArticleList({ scope, title, articles, selectedId, loading, refreshing, hasFeeds, hasMore, unreadOnly, bookmarkCount, onMenu, onUnreadOnly, onMarkAllRead, onClearBookmarks, onOpen, onMore }) {
  const history = scope.type === 'history';
  const readTime = (at) => (Date.now() - at < JUST_NOW_MS ? t('history.read_now') : t('history.read_at', { time: timeAgo(at) }));
  return (
    <section className="list">
      <PageHeader title={title ?? '\u00a0'} onMenu={onMenu}>
        {scope.type !== 'bookmarks' && !history && (
          <>
            <label className="toggle">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => onUnreadOnly(e.target.checked)}
              />
              {t('articles.unread_only')}
            </label>
            <button className="link" onClick={onMarkAllRead} disabled={!articles.length || !title}>
              {t('articles.mark_all_read')}
            </button>
          </>
        )}
        {scope.type === 'bookmarks' && (
          <button className="link" onClick={onClearBookmarks} disabled={!bookmarkCount}>
            {t('bookmarks.remove_all')}
          </button>
        )}
      </PageHeader>

      <div className="items">
        {articles.map((a) => (
          <button
            key={a.id}
            className={`item ${a.read_at && !history ? 'read' : ''} ${a.id === selectedId ? 'selected' : ''}`}
            onClick={() => onOpen(a)}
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
                <span>{history && a.read_at ? readTime(a.read_at) : timeAgo(a.published_at)}</span>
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
        {!articles.length && !loading && (
          <p className="empty">
            {scope.type === 'bookmarks'
              ? t('bookmarks.empty')
              : history
              ? t('history.empty')
              : refreshing
              ? t('articles.fetching')
              : unreadOnly && hasFeeds
                ? t('articles.empty_unread')
                : t('articles.empty')}
          </p>
        )}
        {hasMore && (
          <button className="more" onClick={onMore}>
            {t('articles.load_more')}
          </button>
        )}
      </div>
    </section>
  );
}

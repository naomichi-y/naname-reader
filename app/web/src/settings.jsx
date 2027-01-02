import { useState } from 'react';
import { locale, t } from './i18n.js';
import { Favicon, Loading, PageHeader, Tabs } from './ui.jsx';
import { GeneralSettings } from './general-settings.jsx';
import { AccountSettings } from './account.jsx';

const STALE_MONTHS = 6;
function isStale(feed) {
  if (!feed.latest_article_at) return false;
  const limit = new Date();
  limit.setMonth(limit.getMonth() - STALE_MONTHS);
  return feed.latest_article_at < limit.getTime();
}

export function SettingsView({
  tab: requestedTab,
  onTab,
  me,
  groups,
  feedsLoaded,
  onMenu,
  onError,
  onIcon,
  onAddFeed,
  onEdit,
  onRemoveFeed,
  onRemoveCategory,
}) {
  const hasAccount = me?.login_required !== false;
  const tab = requestedTab === 'account' && !hasAccount ? 'general' : requestedTab;
  const [selectedId, setSelectedId] = useState(undefined);
  const selected = groups.find((g) => g.id === selectedId) || groups[0] || null;

  return (
    <section className="page settings">
      <PageHeader title={t('settings.title')} onMenu={onMenu} />

      <Tabs
        tabs={[
          ['general', t('settings.general')],
          ['feeds', t('feeds.title')],
          hasAccount && ['account', t('account.title')],
        ].filter(Boolean)}
        tab={tab}
        onTab={onTab}
      />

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
        {!selected && (feedsLoaded ? <p className="empty">{t('feeds.empty')}</p> : <Loading />)}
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

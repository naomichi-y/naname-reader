import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { dateTime, timeAgo } from './format.js';
import { Spinner } from './icons.jsx';
import { Favicon, Loading, PageHeader } from './ui.jsx';

const RECOMMENDATION_POLL_MS = 3000;

export function useRecommendations(load, search, reloadKey, onError) {
  const [data, setData] = useState(null);
  const [finding, setFinding] = useState(false);
  const findingRef = useRef(false);
  const shown = useRef(true);
  const latestKey = useRef(reloadKey);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    latestKey.current = reloadKey;
    load().then((d) => current && setData(d)).catch(onError);
    return () => {
      current = false;
    };
  }, [load, reloadKey, onError]);

  // A search started before this screen was opened again is still running on the server. Wait for it without starting another (each one is billed)
  const running = Boolean(data?.running) && !finding;
  useEffect(() => {
    if (!running) return;
    let current = true;
    const timer = setInterval(() => load().then((d) => current && setData(d)).catch(() => {}), RECOMMENDATION_POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [load, reloadKey, running]);

  const find = async () => {
    if (findingRef.current) return;
    findingRef.current = true;
    setFinding(true);
    let key = latestKey.current;
    try {
      let d = await search();
      // The list changed during the search (a feed was added or hidden), so this answer may be from before that
      while (shown.current && key !== latestKey.current) {
        key = latestKey.current;
        // A search is billed: keep its answer when the reload fails
        d = await load().catch(() => d);
      }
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

export function RecommendActions({ busy, disabled, onFind, label, status, madeAt }) {
  return (
    <div className="recommend-actions">
      <button className="primary" disabled={busy || disabled} onClick={onFind}>
        {busy && <Spinner />}
        {label}
      </button>
      <span className="hint">{status}</span>
      {madeAt && <span className="hint home-lead-time">{madeAt}</span>}
    </div>
  );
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

function FeedLabel({ feed, children }) {
  return (
    <span className="settings-label">
      {feed.site_url ? (
        <a href={feed.site_url} target="_blank" rel="noopener noreferrer">
          {feed.title}
        </a>
      ) : (
        <span>{feed.title}</span>
      )}
      <small>{feed.url}</small>
      {children}
    </span>
  );
}

function HiddenFeeds({ feeds, onUnhide }) {
  return (
    <details className="recommend-hidden">
      <summary>{t('recommendations.hidden_heading', { n: feeds.length })}</summary>
      <p className="hint settings-note">{t('recommendations.hidden_hint')}</p>
      <div className="settings-group">
        {feeds.map((feed) => (
          <div key={feed.url} className="settings-row">
            <Favicon feed={feed} />
            <FeedLabel feed={feed} />
            <button className="link" aria-label={t('recommendations.unhide_aria', { title: feed.title })} onClick={(e) => onUnhide(e, feed.url)}>
              {t('recommendations.unhide')}
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

export function RecommendationsView({ feeds, onAdd, onMenu, onError }) {
  const language = useLanguage();
  const [changes, setChanges] = useState(0);
  // Reload when a feed is added or deleted, so that "Added" follows the feed list, and when one is hidden or shown again
  const { data, busy, find } = useRecommendations(api.recommendations, api.findRecommendations, `${feeds.length}:${changes}`, onError);
  const body = useRef(null);
  const pressed = useRef(null);
  // The pressed button goes away with its row. Without this, the next Tab starts from the top of the page
  useEffect(() => {
    if (!pressed.current || pressed.current.button.isConnected) return;
    const { selector, after, before } = pressed.current;
    pressed.current = null;
    if (document.activeElement !== document.body) return;
    const left = (button) => button.isConnected;
    (after.find(left) ?? before.findLast(left) ?? body.current.querySelector(selector) ?? body.current.querySelector('.recommend-hidden summary') ?? body.current).focus();
  }, [data]);
  const press = (selector, request) => (event, url) => {
    const button = event.currentTarget;
    const buttons = [...body.current.querySelectorAll(selector)];
    const index = buttons.indexOf(button);
    // Only for the keyboard (detail is 0): after a click it would scroll the page back to the list
    pressed.current = event.detail ? null : { button, selector, after: buttons.slice(index + 1), before: buttons.slice(0, index) };
    request(url)
      .catch((err) => {
        pressed.current = null;
        onError(err);
      })
      .then(() => setChanges((n) => n + 1));
  };
  const enough = data && data.opened >= data.min_opened;

  return (
    <section className="page recommendations">
      <PageHeader title={t('recommendations.title')} onMenu={onMenu} />
      <div className="page-body" ref={body} tabIndex={-1}>
        <p className="hint settings-note">{t('recommendations.hint')}</p>
        {!data || !language.loaded ? (
          <Loading />
        ) : !language.canSummarize ? (
          <p className="dialog-error settings-note">{t('recommendations.no_model')}</p>
        ) : (
          <>
            <RecommendActions
              busy={busy}
              disabled={!enough}
              onFind={find}
              label={busy ? t('recommendations.finding') : data.at ? t('recommendations.find_again') : t('recommendations.find')}
              status={enough ? t('recommendations.opened', { n: data.opened }) : t('recommendations.too_few', { n: data.opened, min: data.min_opened })}
              madeAt={data.at && t('recommendations.made_at', { time: dateTime(data.at) })}
            />
            {data.at && !data.feeds.length && <p className="empty">{data.all_hidden ? t('recommendations.all_hidden') : t('recommendations.none', { n: data.candidates })}</p>}
            {data.feeds.length > 0 && (
              <div className="settings-group">
                {data.feeds.map((feed) => (
                  <div key={feed.url} className="recommend-feed">
                  <div className="settings-row">
                    <Favicon feed={feed} />
                    <FeedLabel feed={feed}>{feed.reason && <small className="recommend-reason">{feed.reason}</small>}</FeedLabel>
                    {feed.subscribed ? (
                      <span className="hint recommend-added">{t('recommendations.added')}</span>
                    ) : (
                      <>
                        <button className="link" aria-label={t('recommendations.add_aria', { title: feed.title })} onClick={() => onAdd(feed.url)}>
                          {t('recommendations.add')}
                        </button>
                        <button className="link recommend-hide" aria-label={t('recommendations.hide_aria', { title: feed.title })} onClick={(e) => press('.recommend-hide', api.hideRecommendation)(e, feed.url)}>
                          {t('recommendations.hide')}
                        </button>
                      </>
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
            {data.hidden.length > 0 && <HiddenFeeds feeds={data.hidden} onUnhide={press('.recommend-hidden button', api.unhideRecommendation)} />}
          </>
        )}
      </div>
    </section>
  );
}

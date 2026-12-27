import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { dateTime, timeAgo } from './format.js';
import { Spinner } from './icons.jsx';
import { useRecommendations } from './recommendations.jsx';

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

export function HomeView({ view, onView, feedCount, onAddFeed, onImported, ...props }) {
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

export function SearchForm({ query, onSearch }) {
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

export function SearchView({ query, onError, ...view }) {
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

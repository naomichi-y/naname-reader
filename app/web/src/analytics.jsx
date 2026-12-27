import { useEffect, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { NONE } from './language.js';
import { count, dateTime, monthLabel, timeAgo, UNCATEGORIZED, usd } from './format.js';

export function AnalyticsView({ tab, onTab, onMenu, onError }) {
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

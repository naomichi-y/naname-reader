import { useEffect, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { NONE } from './language.js';
import { count, dateTime, monthLabel, timeAgo, UNCATEGORIZED, usd } from './format.js';
import { Loading, PageHeader, Tabs } from './ui.jsx';

export function AnalyticsView({ tab, onTab, onMenu, onError }) {
  return (
    <section className="page analytics">
      <PageHeader title={t('analytics.title')} onMenu={onMenu} />

      <Tabs
        tabs={[
          ['feeds', t('analytics.feeds.title')],
          ['translate', t('analytics.translation.title')],
          ['summary', t('analytics.summary.title')],
        ]}
        tab={tab}
        onTab={onTab}
      />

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

function useLoaded(load, onError) {
  const [data, setData] = useState(null);
  useEffect(() => {
    load().then(setData).catch(onError);
  }, [load, onError]);
  return data;
}

function Stat({ label, value, error = false }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong className={error ? 'stat-error' : ''}>{value}</strong>
    </div>
  );
}

function CallLabel({ call }) {
  return (
    <>
      {call.label}
      {call.error && <span className="failed">{t('analytics.failed')}</span>}
      {call.error && <small className="failed-reason">{call.error}</small>}
    </>
  );
}

function FeedStatus({ onError }) {
  const data = useLoaded(api.feedStatus, onError);

  if (!data) return <Loading />;
  const feeds = data.feeds;
  const failed = feeds.filter((f) => f.last_error);
  const lastFetched = Math.max(0, ...feeds.map((f) => f.last_fetched_at || 0));

  return (
    <>
      <div className="stats">
        <Stat label={t('analytics.feeds.title')} value={t('common.count', { n: count(feeds.length) })} />
        <Stat label={t('analytics.feeds.failures')} error={failed.length > 0} value={t('common.count', { n: count(failed.length) })} />
        <Stat label={t('analytics.feeds.last_fetch')} value={lastFetched ? timeAgo(lastFetched) : t('analytics.feeds.not_fetched')} />
      </div>
      <p className="hint">
        {t('analytics.feeds.hint', { n: data.interval_minutes, now: data.refreshing ? t('analytics.feeds.fetching_now') : '' })}
      </p>

      <h2>{t('analytics.feeds.status_title')}</h2>
      {!feeds.length && <p className="empty">{t('feeds.empty')}</p>}
      {feeds.length > 0 && (
        <div className="table-scroll"><table className="usage feed-status">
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
        </table></div>
      )}
      <p className="hint">{t('analytics.feeds.sort_note')}</p>
    </>
  );
}

const SOURCE_LABELS = { article: t('analytics.translation.source_article'), x: t('analytics.translation.source_x'), test: t('analytics.translation.source_test') };

function TranslateBreakdown({ title, rows }) {
  return (
    <div className="table-scroll"><table className="usage">
      <thead>
        <tr>
          <th>{title}</th>
          <th className="num">{t('analytics.translation.count_column')}</th>
          <th className="num">{t('analytics.translation.characters')}</th>
          <th className="num">{t('analytics.est_cost')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.source ?? row.engine}>
            <td>{row.name}</td>
            <td className="num">{t('common.times', { n: count(row.translations) })}</td>
            <td className="num">{t('analytics.translation.chars', { n: count(row.chars) })}</td>
            <td className="num">{usd(row.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function TranslateUsage({ onError }) {
  const data = useLoaded(api.translateUsage, onError);
  const [selected, setSelected] = useState(null);

  if (!data) return <Loading />;
  const months = data.months;
  const current = months.find((m) => m.month === selected) || months[0];
  const max = Math.max(1, ...months.map((m) => m.chars));

  return (
    <>
      {current && (
        <div className="stats">
          <Stat label={t('analytics.translation.month_total', { month: monthLabel(current.month) })} value={t('analytics.translation.chars', { n: count(current.chars) })} />
          <Stat label={t('analytics.est_cost')} value={usd(current.cost)} />
          <Stat label={t('analytics.translation.count')} value={t('common.times', { n: count(current.translations) })} />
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
        <div className="table-scroll"><table className="usage">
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
        </table></div>
      )}
      <p className="hint">{t('analytics.translation.period_note')}</p>

      {current && (
        <>
          <h2>{t('analytics.translation.by_type', { month: monthLabel(current.month) })}</h2>
          <TranslateBreakdown title={t('analytics.translation.type')} rows={current.sources.map((s) => ({ ...s, name: SOURCE_LABELS[s.source] || s.source }))} />

          <h2>{t('analytics.translation.by_engine', { month: monthLabel(current.month) })}</h2>
          <TranslateBreakdown title={t('settings.engine.title')} rows={current.engines} />
        </>
      )}

      <h2>{t('analytics.translation.history')}</h2>
      {!data.calls.length && <p className="empty">{t('analytics.empty')}</p>}
      {data.calls.length > 0 && (
        <div className="table-scroll"><table className="usage">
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
                  <CallLabel call={c} />
                </td>
                <td className="num">{t('analytics.translation.chars', { n: count(c.chars) })}</td>
                <td className="num">{usd(c.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}

const callKinds = {
  summary: () => t('analytics.summary.kind_summary'),
  recommend: () => t('analytics.summary.kind_recommend'),
  recommend_articles: () => t('analytics.summary.kind_recommend_articles'),
  chat: () => t('analytics.summary.kind_chat'),
  ask: () => t('analytics.summary.kind_ask'),
  ask_search: () => t('analytics.summary.kind_ask_search'),
};

function SummaryUsage({ onError }) {
  const data = useLoaded(api.summaryUsage, onError);

  if (!data) return <Loading />;
  const current = data.months[0];

  return (
    <>
      {current && (
        <div className="stats">
          <Stat label={t('analytics.summary.month_total', { month: monthLabel(current.month) })} value={t('common.times', { n: count(current.summaries + current.recommendations + current.article_recommendations + current.chats + current.asks) })} />
          <Stat label={t('analytics.est_cost')} value={usd(current.cost)} />
        </div>
      )}

      <h2>{t('analytics.usage_by_month')}</h2>
      {!data.months.length && <p className="empty">{t('analytics.empty')}</p>}
      {data.months.length > 0 && (
        <div className="table-scroll"><table className="usage">
          <thead>
            <tr>
              <th>{t('analytics.month')}</th>
              <th className="num">{t('analytics.summary.count_column')}</th>
              <th className="num">{t('analytics.summary.recommend_column')}</th>
              <th className="num">{t('analytics.summary.recommend_articles_column')}</th>
              <th className="num">{t('analytics.summary.chat_column')}</th>
              <th className="num">{t('analytics.summary.ask_column')}</th>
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
                <td className="num">{t('common.times', { n: count(m.asks) })}</td>
                <td className="num">{count(m.input_tokens)}</td>
                <td className="num">{count(m.output_tokens)}</td>
                <td className="num">{usd(m.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      <p className="hint">
        {t('analytics.summary.cost_note', { input: usd(data.cost_per_million?.input), output: usd(data.cost_per_million?.output), model: data.model === NONE ? t('analytics.summary.no_model') : data.model })}
      </p>

      <h2>{t('analytics.summary.history')}</h2>
      {!data.calls.length && <p className="empty">{t('analytics.empty')}</p>}
      {data.calls.length > 0 && (
        <div className="table-scroll"><table className="usage">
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
                  <CallLabel call={c} />
                </td>
                <td className="num">{count(c.input_tokens)}</td>
                <td className="num">{count(c.output_tokens)}</td>
                <td className="num">{usd(c.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  );
}

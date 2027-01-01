import { useEffect, useState } from 'react';
import { locale, t } from './i18n.js';
import { useLanguage } from './language.js';
import { BookmarkIcon, CheckIcon, CopyIcon, ExternalIcon, SummaryIcon } from './icons.jsx';
import { IconButton, Working } from './ui.jsx';

export function ArticleMeta({ article }) {
  return (
    <p className="article-meta">
      {article.feed_title}
      {article.author && `${t('common.separator')}${article.author}`}
      {t('common.separator')}
      {new Date(article.published_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
    </p>
  );
}

export function useSummary(initial, load) {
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

export function SummaryButton({ open, onClick }) {
  const language = useLanguage();
  const label = open ? t('summary.close') : t('summary.summarize_in', { language: language.name });
  if (!language.canSummarize) return null;
  return (
    <IconButton label={label} className={open ? 'active' : ''} pressed={open} onClick={onClick}>
      <SummaryIcon />
    </IconButton>
  );
}

export function SummarySection({ state }) {
  const language = useLanguage();
  if (!state.open) return null;
  return (
    <section className="summary" lang={language.code} aria-live="polite">
      <p className="summary-label">{t('summary.label')}</p>
      {state.text && <p className="summary-text">{state.text}</p>}
      {state.loading && <Working>{t('summary.loading')}</Working>}
      {state.error && <p className="dialog-error">{state.error}</p>}
    </section>
  );
}

const COPIED_MS = 1500;
export function CopyUrlButton({ url }) {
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
    <IconButton label={label} className={state === 'copied' ? 'active' : ''} onClick={copy}>
      {state === 'copied' ? <CheckIcon /> : <CopyIcon />}
    </IconButton>
  );
}

export function OpenOriginalLink({ url, className = '' }) {
  return (
    <a className={`open-reader ${className}`} href={url} target="_blank" rel="noopener noreferrer" title={t('articles.open_original')} aria-label={t('articles.open_original')}>
      <ExternalIcon />
    </a>
  );
}

export function BookmarkButton({ article, onBookmark }) {
  const bookmarked = Boolean(article.bookmarked_at);
  return (
    <IconButton label={bookmarked ? t('bookmarks.remove') : t('bookmarks.add')} className={bookmarked ? 'bookmarked' : ''} pressed={bookmarked} onClick={() => onBookmark(article, !bookmarked)}>
      <BookmarkIcon />
    </IconButton>
  );
}

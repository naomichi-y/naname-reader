import { useEffect, useState } from 'react';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { CheckIcon, CopyIcon, Spinner, SummaryIcon } from './icons.jsx';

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
    <button className={`open-reader ${open ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={open} onClick={onClick}>
      <SummaryIcon />
    </button>
  );
}

export function SummarySection({ state }) {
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
    <button className={`open-reader ${state === 'copied' ? 'active' : ''}`} title={label} aria-label={label} onClick={copy}>
      {state === 'copied' ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

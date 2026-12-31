import { locale, t } from './i18n.js';

export const UNCATEGORIZED = t('feeds.uncategorized');
const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
export function timeAgo(ts) {
  const min = Math.round((ts - Date.now()) / 60000);
  if (Math.abs(min) < 60) return rtf.format(min, 'minute');
  if (Math.abs(min) < 60 * 24) return rtf.format(Math.round(min / 60), 'hour');
  if (Math.abs(min) < 60 * 24 * 30) return rtf.format(Math.round(min / 60 / 24), 'day');
  return new Date(ts).toLocaleDateString(locale);
}

export const dateTime = (ts) => new Date(ts).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });

export const monthLabel = (month) => new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString(locale, { year: 'numeric', month: 'long' });

export const usd = (value) =>
  value == null ? '—' : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: value > 0 && value < 1 ? 4 : 2 })}`;
export const count = (value) => (value ?? 0).toLocaleString(locale);

export const byName = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name, locale, { numeric: true }));

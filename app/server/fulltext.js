import { safeFetch, HttpError } from './net.js';
import { parse } from './parse.js';
import { t } from './i18n.js';

export async function extractFullText(url) {
  const res = await safeFetch(url, { accept: 'text/html,application/xhtml+xml' });
  const html = await parse('fullText', [res.text, res.url]);
  if (!html.trim()) throw new HttpError(422, t('fetch.fulltext.extract_error'));
  return html;
}

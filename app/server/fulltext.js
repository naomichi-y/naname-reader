import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { safeFetch, HttpError } from './net.js';
import { cleanHtml } from './sanitize.js';
import { t } from './i18n.js';

export async function extractFullText(url) {
  const res = await safeFetch(url, { accept: 'text/html,application/xhtml+xml' });
  const { document } = parseHTML(res.text);
  const result = new Readability(document).parse();
  const html = result?.content ? cleanHtml(result.content, res.url) : '';
  if (!html.trim()) throw new HttpError(422, t('fetch.fulltext.extract_error'));
  return html;
}

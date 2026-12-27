import { parseHTML } from 'linkedom';
import { cleanHtml } from './sanitize.js';
import { db } from './db.js';
import { prices, llmPrice, tokenCost } from './pricing.js';
import { TRANSLATE_ENGINES, getTranslateEngine, getLlmModel, engineName, llmProviderName, savedIn, NONE } from './settings.js';
import { t } from './i18n.js';
import { TranslateError } from './translate-error.js';
import { llm } from './translate-llm.js';
import { google } from './translate-google.js';
import { deepl } from './translate-deepl.js';

export { TranslateError } from './translate-error.js';

const ENGINES = { llm, google, deepl };

// A body whose translation finishes after the row moved to another language is dropped, so one row never holds two languages
export function saveTranslatedBody(articleId, full, html, language) {
  const column = full ? 'translated_full_html' : 'translated_html';
  const { changes } = db
    .prepare(`UPDATE articles SET ${column} = ? WHERE id = ? AND COALESCE(translation_lang, ?) = ?`)
    .run(html, articleId, savedIn(null), language);
  return changes > 0;
}

const insertCall = db.prepare(
  `INSERT INTO translate_calls (at, source, part, label, engine, model, chars, requests, input_tokens, output_tokens, error)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

// Even if it fails partway, what was sent up to then is billed, so record it
async function recorded(meta, part, run) {
  // Do not change engines within one item even if the settings change while translating
  const id = getTranslateEngine();
  if (id === NONE) throw new TranslateError(t('translation.no_engine'));
  const total = { chars: 0, requests: 0, inputTokens: 0, outputTokens: 0, model: null };
  const use = ({ chars = 0, requests = 1, inputTokens = 0, outputTokens = 0, model } = {}) => {
    total.chars += chars;
    total.requests += requests;
    total.inputTokens += inputTokens;
    total.outputTokens += outputTokens;
    if (model) total.model = model;
  };
  const save = (error) => {
    try {
      insertCall.run(
        Date.now(), meta?.source || 'other', part, meta?.label ? String(meta.label).slice(0, 200) : null,
        id, total.model, total.chars, total.requests, total.inputTokens, total.outputTokens, error,
      );
    } catch (err) {
      console.error(err);
    }
  };
  try {
    const result = await run(ENGINES[id], use);
    save(null);
    return result;
  } catch (err) {
    err.engine = id;
    save(String(err.message || err).slice(0, 300));
    throw err;
  }
}

export function translateTitle(text, meta, target = 'ja') {
  return recorded(meta, 'title', (engine, use) => engine.title(text, target, use));
}

export function failureReason(err) {
  if (err instanceof TranslateError) return err.message;
  const name = err.engine === 'llm' ? llmProviderName(getLlmModel()) : err.engine ? engineName(err.engine) : '';
  return [name, err.status ?? err.$metadata?.httpStatusCode ?? err.name].filter(Boolean).join(' ');
}

const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const KEEP_WHOLE = new Set(['PRE', 'CODE', 'TABLE', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'FIGURE']);
const SPLIT_WHEN_OVERSIZED = new Set(['TABLE', 'LI', 'BLOCKQUOTE', 'FIGURE']);
// Split elements containing a pre of this size or larger and do not send the pre to the engine (splitting for small pre elements only adds requests)
const LITERAL_PRE_MIN_BYTES = 1024;

// Parts that cannot be split yet exceed the limit are returned untranslated as the original (sending them cuts the response short and leaves the whole article untranslatable)
export function splitHtml(html, maxBytes) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="root">${html}</div></body></html>`);
  const root = document.getElementById('root');
  for (const el of root.querySelectorAll('pre, code')) el.setAttribute('translate', 'no');

  const pieces = [];
  const add = (part) => {
    const last = pieces.at(-1);
    if (last && 'html' in last && Buffer.byteLength(last.html + part) <= maxBytes) last.html += part;
    else pieces.push({ html: part });
  };
  const hasLargePre = (el) => [...el.querySelectorAll('pre')].some((pre) => Buffer.byteLength(pre.outerHTML) >= LITERAL_PRE_MIN_BYTES);
  const walk = (parent) => {
    for (const node of parent.childNodes) {
      const part = node.nodeType === 1 ? node.outerHTML : node.nodeType === 3 ? escapeText(node.textContent || '') : '';
      if (!part) continue;
      if (node.nodeType === 1 && node.tagName === 'PRE') {
        pieces.push({ literal: part });
        continue;
      }
      const oversized = Buffer.byteLength(part) > maxBytes;
      const hasChildren = node.nodeType === 1 && node.children.length > 0;
      const divisible = hasChildren && (!KEEP_WHOLE.has(node.tagName) || (oversized && SPLIT_WHEN_OVERSIZED.has(node.tagName)));
      if (divisible && (oversized || hasLargePre(node))) {
        const tag = node.tagName.toLowerCase();
        const shell = node.cloneNode(false).outerHTML;
        pieces.push({ literal: shell.slice(0, shell.length - `</${tag}>`.length) });
        walk(node);
        pieces.push({ literal: `</${tag}>` });
      } else if (oversized) {
        pieces.push({ literal: part });
      } else {
        add(part);
      }
    }
  };
  walk(root);
  // Do not send whitespace-only chunks (sending them only costs money, so return them as is)
  return pieces.map((piece) => ('html' in piece && !piece.html.trim() ? { literal: piece.html } : piece));
}

// Sanitize the translated HTML once more before saving
export function translateHtml(html, baseUrl, meta, target = 'ja') {
  return recorded(meta, 'body', async (engine, use) => {
    const pieces = splitHtml(html, engine.maxChunkBytes);
    const translated = await engine.html(pieces.filter((piece) => 'html' in piece).map((piece) => piece.html), target, use);
    let index = 0;
    return cleanHtml(pieces.map((piece) => ('html' in piece ? `${translated[index++]}\n` : piece.literal)).join(''), baseUrl);
  });
}

const MONTH_JST = "strftime('%Y-%m', at / 1000, 'unixepoch', '+9 hours')";

function cost(row) {
  if (row.engine === 'llm') return tokenCost(row, llmPrice(row.model));
  if (row.engine === 'google') return (row.chars / 1e6) * prices.googlePerMillionChars;
  if (row.engine === 'deepl') return (row.chars / 1e6) * prices.deeplPerMillionChars;
  // Past records of the removed Amazon Translate
  if (row.engine === 'amazon') return (row.chars / 1e6) * prices.amazonPerMillionChars + row.detect_units * prices.amazonDetectPerUnit;
  return 0;
}

const SUMS = ['translations', 'requests', 'chars', 'detect_units', 'input_tokens', 'output_tokens', 'cost'];
const blank = () => Object.fromEntries(SUMS.map((name) => [name, 0]));
const addTo = (total, row) => {
  for (const name of SUMS) total[name] += row[name] ?? 0;
  return total;
};
const groupBy = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], { [key]: row[key], ...blank() });
    addTo(groups.get(row[key]), row);
  }
  return [...groups.values()];
};

export function usageReport() {
  const rows = db
    .prepare(`
      SELECT ${MONTH_JST} AS month, source, engine, model, COUNT(*) AS translations, SUM(requests) AS requests, SUM(chars) AS chars,
             SUM(detect_units) AS detect_units, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens
      FROM translate_calls GROUP BY month, source, engine, model ORDER BY month DESC, chars DESC
    `)
    .all()
    .map((row) => ({ ...row, cost: cost(row) }));
  const byChars = (a, b) => b.chars - a.chars;
  const months = groupBy(rows, 'month').map((month) => {
    const own = rows.filter((row) => row.month === month.month);
    return {
      ...month,
      sources: groupBy(own, 'source').sort(byChars),
      engines: groupBy(own, 'engine').sort(byChars).map((e) => ({ ...e, name: engineName(e.engine) })),
    };
  });
  const calls = db
    .prepare(
      'SELECT id, at, source, part, label, engine, model, chars, requests, detect_units, input_tokens, output_tokens, error FROM translate_calls ORDER BY id DESC LIMIT 100',
    )
    .all();
  const model = getLlmModel();
  return {
    engine: getTranslateEngine(),
    prices: {
      llm: { model, input: null, output: null, ...llmPrice(model) },
      google: { per_million: prices.googlePerMillionChars },
      deepl: { per_million: prices.deeplPerMillionChars },
      amazon: { per_million: prices.amazonPerMillionChars, detect_per_unit: prices.amazonDetectPerUnit },
    },
    prices_fetched_at: prices.fetchedAt,
    months,
    calls: calls.map((c) => ({ ...c, engine_name: engineName(c.engine), cost: cost(c) })),
  };
}

import { HttpError } from './net.js';
import { parse } from './parse.js';
import { HTML_MAX_CHARS } from './limits.js';
import { db } from './db.js';
import { prices, llmPrice, tokenCost } from './pricing.js';
import { getTranslateEngine, getLlmModel, engineName, llmProviderName, savedIn, NONE } from './settings.js';
import { t } from './i18n.js';
import { TranslateError } from './translate-error.js';
import { llm } from './translate-llm.js';
import { google } from './translate-google.js';
import { deepl } from './translate-deepl.js';

export { TranslateError } from './translate-error.js';

const ENGINES = { llm, google, deepl };
// Only what is sent counts. A longer body is translated up to here, and the screen says so
export const MAX_BODY_CHARS = 100_000;
// Text after a code block that is not sent starts a new request, and the LLM is billed for the instructions sent with each one
export const MAX_BODY_REQUESTS = 200;
// Each partial translation is sanitized and sent whole, so a huge body (code that is not translated counts here) waits for the end
const PARTIAL_MAX_CHARS = 1_000_000;

// A body whose translation finishes after the row moved to another language is dropped, so one row never holds two languages
export function saveTranslatedBody(articleId, full, { html, cut }, language) {
  const [column, cutColumn] = full ? ['translated_full_html', 'translated_full_cut'] : ['translated_html', 'translated_cut'];
  const { changes } = db
    .prepare(`UPDATE articles SET ${column} = ?, ${cutColumn} = ? WHERE id = ? AND COALESCE(translation_lang, ?) = ?`)
    .run(html, cut ? 1 : 0, articleId, savedIn(null), language);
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
  const name = err.engine === 'llm' ? llmProviderName(err.model ?? getLlmModel()) : err.engine ? engineName(err.engine) : '';
  return [name, err.status ?? err.$metadata?.httpStatusCode ?? err.name].filter(Boolean).join(' ');
}

const parseBody = (task, args) =>
  parse(task, args).catch((err) => {
    throw err instanceof HttpError ? new TranslateError(err.message) : err;
  });

// Passes on the translation from the start up to the first chunk still missing, each time it grows. One is sanitized at a time, and those that pile up meanwhile are skipped
function partialSender(pieces, baseUrl, maxChars, onPartial) {
  const done = new Map();
  const total = pieces.filter((piece) => 'html' in piece).length;
  let sent = 0;
  let busy = false;
  let stopped = false;
  const ready = () => {
    let index = 0;
    let joined = '';
    for (const piece of pieces) {
      if (!('html' in piece)) joined += piece.literal;
      else if (done.has(index)) joined += `${done.get(index++)}\n`;
      else break;
    }
    return { count: index, joined };
  };
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      while (!stopped) {
        const { count, joined } = ready();
        if (count === sent || count === total || joined.length > PARTIAL_MAX_CHARS) break;
        const html = await parseBody('clean', [joined, baseUrl, maxChars]);
        sent = count;
        if (!stopped) onPartial(html);
      }
    } catch {
      // The whole translation is sanitized too, and reports the reason
      stopped = true;
    }
    busy = false;
  };
  return {
    add(index, text) {
      done.set(index, text);
      run();
    },
    stop() {
      stopped = true;
    },
  };
}

// Sanitize the translated HTML once more before saving. onPartial gets the sanitized beginning of it while the rest is being translated
export function translateHtml(html, baseUrl, meta, target = 'ja', onPartial = null) {
  return recorded(meta, 'body', async (engine, use) => {
    // Read before the wait for the split, during which the setting can change
    const model = getLlmModel();
    const { pieces, cut } = await parseBody('split', [html, engine.maxChunkBytes, MAX_BODY_CHARS, MAX_BODY_REQUESTS, engine.chunkBytes]);
    // The size of the original is added, so that a body saved before the limit existed is not paid for and then refused
    const maxChars = html.length + HTML_MAX_CHARS;
    const partial = onPartial && partialSender(pieces, baseUrl, maxChars, onPartial);
    const chunks = pieces.filter((piece) => 'html' in piece).map((piece) => piece.html);
    const translated = await engine.html(chunks, target, use, model, (i, text) => partial?.add(i, text)).finally(() => partial?.stop());
    let index = 0;
    const joined = pieces.map((piece) => ('html' in piece ? `${translated[index++]}\n` : piece.literal)).join('');
    return { html: await parseBody('clean', [joined, baseUrl, maxChars]), cut };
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

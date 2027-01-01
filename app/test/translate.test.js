// Requests to the translation engines (Bedrock, Google, DeepL) are stubbed and never actually made
import './helpers/env-bedrock.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/db.js';
import { Hono } from 'hono';
import { stubFetch } from './helpers/fetch.js';
import { installAiApi } from '../server/api-ai.js';
import { translateTitle, translateHtml, saveTranslatedBody, MAX_BODY_CHARS, usageReport, TranslateError } from '../server/translate.js';
import { HTML_MAX_CHARS } from '../server/limits.js';
import { splitHtml } from '../server/split-html.js';
import { TRANSLATE_ENGINES, NONE, getTranslateEngine, setTranslateEngine, isEngineAvailable, engineName, setLlmModel } from '../server/settings.js';
import { MODEL, chooseLlm } from './helpers/llm.js';

let net;
beforeEach(() => {
  db.exec("DELETE FROM translate_calls; INSERT OR REPLACE INTO settings (key, value) VALUES ('language', 'ja')");
  chooseLlm();
});
afterEach(() => {
  net?.restore();
  net = null;
  delete process.env.GOOGLE_TRANSLATE_API_KEY;
  delete process.env.DEEPL_API_KEY;
});
const calls = () => db.prepare('SELECT * FROM translate_calls ORDER BY id').all();

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const message = (text, over = {}) => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: MODEL,
  content: [{ type: 'text', text }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 1000, output_tokens: 400 },
  ...over,
});
const bodyOf = (call) => JSON.parse(call.init.body);
const header = (call, name) => new Headers(call.init.headers).get(name);
const meta = { source: 'article', label: 't' };

test('translation engine is none, LLM, Google or DeepL; it starts as none, and an engine without an API key cannot be selected', () => {
  assert.deepEqual(TRANSLATE_ENGINES.map((e) => e.id), ['llm', 'google', 'deepl']);
  db.exec("DELETE FROM settings WHERE key = 'translate_engine'");
  assert.equal(getTranslateEngine(), NONE);
  assert.deepEqual(['llm', 'google', 'deepl'].map((id) => isEngineAvailable(id)), [true, false, false]);
  assert.equal(setTranslateEngine('deepl'), false);
  assert.equal(setTranslateEngine('unknown'), false);
  assert.equal(setTranslateEngine('llm'), true);
  assert.equal(getTranslateEngine(), 'llm');

  process.env.DEEPL_API_KEY = 'key';
  assert.equal(setTranslateEngine('deepl'), true);
  assert.equal(getTranslateEngine(), 'deepl');
  delete process.env.DEEPL_API_KEY;
  assert.equal(getTranslateEngine(), NONE, 'an engine whose API key was removed is treated as none');
  assert.equal(setTranslateEngine(NONE), true);
});

test('the LLM engine can be selected only while an LLM model is chosen; setting the model to none also sets an LLM engine to none, and choosing a model later does not bring it back', () => {
  try {
    assert.equal(getTranslateEngine(), 'llm');
    setLlmModel(NONE);
    assert.equal(isEngineAvailable('llm'), false);
    assert.equal(setTranslateEngine('llm'), false);
    assert.equal(getTranslateEngine(), NONE);
    setLlmModel(MODEL);
    assert.equal(getTranslateEngine(), NONE);

    process.env.DEEPL_API_KEY = 'key';
    setTranslateEngine('deepl');
    setLlmModel(NONE);
    assert.equal(getTranslateEngine(), 'deepl', 'an engine other than LLM is left as it is');
  } finally {
    chooseLlm();
  }
});

test('LLM: the model is fixed for one article; setting it to none while the body is being translated does not break the remaining chunks', async () => {
  const paragraph = `<p>${'x'.repeat(6 * 1024)}</p>`;
  net = stubFetch(() => {
    setLlmModel(NONE);
    return json(message('<p>y</p>'));
  });
  const { html: result } = await translateHtml(paragraph.repeat(6), 'https://example.com/', meta, 'ja');
  assert.equal(net.calls.length, 6);
  assert.ok(net.calls.every((c) => decodeURIComponent(c.url).includes(MODEL)));
  assert.equal((result.match(/<p>y<\/p>/g) || []).length, 6);
});

test('with no translation engine chosen, a translation is refused without calling anything and nothing is recorded', async () => {
  setTranslateEngine(NONE);
  net = stubFetch(() => json(message('x')));
  await assert.rejects(translateTitle('Hello', meta, 'ja'), TranslateError);
  assert.equal(net.calls.length, 0);
  assert.deepEqual(calls(), []);
});

test('Amazon Translate was removed: it cannot be selected, a saved selection is treated as none, and only its name for records remains', () => {
  assert.equal(isEngineAvailable('amazon'), false);
  assert.equal(setTranslateEngine('amazon'), false);
  db.prepare("UPDATE settings SET value = 'amazon' WHERE key = 'translate_engine'").run();
  assert.equal(getTranslateEngine(), NONE);
  assert.equal(engineName('amazon'), 'Amazon Translate');
});

test('translates into Japanese when no target language is given, and records the source, part and label (up to 200 characters)', async () => {
  net = stubFetch(() => json(message('<lang>fr</lang><translation>Konnichiwa</translation>')));
  await translateTitle('Bonjour', { source: 'article', label: 'A'.repeat(300) });
  await translateHtml('<p>Bonjour</p>', 'https://example.com/', { source: 'article', label: 'b' });
  for (const call of net.calls) assert.match(bodyOf(call).system, /into Japanese/);
  assert.deepEqual(calls().map((c) => [c.source, c.part, c.label, c.error]), [
    ['article', 'title', 'A'.repeat(200), null],
    ['article', 'body', 'b', null],
  ]);
});

test('LLM: the title is translated by the Bedrock model, which also reports the source language; the model and token counts are recorded', async () => {
  net = stubFetch(() => json(message('<lang>EN</lang>\n<translation>Konnichiwa, sekai</translation>')));
  assert.deepEqual(await translateTitle('Hello world', meta, 'ja'), { text: 'Konnichiwa, sekai', source: 'en' });

  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, `https://bedrock-runtime.ap-northeast-1.amazonaws.com/model/${MODEL}/invoke`);
  const body = bodyOf(net.calls[0]);
  assert.match(body.system, /into Japanese/);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.equal(body.messages[0].content, '<title>Hello world</title>');
  // Parameters that make Sonnet 5.6 return 400 are not sent
  for (const key of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) assert.equal(key in body, false, key);

  const [call] = calls();
  assert.deepEqual(
    { engine: call.engine, model: call.model, part: call.part, chars: call.chars, requests: call.requests, input: call.input_tokens, output: call.output_tokens },
    { engine: 'llm', model: MODEL, part: 'title', chars: '<title>Hello world</title>'.length, requests: 1, input: 1000, output: 400 },
  );
});

test('LLM: a title cannot close the tag it is wrapped in, and a <title> written in it is put back in the translation', async () => {
  net = stubFetch(() => json(message('<lang>en</lang>\n<translation>‹title> no tsukaikata, Vec<T></translation>')));
  assert.deepEqual(await translateTitle('Using <title> </title> Vec<T>', meta, 'ja'), { text: '<title> no tsukaikata, Vec<T>', source: 'en' });
  assert.equal(bodyOf(net.calls[0]).messages[0].content, '<title>Using ‹title> ‹/title> Vec<T></title>');
});

test('LLM: the < of a tag is put back also when its name was translated, but a ‹ of the title or of the translation is left as it is', async () => {
  const translated = async (title, translation) => {
    net?.restore();
    net = stubFetch(() => json(message(`<lang>en</lang>\n<translation>${translation}</translation>`)));
    return (await translateTitle(title, meta, 'ja')).text;
  };
  assert.equal(await translated('<Title TBD> Notes', '‹Mitei> Noto'), '<Mitei> Noto');
  assert.equal(await translated('Why </translation> breaks', 'Naze ‹/translation> ka'), 'Naze </translation> ka');
  assert.equal(bodyOf(net.calls[0]).messages[0].content, '<title>Why ‹/translation> breaks</title>');
  assert.equal(await translated('Using ‹title› in prose', 'Using ‹title› in prose'), 'Using ‹title› in prose');
  assert.equal(await translated('The <title> tag and ‹SEO›', 'La balise ‹title> et ‹SEO›'), 'La balise <title> et ‹SEO›');
  assert.equal(await translated('Fix the <title> tag ‹ My Blog', 'Corriger ‹title> ‹ My Blog'), 'Corriger <title> ‹ My Blog');
  assert.equal(await translated('Das ‹<title>›-Tag', 'Le tag ‹‹title>›'), 'Le tag ‹<title>›');
  assert.equal(await translated('The <title> tag', 'La balise ‹title›'), 'La balise <title>');
  assert.equal(await translated('The "title" attribute', "L'attribut ‹title›"), "L'attribut ‹title›");
});

test('LLM: a title reply not in the expected format is used whole as the translation, leaving the source language unknown', async () => {
  net = stubFetch(() => json(message('Konnichiwa')));
  assert.deepEqual(await translateTitle('Hello', meta, 'ja'), { text: 'Konnichiwa', source: null });
});

test('LLM: the body is split into chunks of about 3KB and code blocks (pre) are returned as is without being sent; unrequested wrappers are stripped and the returned HTML is sanitized', async () => {
  const paragraph = `<p>${'x'.repeat(3 * 1024)}</p>`;
  net = stubFetch((url, init) => {
    const source = JSON.parse(init.body).messages[0].content.replace(/^<source>\n|\n<\/source>$/g, '');
    return json(message('```html\n' + source + '<script>alert(1)</script>\n```'));
  });
  const { html: result } = await translateHtml(`${paragraph.repeat(5)}<pre><code>npm install</code></pre>`, 'https://example.com/', meta, 'en');

  assert.equal(net.calls.length, 5, 'one for each 3KB paragraph');
  assert.match(bodyOf(net.calls[0]).system, /into English/);
  assert.ok(net.calls.every((call) => !bodyOf(call).messages[0].content.includes('<pre')), 'pre is not translated, so it is not sent (sending it would be billed)');
  assert.equal((result.match(/<p>/g) || []).length, 5);
  assert.match(result, /<pre><code>npm install<\/code><\/pre>/);
  assert.doesNotMatch(result, /```|<script|<source>|translate=/);

  const [call] = calls();
  assert.deepEqual([call.engine, call.part, call.requests, call.input_tokens, call.output_tokens], ['llm', 'body', 5, 5000, 2000]);
});

test('LLM: a refusal or a truncated translation is not used; it becomes an error and is recorded', async () => {
  net = stubFetch(() => json(message('', { content: [], stop_reason: 'refusal' })));
  await assert.rejects(translateTitle('Hello', meta), (err) => err instanceof TranslateError && /declined to translate/.test(err.message));
  net.restore();
  net = stubFetch(() => json(message('<p>cut off here', { stop_reason: 'max_tokens' })));
  await assert.rejects(translateHtml('<p>Hello</p>', 'https://example.com/', meta), (err) => err instanceof TranslateError && /got cut off/.test(err.message));

  assert.deepEqual(calls().map((c) => [c.engine, c.input_tokens > 0, Boolean(c.error)]), [['llm', true, true], ['llm', true, true]]);
});

test('LLM: a Bedrock error fails with the status code and the engine identifiable, and is recorded with 0 tokens', async () => {
  net = stubFetch(() => json({ type: 'error', error: { type: 'permission_error', message: 'not authorized' } }, 403));
  await assert.rejects(translateTitle('Hello', meta), (err) => err.status === 403 && err.engine === 'llm');
  const [call] = calls();
  assert.deepEqual([call.engine, call.model, call.input_tokens, call.requests], ['llm', MODEL, 0, 1]);
  assert.match(call.error, /not authorized/);
});

test('LLM: when an Anthropic model is selected, the Anthropic API translates and the estimated cost uses the unit price of that model', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
  try {
    setLlmModel('claude-opus-5-6');
    net = stubFetch(() => json(message('<lang>en</lang><translation>Konnichiwa</translation>', { model: 'claude-opus-5-6' })));
    assert.deepEqual(await translateTitle('Hello', meta, 'ja'), { text: 'Konnichiwa', source: 'en' });
    assert.equal(net.calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(header(net.calls[0], 'authorization'), 'Bearer sk-ant-test');
    assert.equal(bodyOf(net.calls[0]).model, 'claude-opus-5-6');

    const [call] = calls();
    assert.deepEqual([call.engine, call.model, call.input_tokens, call.output_tokens], ['llm', 'claude-opus-5-6', 1000, 400]);
    assert.ok(Math.abs(usageReport().calls[0].cost - (1000 * 4 + 400 * 20) / 1e6) < 1e-12, 'Opus 5.6 costs 4 dollars input and 20 dollars output per million tokens');
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    chooseLlm();
  }
});

test('Google: sends the API key in a header and receives the source language Google detected; the body is sent as HTML in chunks of 20KB or less', async () => {
  process.env.GOOGLE_TRANSLATE_API_KEY = 'google-key';
  setTranslateEngine('google');
  net = stubFetch((url, init) => {
    const { q } = JSON.parse(init.body);
    return json({ data: { translations: [{ translatedText: `translated:${q[0]}`, detectedSourceLanguage: 'en' }] } });
  });
  assert.deepEqual(await translateTitle('Hello', meta, 'ja'), { text: 'translated:Hello', source: 'en' });
  const paragraph = `<p>${'x'.repeat(8 * 1024)}</p>`;
  const { html: result } = await translateHtml(`${paragraph.repeat(3)}<pre>code</pre>`, 'https://example.com/', meta, 'ja');

  assert.equal(net.calls[0].url, 'https://translation.googleapis.com/language/translate/v2', 'the key is not put in the URL');
  assert.equal(header(net.calls[0], 'x-goog-api-key'), 'google-key');
  assert.deepEqual(bodyOf(net.calls[0]), { q: ['Hello'], target: 'ja', format: 'text' });
  assert.equal(net.calls.length, 3, 'one call for the title and two for the body');
  assert.deepEqual([bodyOf(net.calls[1]).target, bodyOf(net.calls[1]).format], ['ja', 'html']);
  assert.doesNotMatch(bodyOf(net.calls[2]).q[0], /<pre/, 'pre is not translated, so it is not sent');
  assert.match(result, /<pre>code<\/pre>/);
  assert.equal((result.match(/<p>/g) || []).length, 3);

  assert.deepEqual(calls().map((c) => [c.engine, c.part, c.requests, c.input_tokens]), [
    ['google', 'title', 1, 0],
    ['google', 'body', 2, 0],
  ]);
  assert.equal(calls()[0].chars, 5);
});

test('DeepL: picks the endpoint by key type and sends the target language in DeepL notation; the body is sent as HTML', async () => {
  process.env.DEEPL_API_KEY = 'deepl-key:fx';
  setTranslateEngine('deepl');
  net = stubFetch((url, init) => {
    const { text } = JSON.parse(init.body);
    return json({ translations: [{ detected_source_language: 'JA', text: `translated:${text[0]}` }] });
  });
  assert.deepEqual(await translateTitle('Konnichiwa', meta, 'en'), { text: 'translated:Konnichiwa', source: 'ja' });
  await translateHtml('<p>Konnichiwa</p>', 'https://example.com/', meta, 'ja');

  assert.equal(net.calls[0].url, 'https://api-free.deepl.com/v2/translate', 'free plan key (ending in :fx)');
  assert.equal(header(net.calls[0], 'authorization'), 'DeepL-Auth-Key deepl-key:fx');
  assert.deepEqual(bodyOf(net.calls[0]), { text: ['Konnichiwa'], target_lang: 'EN-US' });
  assert.deepEqual(bodyOf(net.calls[1]), { text: ['<p>Konnichiwa</p>'], target_lang: 'JA', tag_handling: 'html' });

  process.env.DEEPL_API_KEY = 'deepl-pro-key';
  await translateTitle('Bonjour', meta, 'ja');
  assert.equal(net.calls[2].url, 'https://api.deepl.com/v2/translate');
  assert.deepEqual(calls().map((c) => c.engine), ['deepl', 'deepl', 'deepl']);
});

test('a Google or DeepL error fails with the service name and status code as the reason, and what was sent is recorded', async () => {
  process.env.GOOGLE_TRANSLATE_API_KEY = 'google-key';
  process.env.DEEPL_API_KEY = 'deepl-key';
  net = stubFetch((url) => json({ error: 'x' }, url.includes('deepl') ? 456 : 403));
  setTranslateEngine('google');
  await assert.rejects(translateTitle('Hello', meta), (err) => err instanceof TranslateError && err.message === 'Google Cloud Translation 403');
  setTranslateEngine('deepl');
  await assert.rejects(translateTitle('Hello', meta), (err) => err instanceof TranslateError && err.message === 'DeepL 456');
  assert.deepEqual(calls().map((c) => [c.engine, c.chars, c.error]), [['google', 5, 'Google Cloud Translation 403'], ['deepl', 5, 'DeepL 456']]);
});

test('a body whose single element exceeds the limit keeps the tag of that element and is split at the boundaries of its child elements', () => {
  const paragraph = `<p>${'x'.repeat(40)}</p>`;
  const { pieces } = splitHtml(`<div class="page">${paragraph.repeat(4)}</div><p>tail</p>`, 100);
  assert.deepEqual(pieces, [
    { literal: '<div class="page">' },
    { html: paragraph.repeat(2) },
    { html: paragraph.repeat(2) },
    { literal: '</div>' },
    { html: '<p>tail</p>' },
  ]);
});

test('a part over the limit that cannot be split further is returned untranslated; tables and quotes over the limit are split at inner boundaries', () => {
  const long = `<p>${'<b>x</b>'.repeat(30)}</p>`;
  assert.deepEqual(splitHtml(`<p>head</p>${long}<p>tail</p>`, 100).pieces, [{ html: '<p>head</p>' }, { literal: long }, { html: '<p>tail</p>' }]);
  assert.deepEqual(splitHtml('y'.repeat(200), 100).pieces, [{ literal: 'y'.repeat(200) }]);

  const row = `<tr><td>${'x'.repeat(40)}</td></tr>`;
  const small = `<table><tbody>${row}</tbody></table>`;
  assert.deepEqual(splitHtml(small, 100).pieces, [{ html: small }]);
  assert.deepEqual(splitHtml(`<table><tbody>${row.repeat(3)}</tbody></table>`, 120).pieces, [
    { literal: '<table>' },
    { literal: '<tbody>' },
    { html: row.repeat(2) },
    { html: row },
    { literal: '</tbody>' },
    { literal: '</table>' },
  ]);
});

test('code blocks (pre) are returned as is without joining a translated chunk; an element containing a large pre is split even when within the limit', () => {
  const big = `<pre translate="no"><code translate="no">${'x'.repeat(2000)}</code></pre>`;
  assert.deepEqual(splitHtml(`<p>a</p><pre><code>${'x'.repeat(2000)}</code></pre><p>b</p>`, 8192).pieces, [{ html: '<p>a</p>' }, { literal: big }, { html: '<p>b</p>' }]);
  assert.deepEqual(splitHtml(`<div><p>a</p><pre><code>${'x'.repeat(2000)}</code></pre><p>b</p></div>`, 8192).pieces, [
    { literal: '<div>' },
    { html: '<p>a</p>' },
    { literal: big },
    { html: '<p>b</p>' },
    { literal: '</div>' },
  ]);
  const small = '<div><p>a</p><pre translate="no">npm i</pre></div>';
  assert.deepEqual(splitHtml('<div><p>a</p><pre>npm i</pre></div>', 8192).pieces, [{ html: small }]);
});

test('LLM: when one body chunk fails the remaining chunks are not sent, and the tokens of those already sent are recorded', async () => {
  const html = Array.from({ length: 12 }, (_, i) => `<p>${i} ${'x'.repeat(7 * 1024)}</p>`).join('');
  let n = 0;
  net = stubFetch(async () => {
    const mine = ++n;
    // Only the second is truncated. The other 7 respond after it
    if (mine !== 2) await new Promise((resolve) => setTimeout(resolve, 30));
    return json(mine === 2 ? message('<p>cut off here', { stop_reason: 'max_tokens' }) : message('<p>translated</p>'));
  });
  await assert.rejects(translateHtml(html, 'https://example.com/', meta), (err) => err instanceof TranslateError && /got cut off/.test(err.message));
  assert.equal(net.calls.length, 8, 'the remaining 4 are not sent once the failure is known');
  const [call] = calls();
  assert.deepEqual([call.requests, call.input_tokens, call.output_tokens, Boolean(call.error)], [8, 8000, 3200, true], 'all 8 that were sent are recorded');
});

test('usage is aggregated by month, source and engine, and the estimated cost uses the unit price of the engine used (tokens for LLM, characters for Google and DeepL)', () => {
  const insert = db.prepare(
    'INSERT INTO translate_calls (at, source, part, label, engine, model, chars, requests, detect_units, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
  );
  // Straddles a month boundary in Japan time (the same January 31 in UTC)
  const january = Date.UTC(2026, 0, 31, 14, 0);
  insert.run(january, 'article', 'body', 'llm', 'llm', MODEL, 3000, 0, 1_000_000, 100_000);
  insert.run(january, 'article', 'body', 'google', 'google', null, 500_000, 0, 0, 0);
  insert.run(january, 'article', 'title', 'deepl', 'deepl', null, 200_000, 0, 0, 0);
  insert.run(january, 'x', 'body', 'amazon', 'amazon', null, 1_000_000, 10_000, 0, 0);
  insert.run(Date.UTC(2026, 0, 31, 16, 0), 'article', 'title', 'feb', 'google', null, 100_000, 0, 0, 0);
  const report = usageReport();

  assert.deepEqual(report.months.map((m) => [m.month, m.translations, m.chars, m.cost]), [
    ['2026-02', 1, 100_000, 2],
    ['2026-01', 4, 1_703_000, 34],
  ]);
  const january2026 = report.months[1];
  assert.deepEqual(january2026.engines.map((e) => [e.engine, e.name, e.cost]), [
    ['amazon', 'Amazon Translate', 16],
    ['google', 'Google Cloud Translation', 10],
    ['deepl', 'DeepL', 5],
    ['llm', 'LLM', 3],
  ], 'ordered by character count, largest first');
  assert.deepEqual(january2026.sources.map((s) => [s.source, s.translations, s.cost]), [['x', 1, 16], ['article', 3, 18]]);
  assert.deepEqual(report.calls.map((c) => c.label), ['feb', 'amazon', 'deepl', 'google', 'llm'], 'history is newest first');
  assert.deepEqual(report.prices, {
    llm: { model: MODEL, input: 2, output: 10 },
    google: { per_million: 20 },
    deepl: { per_million: 25 },
    amazon: { per_million: 15, detect_per_unit: 0.0001 },
  });
});

test('a body translated into a language the row has since left is not saved; one in the language of the row is', () => {
  const feedId = Number(db.prepare("INSERT INTO feeds (url, created_at) VALUES ('http://203.0.113.20/lang.xml', 0)").run().lastInsertRowid);
  const insert = (guid, lang) =>
    Number(db.prepare('INSERT INTO articles (feed_id, guid, title, published_at, created_at, translation_lang) VALUES (?, ?, ?, 0, 0, ?)').run(feedId, guid, guid, lang).lastInsertRowid);
  const body = (id) => ({ ...db.prepare('SELECT translated_html, translated_full_html FROM articles WHERE id = ?').get(id) });

  const moved = insert('moved', 'en');
  assert.equal(saveTranslatedBody(moved, false, { html: '<p>日本語</p>', cut: false }, 'ja'), false);
  assert.deepEqual(body(moved), { translated_html: null, translated_full_html: null });
  assert.equal(saveTranslatedBody(moved, true, { html: '<p>English</p>', cut: false }, 'en'), true);
  assert.deepEqual(body(moved), { translated_html: null, translated_full_html: '<p>English</p>' });

  const unrecorded = insert('unrecorded', null);
  assert.equal(saveTranslatedBody(unrecorded, false, { html: '<p>English</p>', cut: false }, 'en'), false);
  assert.equal(saveTranslatedBody(unrecorded, false, { html: '<p>日本語</p>', cut: false }, 'ja'), true, 'a row with no language recorded was made in Japanese');
  db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
});

test('a body longer than the limit is translated up to it and marked as cut; what is not sent does not count', () => {
  const p = `<p>${'x'.repeat(93)}</p>`;
  assert.equal(p.length, 100);
  assert.deepEqual(splitHtml(p.repeat(3), 100, 300), { pieces: Array(3).fill({ html: p }), cut: false });
  assert.deepEqual(splitHtml(`<div>${p.repeat(3)}</div><p>rest</p>`, 100, 250), {
    pieces: [{ literal: '<div>' }, { html: p }, { html: p }, { literal: '</div>' }],
    cut: true,
  });
  const pre = `<pre>${'y'.repeat(400)}</pre>`;
  assert.equal(splitHtml(`${p}${pre}${p}`, 1000, 200).cut, false);
});

test('whether the translation was cut is saved with the body it belongs to', () => {
  const feedId = Number(db.prepare("INSERT INTO feeds (url, created_at) VALUES ('http://203.0.113.20/cut.xml', 0)").run().lastInsertRowid);
  const id = Number(db.prepare("INSERT INTO articles (feed_id, guid, published_at, created_at, translation_lang) VALUES (?, 'cut', 0, 0, 'en')").run(feedId).lastInsertRowid);
  saveTranslatedBody(id, true, { html: '<p>a</p>', cut: true }, 'en');
  saveTranslatedBody(id, false, { html: '<p>b</p>', cut: false }, 'en');
  assert.deepEqual({ ...db.prepare('SELECT translated_cut, translated_full_cut FROM articles WHERE id = ?').get(id) }, { translated_cut: 0, translated_full_cut: 1 });
  db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
});

test('the limit of one article is 100,000 characters', () => {
  assert.equal(MAX_BODY_CHARS, 100_000);
  const p = `<p>${'word '.repeat(200)}</p>`;
  const { pieces, cut } = splitHtml(p.repeat(300), 8192, MAX_BODY_CHARS);
  assert.equal(cut, true);
  assert.ok(pieces.reduce((sum, piece) => sum + piece.html.length, 0) <= MAX_BODY_CHARS);
});

test('a body split into many pieces by code blocks is translated up to 200 requests and marked as cut', async () => {
  net = stubFetch(() => json(message('<p>translated</p>')));
  const piece = '<p>a</p><pre>b</pre>';
  const whole = await translateHtml(piece.repeat(200), 'https://example.com/', meta);
  assert.deepEqual([net.calls.length, whole.cut], [200, false]);
  const long = await translateHtml(piece.repeat(250), 'https://example.com/', meta);
  assert.deepEqual([net.calls.length, long.cut], [400, true]);
  assert.equal(long.html.match(/translated/g).length, 200);
});

test('text that fits in the last request is still sent', () => {
  assert.deepEqual(splitHtml('<p>a</p><pre>b</pre><p>c</p><p>d</p><pre>e</pre>', 1000, Infinity, 2), {
    pieces: [{ html: '<p>a</p>' }, { literal: '<pre translate="no">b</pre>' }, { html: '<p>c</p><p>d</p>' }, { literal: '<pre translate="no">e</pre>' }],
    cut: false,
  });
});

test('a line break or an image between code blocks is not sent and does not use up the requests', () => {
  const img = '<img loading="lazy" src="https://a.example/a.png">';
  const { pieces, cut } = splitHtml(`${`<pre>b</pre><br>${img}`.repeat(5)}<p>end</p>`, 1000, Infinity, 1);
  assert.equal(cut, false);
  assert.deepEqual(pieces.filter((piece) => 'html' in piece), [{ html: '<p>end</p>' }]);
  assert.equal(pieces.filter((piece) => piece.literal?.startsWith('<img')).length, 5);
});

test('whitespace past the limit of one article is returned as is without being sent', () => {
  const p = `<p>${'x'.repeat(93)}</p>`;
  const blank = ' '.repeat(50);
  assert.deepEqual(splitHtml(`${p}${p}${blank}`, 1000, 200), { pieces: [{ html: p + p }, { literal: blank }], cut: false });
});

test('whitespace that is not sent does not use up the limit of one article', () => {
  const blank = ' '.repeat(1000);
  const pre = `<pre>${'y'.repeat(10)}</pre>`;
  const { pieces, cut } = splitHtml(`${`${blank}${pre}`.repeat(5)}<p>Hello</p>`, 8192, 2000);
  assert.equal(cut, false);
  assert.deepEqual(pieces.filter((piece) => 'html' in piece), [{ html: '<p>Hello</p>' }]);
});

test('LLM: the model is the one chosen when the translation started, even if it changes while the body is being split', async () => {
  net = stubFetch(() => json(message('<p>y</p>')));
  const translating = translateHtml('<p>x</p>', 'https://example.com/', meta, 'ja');
  setLlmModel(NONE);
  await translating;
  assert.equal(net.calls.length, 1);
  assert.ok(decodeURIComponent(net.calls[0].url).includes(MODEL));
  assert.equal(calls()[0].model, MODEL);
});

test('a translation whose links make it too long is refused with a reason, and a long original is not', async () => {
  const base = `https://a.example/${'p'.repeat(1900)}/`;
  net = stubFetch(() => json(message('<a href=a>x</a>'.repeat(6000))));
  await assert.rejects(translateHtml('<p>Hello</p>', base, meta), (err) => err instanceof TranslateError && /too large/.test(err.message));
  net.restore();
  net = stubFetch(() => json(message('<p>translated</p>')));
  const long = `<pre>${'x'.repeat(HTML_MAX_CHARS)}</pre>`;
  assert.ok((await translateHtml(`${long}<p>Hello</p>`, base, meta)).html.length > HTML_MAX_CHARS);
});

test('a chunk is filled up to its own size, while one longer paragraph and the text beside inline elements are kept whole up to the limit', () => {
  const p = `<p>${'x'.repeat(93)}</p>`;
  const long = `<p>${'y'.repeat(493)}</p>`;
  const sent = (html) => splitHtml(html, 1000, Infinity, Infinity, 200).pieces.filter((piece) => 'html' in piece).map((piece) => piece.html);
  assert.deepEqual(sent(p.repeat(3) + long), [p + p, p, long]);
  assert.deepEqual(sent(`<div>${p.repeat(4)}</div>`), [p + p, p + p], 'a container is opened');
  const inline = `<div>${`${'z'.repeat(100)}<b>b</b>`.repeat(4)}</div>`;
  assert.deepEqual(sent(inline), [inline]);
});

test('a long body of wide characters is sent in larger chunks rather than being cut by the limit on requests', () => {
  const p = `<p>${'あ'.repeat(600)}</p>`;
  const count = Math.floor(MAX_BODY_CHARS / p.length);
  const { pieces, cut } = splitHtml(p.repeat(count), 8192, MAX_BODY_CHARS, 200, 3072);
  assert.equal(cut, false);
  assert.ok(pieces.length <= 100, `${pieces.length} requests`);
});

test('a body whose code blocks use up the requests with small chunks is split into large ones before anything is left out', () => {
  const html = '<p>a</p><pre>b</pre>'.repeat(198) + `<p>${'x'.repeat(1024)}</p>`.repeat(6);
  const { pieces, cut } = splitHtml(html, 8192, MAX_BODY_CHARS, 200, 3072);
  assert.equal(cut, false);
  assert.equal(pieces.filter((piece) => 'html' in piece).length, 199);
  assert.equal(splitHtml(html + html, 8192, MAX_BODY_CHARS, 200, 3072).cut, true);
});

const until = async (check) => {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), 'timed out');
};
// Each request waits until the test answers it. Chunks are told apart by the first letter of their text
const answerByHand = () => {
  const waiting = new Map();
  net = stubFetch((url, init) => {
    const { content } = JSON.parse(init.body).messages[0];
    const name = content.startsWith('<title>') ? 'title' : content.match(/<p>(\w)/)[1];
    return new Promise((resolve) => waiting.set(name, (text, over) => resolve(json(message(text, over)))));
  });
  return waiting;
};
const long = (letter) => `<p>${letter.repeat(3 * 1024)}</p>`;

test('the translation is passed on from the start as its chunks arrive, without skipping one that is missing, sanitized and with its tags closed', async () => {
  const waiting = answerByHand();
  const partials = [];
  const translating = translateHtml(`<div>${long('a')}<pre>code</pre>${long('b')}${long('c')}${long('d')}</div>`, 'https://example.com/', meta, 'ja', (html) => partials.push(html));
  await until(() => waiting.size === 4);
  waiting.get('b')('<p>B</p>');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(partials, [], 'the first one is still missing');
  waiting.get('a')('<p>A<script>alert(1)</script></p>');
  await until(() => partials.length === 1);
  assert.equal(partials[0].replace(/\n/g, ''), '<div><p>A</p><pre>code</pre><p>B</p></div>');
  waiting.get('c')('<p>C</p>');
  await until(() => partials.length === 2);
  waiting.get('d')('<p>D</p>');
  const { html } = await translating;
  assert.equal(html.replace(/\n/g, ''), '<div><p>A</p><pre>code</pre><p>B</p><p>C</p><p>D</p></div>');
  assert.equal(partials.length, 2, 'the whole translation is returned, not passed on as a part');
});

const api = new Hono();
installAiApi(api);
api.onError((err, c) => c.json({ error: err.message }, err.status ?? 500));
let guid = 0;
const newArticle = (content) => {
  db.prepare("INSERT OR IGNORE INTO feeds (url, created_at) VALUES ('http://203.0.113.20/progress.xml', 0)").run();
  const { id } = db.prepare("SELECT id FROM feeds WHERE url = 'http://203.0.113.20/progress.xml'").get();
  return Number(db.prepare("INSERT INTO articles (feed_id, guid, title, content_html, published_at, created_at) VALUES (?, ?, 'Hello', ?, 0, 0)").run(id, `p${++guid}`, content).lastInsertRowid);
};
const ask = async (id) => {
  const res = await api.request(`/articles/${id}/translate`, { method: 'POST', body: '{}' });
  const events = [];
  const read = (async () => {
    let text = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, { stream: true });
      const lines = text.split('\n');
      text = lines.pop();
      events.push(...lines.map((line) => JSON.parse(line)));
    }
  })();
  return { status: res.status, events, read };
};

test('the API sends the title, the translation so far and then the saved article; a request that joins partway gets what there is and calls nothing', async () => {
  const waiting = answerByHand();
  const id = newArticle(long('a') + long('b'));
  const first = await ask(id);
  await until(() => waiting.has('title'));
  waiting.get('title')('<lang>en</lang><translation>T</translation>');
  await until(() => waiting.has('b'));
  waiting.get('a')('<p>A</p>');
  await until(() => first.events.length === 2);
  assert.deepEqual([first.events[0], first.events[1].html.trim()], [{ title: 'T' }, '<p>A</p>']);

  const second = await ask(id);
  await until(() => second.events.length === 1);
  assert.deepEqual([second.events[0].title, second.events[0].html.trim()], ['T', '<p>A</p>']);
  waiting.get('b')('<p>B</p>');
  await Promise.all([first.read, second.read]);
  for (const { events } of [first, second]) {
    const { article } = events.at(-1);
    assert.deepEqual([article.translated_title, article.translated_html.replace(/\n/g, '')], ['T', '<p>A</p><p>B</p>']);
  }
  assert.equal(net.calls.length, 3);
});

test('a failure partway ends with the reason, and the part that was shown is not saved', async () => {
  const waiting = answerByHand();
  const id = newArticle(long('a') + long('b'));
  const { events, read } = await ask(id);
  await until(() => waiting.has('title'));
  waiting.get('title')('<lang>en</lang><translation>T</translation>');
  await until(() => waiting.has('b'));
  waiting.get('a')('<p>A</p>');
  await until(() => events.length === 2);
  waiting.get('b')('<p>cut', { stop_reason: 'max_tokens' });
  await read;
  assert.match(events.at(-1).error, /got cut off/);
  assert.equal(db.prepare('SELECT translated_html FROM articles WHERE id = ?').get(id).translated_html, null);
});

test('an article that turns out to be in the translation language sends no title and no body, only the article', async () => {
  const waiting = answerByHand();
  const { events, read } = await ask(newArticle(long('a')));
  await until(() => waiting.has('title'));
  waiting.get('title')('<lang>ja</lang><translation>Hello</translation>');
  await read;
  assert.deepEqual([events.length, events[0].article.same_language, net.calls.length], [1, true, 1]);
});

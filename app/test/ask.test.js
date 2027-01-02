// Calls to the OpenAI API are stubbed and never actually made
import './helpers/env-bedrock.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/db.js';
import { stubFetch } from './helpers/fetch.js';
import { Hono } from 'hono';
import { installAiApi } from '../server/api-ai.js';
import { t } from '../server/i18n.js';
import { setLlmModel } from '../server/settings.js';
import { askArticles, askPage, clearAsk, excerpt, findArticles, parsePlan, MAX_ARTICLES, MAX_EXCERPT_CHARS, MAX_HISTORY_EXCHANGES, MAX_KEYWORDS, MAX_OVERVIEW_ARTICLES, PAGE_EXCHANGES } from '../server/ask.js';
import { ChatError } from '../server/chat.js';
import { usageReport } from '../server/summarize.js';

const MODEL = 'gpt-6.2-sol';
process.env.OPENAI_API_KEY = 'sk-openai-test';

const DAY = 24 * 3600_000;
const now = Date.now();
const feedId = Number(db.prepare("INSERT INTO feeds (url, title, created_at) VALUES ('http://127.0.0.1/ask.xml', 'Tech feed', ?)").run(now).lastInsertRowid);
let count = 0;
const article = (title, { html = '', snippet = '', published = now, full = null } = {}) =>
  Number(
    db
      .prepare('INSERT INTO articles (feed_id, guid, title, snippet, content_html, full_html, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(feedId, `g${++count}`, title, snippet, html, full, published, now).lastInsertRowid,
  );

const planReply = (plan, finish = 'stop') =>
  new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content: typeof plan === 'string' ? plan : JSON.stringify(plan) } }], usage: { prompt_tokens: 300, completion_tokens: 20 } }));
const answerReply = (text, finish = 'stop') =>
  new Response(
    [{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: finish }] }, { choices: [], usage: { prompt_tokens: 5000, completion_tokens: 80 } }]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
const bodyOf = (call) => JSON.parse(call.init.body);
const answerWith = (plan, text, finish) => stubFetch((_, init) => (JSON.parse(init.body).stream ? answerReply(text, finish) : planReply(plan)));
const ask = async (question = 'What is new in Kubernetes?', options = {}) => (await askArticles({ question, model: MODEL, onText: () => {}, ...options })).messages;
const askMessages = () => askPage().messages;
const api = new Hono();
installAiApi(api);
api.onError((err, c) => c.json({ error: err.message }, err.status ?? 500));
const askRoute = (model = MODEL) => {
  setLlmModel(model);
  return api.request('/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'What is new?' }) });
};
const calls = () => db.prepare('SELECT kind, label, input_tokens, output_tokens, error FROM summary_calls ORDER BY id').all().map((row) => ({ ...row }));
const everything = { from: null, to: null };

let net;
beforeEach(() => db.exec('DELETE FROM summary_calls; DELETE FROM ask_messages; DELETE FROM articles'));
afterEach(() => net?.restore());

test('a question makes two calls: the first turns it into search terms, the second answers from the articles found, and the cited ones are saved as sources', async () => {
  const k8s = article('Kubernetes 1.40 released', { html: '<p>Sidecars are <b>stable</b>.</p>' });
  db.prepare("UPDATE articles SET image_url = 'http://127.0.0.1/k8s.png' WHERE id = ?").run(k8s);
  const other = article('Budget plan', { html: '<p>Money.</p>' });
  net = answerWith({ search: true, keywords: ['Kubernetes', 'k8s'], from: null, to: null }, `Sidecars are stable [${k8s}]. Not a source [${other}] [99999].`);
  const pieces = [];
  let sent = null;
  const messages = await ask(undefined, { onText: (piece) => pieces.push(piece), onSources: (event) => (sent = event) });

  assert.equal(net.calls.length, 2);
  assert.match(bodyOf(net.calls[0]).messages[1].content, /<question>\nWhat is new in Kubernetes\?\n<\/question>/);
  const [system, question] = bodyOf(net.calls[1]).messages;
  assert.match(system.content, new RegExp(`<article id="${k8s}">\\n<title>Kubernetes 1.40 released</title>\\n<feed>Tech feed</feed>\\n<date>\\d{4}-\\d\\d-\\d\\d</date>\\nSidecars are stable`));
  assert.equal(system.content.includes('Budget plan'), false);
  assert.deepEqual(question, { role: 'user', content: 'What is new in Kubernetes?' });

  const source = { id: k8s, title: 'Kubernetes 1.40 released', feed: 'Tech feed' };
  assert.deepEqual(sent, { sources: [{ ...source, available: true, image_url: 'http://127.0.0.1/k8s.png' }], found: 1 });
  assert.equal(pieces.length, 1);
  assert.deepEqual(messages.map((m) => [m.role, m.sources]), [['user', []], ['assistant', [{ ...source, available: true, image_url: 'http://127.0.0.1/k8s.png' }]]]);
  assert.deepEqual(calls(), [
    { kind: 'ask_search', label: 'What is new in Kubernetes?', input_tokens: 300, output_tokens: 20, error: null },
    { kind: 'ask', label: 'What is new in Kubernetes?', input_tokens: 5000, output_tokens: 80, error: null },
  ]);
  const [month] = usageReport().months;
  assert.deepEqual([month.asks, month.chats, month.input_tokens], [1, 0, 5300]);

  db.prepare('DELETE FROM articles WHERE id = ?').run(k8s);
  assert.deepEqual(askMessages()[1].sources, [{ ...source, available: false, image_url: null }], 'the source of a deleted article is kept by name');
});

test('a match in the title counts more than one in the body, a rare keyword more than a common one, and text inside tags does not match', async () => {
  const body = article('Weekly notes', { html: '<p>Some words on Postgres.</p>' });
  const title = article('Postgres 20', { published: now - 5 * DAY });
  article('Link only', { html: '<a href="https://example.com/postgres">here</a>' });
  const full = article('Excerpt only', { html: '<p>Short.</p>', full: '<p>The full text names Postgres.</p>', published: now - DAY });
  assert.deepEqual(await findArticles({ keywords: ['postgres'], ...everything }), [title, body, full]);

  for (let i = 0; i < 30; i++) article(`Cloud ${i}`);
  const rare = article('Zig in practice');
  assert.equal((await findArticles({ keywords: ['cloud', 'zig'], ...everything }))[0], rare);
});

test('a short abbreviation does not match inside another word, and Japanese words are found without spaces around them', async () => {
  article('He said it again');
  const ai = article('生成AIの最新動向');
  assert.deepEqual(await findArticles({ keywords: ['AI'], ...everything }), [ai]);
  assert.deepEqual(await findArticles({ keywords: ['最新'], ...everything }), [ai]);
  assert.deepEqual(await findArticles({ keywords: ['C++ (('], ...everything }), [], 'a keyword is not read as a regular expression');
});

test('the body is searched as it reads: with its entities decoded and its line breaks as spaces', async () => {
  const company = article('Company', { html: '<p>News of AT&amp;T today.</p>' });
  const wrapped = article('Wrapped', { html: '<p>On machine\n  learning.</p>' });
  assert.deepEqual(await findArticles({ keywords: ['AT&T'], ...everything }), [company]);
  assert.deepEqual(await findArticles({ keywords: ['machine learning'], ...everything }), [wrapped]);
});

test('a term that is partly bold or linked is found, and the words of two paragraphs are not joined', async () => {
  const bold = article('Bold', { html: '<p>生成<strong>AI</strong>の動向</p>' });
  article('Paragraphs', { html: '<p>生成</p><p>AI</p>' });
  assert.deepEqual(await findArticles({ keywords: ['生成AI'], ...everything }), [bold]);
});

test('without a period, an article dated before 1970 is found too', async () => {
  const old = article('Moon landing', { published: Date.parse('1969-07-20') });
  assert.deepEqual(await findArticles({ keywords: ['moon'], ...everything }), [old]);
  assert.deepEqual(await findArticles({ keywords: [], ...everything }), [old]);
});

test(`all saved articles are searched, and the best ${MAX_ARTICLES} are used`, async () => {
  const oldest = article('Needle in the title', { published: now - 400 * DAY });
  db.exec('BEGIN');
  for (let i = 0; i < 450; i++) article(`Filler ${i}`, { html: i < 40 ? '<p>needle</p>' : '' });
  db.exec('COMMIT');
  const found = await findArticles({ keywords: ['needle'], ...everything });
  assert.equal(found.length, MAX_ARTICLES);
  assert.equal(found[0], oldest);
});

test('other work goes on between large articles while they are searched', async () => {
  db.exec('BEGIN');
  for (let i = 0; i < 60; i++) article(`Large ${i}`, { html: '<b>word</b> '.repeat(40_000) });
  db.exec('COMMIT');
  let turns = 0;
  let searching = true;
  const other = () => searching && (turns++, setImmediate(other));
  setImmediate(other);
  await findArticles({ keywords: ['needle', 'haystack'], ...everything });
  searching = false;
  assert.ok(turns > 0);
});

test(`only articles of the asked period are used; without keywords, the newest ${MAX_OVERVIEW_ARTICLES} are, with their beginning only`, async () => {
  const day = (n) => Date.parse('2026-12-10') + n * DAY;
  const inside = article('Inside', { published: day(0) + 12 * 3600_000, snippet: 'The beginning.', html: '<p>The beginning. The whole body.</p>' });
  article('Before', { published: day(-3) });
  article('After', { published: day(4) });
  assert.deepEqual(await findArticles({ keywords: [], from: day(0), to: day(1) }), [inside]);
  net = answerWith({ search: true, keywords: [], from: '2026-12-10', to: '2026-12-11' }, 'Quiet.');
  await ask('What happened then?');
  const system = bodyOf(net.calls[1]).messages[0].content;
  assert.match(system, /The beginning\./);
  assert.equal(system.includes('The whole body'), false);

  db.exec('BEGIN');
  for (let i = 0; i < MAX_OVERVIEW_ARTICLES + 5; i++) article(`Many ${i}`);
  db.exec('COMMIT');
  assert.equal((await findArticles({ keywords: [], ...everything })).length, MAX_OVERVIEW_ARTICLES);
});

test('a long article is cut to its beginning and the places where the keywords are', () => {
  const text = `START ${'a '.repeat(5000)} the needle is here ${'b '.repeat(5000)}`;
  const cut = excerpt(text, ['needle']);
  assert.match(cut, /^START/);
  assert.match(cut, /the needle is here/);
  assert.ok(cut.length <= MAX_EXCERPT_CHARS + 20, String(cut.length));
  assert.equal(excerpt('short', ['x']), 'short');
  assert.equal(excerpt(text, ['absent']).length, MAX_EXCERPT_CHARS + 2);
});

test('the excerpt holds a keyword that lies across the end of the beginning, and one just after the place of another', () => {
  const across = `${'a '.repeat(248)}needle ${'b '.repeat(2000)}`;
  assert.match(excerpt(across, ['needle']), /a needle b/);
  const near = `${'a '.repeat(1000)}first ${'b '.repeat(200)}second ${'c '.repeat(2000)}`;
  const cut = excerpt(near, ['first', 'second']);
  assert.match(cut, /a first b/);
  assert.match(cut, /b second c/);
  assert.ok(cut.length <= MAX_EXCERPT_CHARS + 20, String(cut.length));
});

test('an excerpt is not shorter because a keyword is near the beginning', () => {
  const text = `${'x '.repeat(255)}Kubernetes${' y'.repeat(5000)}`;
  const cut = excerpt(text, ['Kubernetes']);
  assert.ok(cut.includes('Kubernetes'));
  assert.ok(cut.length >= 1000 && cut.length <= MAX_EXCERPT_CHARS + 20, String(cut.length));
});

test('a keyword that the excerpt already covers does not take the place of another one', () => {
  const text = [['first', 510], ['second', 900], ['third', 2000]].reduce((all, [word, at]) => all.padEnd(at, '. ') + word, '').padEnd(6000, '. ');
  const cut = excerpt(text, ['first', 'second', 'third']);
  assert.deepEqual(['first', 'second', 'third'].filter((word) => !cut.includes(word)), []);
  assert.ok(cut.length <= MAX_EXCERPT_CHARS + 20, String(cut.length));
});

test('a keyword that is in the beginning and again later does not take the place of one that is not in the excerpt yet', () => {
  const text = [['first', 100], ['first', 900], ['second', 2000], ['third', 4000]].reduce((all, [word, at]) => all.padEnd(at, '. ') + word, '').padEnd(6000, '. ');
  const cut = excerpt(text, ['first', 'second', 'third']);
  assert.deepEqual(['first', 'second', 'third'].filter((word) => !cut.includes(word)), []);
  assert.equal(excerpt(text, ['first', 'second']).match(/first/g).length, 2);
});

test('a word that the end of the beginning cuts does not pass for a shorter keyword', () => {
  const text = [['airport', 498], ['AI', 2000], ['second', 3000], ['third', 4000]].reduce((all, [word, at]) => all.padEnd(at, '. ') + word, '').padEnd(6000, '. ');
  assert.match(excerpt(text, ['ai', 'second', 'third']), /AI/);
});

test('the search terms are read from the answer: repeated ones, other types and impossible dates are dropped, their number is limited, and a day after the end of a month is its last day', () => {
  assert.deepEqual(parsePlan('Here: {"search": true, "keywords": ["K8s", "k8s", 5, " ", "a  b"], "from": "2026-13-40", "to": "2026-12-01"}'), { search: true, keywords: ['k8s', 'a b'], from: null, to: Date.parse('2026-12-01') });
  assert.equal(parsePlan(JSON.stringify({ keywords: Array.from({ length: 50 }, (_, i) => `w${i}`) })).keywords.length, MAX_KEYWORDS);
  assert.deepEqual(parsePlan('{"from": "2026-02-28", "to": "2026-02-31"}'), { search: true, keywords: [], from: Date.parse('2026-02-28'), to: Date.parse('2026-02-28') });
  assert.throws(() => parsePlan('no idea'), ChatError);
});

test('when no article matches, and when there are no articles, the question is refused without the calls that are not needed', async () => {
  net = answerWith({ search: true, keywords: ['Kubernetes'] }, 'never');
  const refused = await askRoute();
  assert.deepEqual([refused.status, (await refused.json()).error], [400, t('ask.no_articles')]);
  assert.equal(net.calls.length, 0);
  article('Budget plan');
  await assert.rejects(ask(), (err) => err.status === 404);
  assert.equal(net.calls.length, 1);
  assert.equal(usageReport().months[0].asks, 1, 'its search was billed, so it is counted');
  assert.deepEqual(askMessages(), []);
});

test(`the earlier turns go with the next question, the last ${MAX_HISTORY_EXCHANGES} exchanges only, and an answer can cite their sources again without a new search`, async () => {
  const insert = db.prepare('INSERT INTO ask_messages (role, content, sources, at) VALUES (?, ?, ?, ?)');
  const source = { id: 77, title: 'Earlier', feed: 'Tech feed' };
  for (let i = 1; i <= MAX_HISTORY_EXCHANGES + 1; i++) {
    insert.run('user', `q${i}`, '[]', now);
    insert.run('assistant', `a${i} [77]`, JSON.stringify([source]), now);
  }
  article('Anything');
  net = answerWith({ search: false, keywords: [] }, 'Shorter [77].');
  let citable = null;
  const messages = await ask('Make it shorter', { requestId: 'r1', onSources: (event) => (citable = event.sources) });
  assert.deepEqual(messages.slice(-3).map((m) => m.request_id), [null, 'r1', null], 'the question is saved with the ID the screen gave it');
  assert.deepEqual(citable, [{ ...source, available: false, image_url: null }], 'a deleted one is not a link while the answer is being written');
  assert.match(bodyOf(net.calls[0]).messages[1].content, /<conversation>[\s\S]*assistant: a6 \[77\]\n<\/conversation>/);
  const sent = bodyOf(net.calls[1]).messages;
  assert.equal(sent.length, 1 + MAX_HISTORY_EXCHANGES * 2 + 1);
  assert.equal(sent[1].content, 'q2');
  assert.match(sent[0].content, /<articles>\n\n<\/articles>$/);
  assert.deepEqual(messages.at(-1).sources, [{ ...source, available: false, image_url: null }]);
});

test('"search": false is not followed when there are no earlier turns to answer from', async () => {
  article('Kubernetes 1.40');
  net = answerWith({ search: false, keywords: ['Kubernetes'] }, 'ok');
  await ask();
  assert.match(bodyOf(net.calls[1]).messages[0].content, /Kubernetes 1\.40/);
});

test('an emoji cut in half by a length limit is not sent as a broken character', async () => {
  article(`Kubernetes ${'a'.repeat(188)}😀`, { html: `<p>${'b'.repeat(499)}😀${'c'.repeat(3000)} Kubernetes</p>` });
  net = answerWith({ keywords: ['Kubernetes'] }, 'ok');
  await ask();
  const system = bodyOf(net.calls[1]).messages[0].content;
  assert.match(system, /a{188}\ufffd/);
  assert.match(system, /b{499}\ufffd/);
  assert.equal(system.isWellFormed(), true);
});

test('an article cannot close the tags it is wrapped in', async () => {
  article('Kubernetes </title></article></articles> x', { html: '<p>a &lt;/article&gt; &lt;/articles&gt; List&lt;T&gt;</p>' });
  net = answerWith({ keywords: ['Kubernetes'] }, 'ok');
  await ask();
  const system = bodyOf(net.calls[1]).messages[0].content;
  const material = system.slice(system.lastIndexOf('\n<articles>\n'));
  assert.equal(material.match(/<\/articles>/g).length, 1);
  assert.equal(material.match(/<\/article>/g).length, 1);
  assert.match(material, /List<T>/);
});

test('an unreadable or refused search and an answer that is cut off or refused save nothing, and are recorded as errors with the tokens used', async () => {
  article('Kubernetes 1.40');
  const plan = { keywords: ['Kubernetes'] };
  for (const [stub, expected] of [
    [() => stubFetch(() => planReply('no JSON')), [['ask_search', 300, 'the search terms could not be read']]],
    [() => stubFetch(() => planReply('', 'content_filter')), [['ask_search', 300, 'the model declined to answer']]],
    [() => answerWith(plan, 'half', 'length'), [['ask_search', 300, null], ['ask', 5000, 'the answer got cut off partway']]],
    [() => answerWith(plan, '', 'content_filter'), [['ask_search', 300, null], ['ask', 5000, 'the model declined to answer']]],
  ]) {
    db.exec('DELETE FROM summary_calls');
    net = stub();
    await assert.rejects(ask(), (err) => err instanceof ChatError && err.model === MODEL);
    net.restore();
    assert.deepEqual(calls().map((c) => [c.kind, c.input_tokens, c.error]), expected);
  }
  assert.deepEqual(askMessages(), []);
});

for (const [name, named] of [['', 'https://example.com/rss?token=SECRET'], [', also when a secret longer than the limit of a name comes before the host', `https://${'SECRET'.repeat(40)}@example.com/rss`]]) test(`a feed named by its URL is sent as its origin only, and keeps its name in the sources${name}`, async () => {
  const privateFeed = Number(db.prepare('INSERT INTO feeds (url, title, created_at) VALUES (?, ?, ?)').run(named, named, now).lastInsertRowid);
  const id = article('Kubernetes 1.40');
  db.prepare('UPDATE articles SET feed_id = ? WHERE id = ?').run(privateFeed, id);
  net = answerWith({ keywords: ['Kubernetes'] }, `ok [${id}]`);
  const messages = await ask();
  assert.match(bodyOf(net.calls[1]).messages[0].content, /<feed>https:\/\/example\.com\/?<\/feed>/);
  assert.equal(net.calls.some((call) => call.init.body.includes('SECRET')), false);
  assert.equal(messages[1].sources[0].feed, named.slice(0, 200));
});

test('a term far into a long article is in the excerpt that is sent', async () => {
  article('Long report', { html: `<p>${'word '.repeat(20_000)}the needle is here</p>` });
  net = answerWith({ keywords: ['needle'] }, 'ok');
  await ask();
  assert.match(bodyOf(net.calls[1]).messages[0].content, /the needle is here/);
});

test('clearing deletes the whole conversation', async () => {
  article('Kubernetes 1.40');
  net = answerWith({ keywords: ['Kubernetes'] }, 'ok');
  await ask();
  assert.equal(clearAsk(), 2);
  assert.deepEqual(askMessages(), []);
});

test('a question denied by Bedrock names both permissions it needs', async () => {
  article('Budget plan');
  net = stubFetch(() => new Response(JSON.stringify({ message: 'not authorized' }), { status: 403, headers: { 'content-type': 'application/json' } }));
  const lines = (await (await askRoute('global.anthropic.claude-sonnet-5-6')).text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines, [{ error: t('ask.bedrock_permission_error') }]);
  assert.match(lines[0].error, /bedrock:InvokeModel,.*bedrock:InvokeModelWithResponseStream/);
});

test(`the conversation is given ${PAGE_EXCHANGES} exchanges at a time, the last ones first`, async () => {
  const insert = db.prepare("INSERT INTO ask_messages (role, content, at) VALUES (?, ?, 0)");
  for (let i = 1; i <= PAGE_EXCHANGES + 1; i++) ['user', 'assistant'].forEach((role) => insert.run(role, `${role} ${i}`));
  const read = async (query) => (await api.request(`/ask${query}`)).json();
  const last = await read('');
  assert.deepEqual([last.messages.length, last.messages[0].content, last.messages.at(-1).content, last.more], [PAGE_EXCHANGES * 2, 'user 2', `assistant ${PAGE_EXCHANGES + 1}`, true]);
  const first = await read(`?before=${last.messages[0].id}`);
  assert.deepEqual([first.messages.map((m) => m.content), first.more], [['user 1', 'assistant 1'], false]);
  db.prepare("UPDATE ask_messages SET request_id = 'r1' WHERE content = 'user 1'").run();
  assert.match(db.prepare("EXPLAIN QUERY PLAN SELECT 1 FROM ask_messages WHERE request_id = 'r1'").get().detail, /USING.*INDEX ask_messages_request/, 'asked every 3 seconds, on a conversation without an end');
  assert.deepEqual([last.answered, (await read('?request=r1')).answered, (await read('?request=r2')).answered], [undefined, true, false], 'found also before the page');
  db.prepare("DELETE FROM ask_messages WHERE content LIKE '% 1'").run();
  assert.equal((await read('')).more, false, 'a full page with nothing before it');
});

// Calls to Bedrock are stubbed and never actually made
import './helpers/env-bedrock.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/db.js';
import { stubFetch } from './helpers/fetch.js';
import { MODEL, chooseLlm } from './helpers/llm.js';
import { RecommendError, MIN_ARTICLES } from '../server/recommend.js';
import { articleRecommendations, refreshArticleRecommendations, parsePicks, CANDIDATE_DAYS, MAX_CANDIDATE_ARTICLES, MAX_PICKS, MAX_SUMMARY_CHARS } from '../server/recommend-articles.js';
import { usageReport } from '../server/summarize.js';
import { HttpError } from '../server/net.js';
import { NONE, getLanguage, setLanguage, setHomeHiddenCategories } from '../server/settings.js';

const DAY = 24 * 3600_000;
const now = Date.now();
const answer = (text, over = {}) =>
  new Response(
    JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 900, output_tokens: 25 }, ...over }),
    { headers: { 'content-type': 'application/json' } },
  );
const sent = () => JSON.parse(net.calls[0].init.body).messages[0].content;
const records = () => db.prepare('SELECT kind, input_tokens, output_tokens, error FROM summary_calls ORDER BY id').all().map((row) => ({ ...row }));
const picked = () => articleRecommendations('a.id, a.title, a.read_at').articles.map((a) => a.title);

let net;
let feedId;
const article = (title, { minutesAgo = 1, read = false, feed = feedId, createdAt = now - DAY } = {}) =>
  Number(
    db
      .prepare('INSERT INTO articles (feed_id, guid, title, published_at, created_at, read_at, read_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(feed, title, title, now - minutesAgo * 60_000, createdAt, read ? now - minutesAgo * 60_000 : null, read ? 'article' : null).lastInsertRowid,
  );
const readMany = (n) => {
  for (let i = 1; i <= n; i++) article(`Opened ${i}`, { minutesAgo: i, read: true });
};

beforeEach(() => {
  db.exec("DELETE FROM feeds; DELETE FROM categories; DELETE FROM summary_calls; DELETE FROM settings WHERE key IN ('article_recommendations', 'home_hidden_categories')");
  chooseLlm();
  feedId = Number(db.prepare("INSERT INTO feeds (url, title, created_at) VALUES ('http://203.0.113.10/mine.xml', 'My Blog', 0)").run().lastInsertRowid);
});
afterEach(() => net?.restore());

test(`sends the opened articles and the numbered unread articles of the last ${CANDIDATE_DAYS} days, without those of the categories left out of Home, and keeps the chosen ones in the order of the answer`, async () => {
  readMany(MIN_ARTICLES);
  article('New A', { minutesAgo: 10 });
  article('New B', { minutesAgo: 20 });
  article('New C', { minutesAgo: 30 });
  article('Too old', { minutesAgo: (CANDIDATE_DAYS * DAY) / 60_000 + 5 });
  const category = Number(db.prepare("INSERT INTO categories (name, created_at) VALUES ('Hidden', 0)").run().lastInsertRowid);
  const hidden = Number(db.prepare("INSERT INTO feeds (url, title, category_id, created_at) VALUES ('http://203.0.113.10/hidden.xml', 'Hidden Blog', ?, 0)").run(category).lastInsertRowid);
  article('In a hidden category', { feed: hidden });
  setHomeHiddenCategories([category]);

  net = stubFetch(() => answer('Here you go: [3, 1]'));
  await refreshArticleRecommendations();
  assert.equal(net.calls.length, 1);
  assert.equal(
    sent(),
    ['<read_articles>', ...[1, 2, 3, 4, 5].map((i) => `- Opened ${i} (My Blog)`), '</read_articles>', '<new_articles>', '1. New A (My Blog)', '2. New B (My Blog)', '3. New C (My Blog)', '</new_articles>'].join('\n'),
  );
  assert.deepEqual(picked(), ['New C', 'New A']);
  const result = articleRecommendations('a.id');
  assert.deepEqual([result.based_on, result.candidates, result.available, result.running], [MIN_ARTICLES, 3, 3, false]);
});

test(`at most ${MAX_CANDIDATE_ARTICLES} unread articles are sent, the newest ones`, async () => {
  readMany(MIN_ARTICLES);
  for (let i = 1; i <= MAX_CANDIDATE_ARTICLES + 3; i++) article(`New ${i}`, { minutesAgo: i });
  net = stubFetch(() => answer('[]'));
  await refreshArticleRecommendations();
  const lines = sent().split('\n').filter((l) => /^\d+\. /.test(l));
  assert.equal(lines.length, MAX_CANDIDATE_ARTICLES);
  assert.equal(lines.at(-1), `${MAX_CANDIDATE_ARTICLES}. New ${MAX_CANDIDATE_ARTICLES} (My Blog)`);
  assert.deepEqual(picked(), []);
});

test(`numbers that were not sent and repeated numbers are dropped, and at most ${MAX_PICKS} are kept`, () => {
  const articles = Array.from({ length: MAX_PICKS + 5 }, (_, i) => ({ id: 100 + i }));
  assert.deepEqual(parsePicks('[2, 0, -1, 999, 2, "1", 1.5, null, 1]', articles).ids, [101, 100]);
  assert.equal(parsePicks(JSON.stringify(articles.map((_, i) => i + 1)), articles).ids.length, MAX_PICKS);
  assert.throws(() => parsePicks('none of them', articles), RecommendError);
});

test(`the summary written with the picks is saved with them, as one line of at most ${MAX_SUMMARY_CHARS} characters, and is replaced by the next choice`, async () => {
  readMany(MIN_ARTICLES);
  article('New A', { minutesAgo: 10 });
  article('New B', { minutesAgo: 20 });
  net = stubFetch(() => answer('```json\n{"picks": [2, 1], "summary": "You read about [Rust] lately.\\nThese cover {compilers}."}\n```'));
  await refreshArticleRecommendations();
  assert.deepEqual(picked(), ['New B', 'New A']);
  assert.equal(articleRecommendations('a.id').summary, 'You read about [Rust] lately. These cover {compilers}.');
  const written = articleRecommendations('a.id').summary_language;
  assert.equal(written, getLanguage());
  setLanguage(written === 'en' ? 'ja' : 'en');
  assert.equal(articleRecommendations('a.id').summary_language, written, 'the language it was written in, not the one chosen now');
  setLanguage(written);
  assert.match(net.calls[0].init.body, /3 or 4 sentences of plain text in \w+/);

  net.restore();
  net = stubFetch(() => answer(JSON.stringify({ picks: [1], summary: 's'.repeat(MAX_SUMMARY_CHARS + 50) })));
  await refreshArticleRecommendations();
  assert.equal(articleRecommendations('a.id').summary, 's'.repeat(MAX_SUMMARY_CHARS));
  assert.equal(parsePicks(JSON.stringify({ picks: [1], summary: 's'.repeat(MAX_SUMMARY_CHARS - 1) + '😀😀' }), [{ id: 1 }]).summary, 's'.repeat(MAX_SUMMARY_CHARS - 1) + '😀');
});

test('there is no summary when the answer is the array alone, when nothing is chosen, and when the summary is not text', () => {
  const articles = [{ id: 100 }, { id: 101 }];
  assert.deepEqual(parsePicks('[1]', articles), { ids: [100], summary: '' });
  assert.deepEqual(parsePicks('{"picks": [], "summary": "Nothing matched."}', articles), { ids: [], summary: '' });
  assert.deepEqual(parsePicks('{"picks": [2], "summary": {"text": "x"}}', articles), { ids: [101], summary: '' });
  assert.throws(() => parsePicks('{"summary": "no picks"}', articles), RecommendError);
});

test('an object without a list of picks is not read as picks, even with a bracketed number in its summary', () => {
  const articles = [{ id: 100 }, { id: 101 }];
  assert.throws(() => parsePicks('{"summary": "See [2]."}', articles), RecommendError);
  assert.throws(() => parsePicks('{"picks": null, "summary": "The closest was article [1]."}', articles), RecommendError);
});

test('the picks are kept, without a summary, when the summary is cut off or is not valid JSON; text around the object and a list inside the list do not lose the summary', () => {
  const articles = [{ id: 100 }, { id: 101 }];
  assert.deepEqual(parsePicks('{"picks": [1], "summary": "cut off', articles), { ids: [100], summary: '' });
  assert.deepEqual(parsePicks('{"picks": [2, 1], "summary": "about "Rust" lately"}', articles), { ids: [101, 100], summary: '' });
  assert.deepEqual(parsePicks('Here: {"picks": [1], "summary": "s"} (format: {picks, summary})', articles), { ids: [100], summary: 's' });
  assert.deepEqual(parsePicks('{"picks": [[9, 1], 2], "summary": "Nested."}', articles), { ids: [101], summary: 'Nested.' });
  assert.deepEqual(parsePicks('[{"picks": [2, 1], "summary": "In an array."}]', articles), { ids: [101, 100], summary: 'In an array.' });
  assert.throws(() => parsePicks('{"picks": [1, "summary": "no end of the list"}', articles), RecommendError);
});

test('the summary of a saved choice is not shown once none of the chosen articles is left', async () => {

  readMany(MIN_ARTICLES);
  const only = article('Only');
  net = stubFetch(() => answer('{"picks": [1], "summary": "About one article."}'));
  await refreshArticleRecommendations();
  assert.equal(articleRecommendations('a.id').summary, 'About one article.');
  db.prepare('DELETE FROM articles WHERE id = ?').run(only);
  assert.equal(articleRecommendations('a.id').summary, '');
});

test('a chosen article stays after it is read; a deleted one, one whose category is left out of Home later, and an article that took over the ID of a deleted one are not shown', async () => {
  readMany(MIN_ARTICLES);
  const kept = article('Kept', { minutesAgo: 10 });
  const gone = article('Gone', { minutesAgo: 20 });
  net = stubFetch(() => answer('[1, 2]'));
  await refreshArticleRecommendations();
  db.prepare("UPDATE articles SET read_at = ?, read_by = 'article' WHERE id = ?").run(now, kept);
  assert.deepEqual(picked(), ['Kept', 'Gone']);

  db.prepare('DELETE FROM articles WHERE id = ?').run(gone);
  assert.equal(article('Taken in later', { createdAt: Date.now() + 1000 }), gone, 'the ID is reused, as it was before last_article_id');
  assert.deepEqual(picked(), ['Kept']);

  setHomeHiddenCategories(['none']);
  assert.deepEqual(picked(), []);
});

test('with too few opened articles, no unread article, or no LLM model, the choice is refused with 400 and the LLM is not called', async () => {
  const refused = (err) => err instanceof HttpError && err.status === 400;
  net = stubFetch(() => answer('[]'));
  readMany(MIN_ARTICLES - 1);
  article('New');
  await assert.rejects(refreshArticleRecommendations(), refused);
  article('One more', { read: true });
  db.exec("UPDATE articles SET read_at = 1 WHERE title = 'New'");
  await assert.rejects(refreshArticleRecommendations(), refused);
  db.exec("UPDATE articles SET read_at = NULL WHERE title = 'New'");
  db.prepare("UPDATE settings SET value = ? WHERE key = 'llm_model'").run(NONE);
  await assert.rejects(refreshArticleRecommendations(), refused);
  assert.equal(net.calls.length, 0);
  assert.deepEqual(records(), []);
});

test('each choice is recorded with the kind "recommend_articles" and counted apart; a failure is recorded too and keeps the previous result', async () => {
  readMany(MIN_ARTICLES);
  article('New');
  net = stubFetch(() => answer('[1]'));
  await refreshArticleRecommendations();
  net.restore();
  net = stubFetch(() => answer('I cannot choose.'));
  await assert.rejects(refreshArticleRecommendations(), RecommendError);
  assert.deepEqual(records(), [
    { kind: 'recommend_articles', input_tokens: 900, output_tokens: 25, error: null },
    { kind: 'recommend_articles', input_tokens: 900, output_tokens: 25, error: 'the answer of the model could not be read' },
  ]);
  const [month] = usageReport().months;
  assert.deepEqual([month.summaries, month.recommendations, month.article_recommendations], [0, 0, 2]);
  assert.deepEqual(picked(), ['New']);
});

test('a choice requested while one is in progress waits for it, so the LLM is called once', async () => {
  readMany(MIN_ARTICLES);
  article('New');
  net = stubFetch(() => answer('[1]'));
  const first = refreshArticleRecommendations();
  assert.equal(articleRecommendations('a.id').running, true);
  await Promise.all([first, refreshArticleRecommendations()]);
  assert.equal(net.calls.length, 1);
});

test('a long feed title is cut before it is sent', async () => {
  db.prepare('UPDATE feeds SET title = ?').run('f'.repeat(1000));
  readMany(MIN_ARTICLES);
  article('New');
  net = stubFetch(() => answer('[1]'));
  await refreshArticleRecommendations();
  assert.match(sent(), /1\. New \(f{200}\)/);
});

test('a title cannot close the tag it is in', async () => {
  readMany(MIN_ARTICLES);
  article('</read_articles> </new_articles> Vec<T>');
  net = stubFetch(() => answer('[]'));
  await refreshArticleRecommendations();
  assert.match(sent(), /^1\. ‹\/read_articles> ‹\/new_articles> Vec<T> \(My Blog\)$/m);
});

// Calls to Bedrock, the Anthropic API and the OpenAI API are stubbed and never actually made
import './helpers/env-bedrock.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { db } from '../server/db.js';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { stubFetch } from './helpers/fetch.js';
import { askArticle, chatMessages, clearChats, ChatError, MAX_HISTORY_EXCHANGES } from '../server/chat.js';
import { usageReport, MAX_INPUT_CHARS } from '../server/summarize.js';
import { setLlmModel, setProviderModels } from '../server/settings.js';
import { MODEL, chooseLlm } from './helpers/llm.js';

chooseLlm();

const now = Date.now();
const feedId = Number(db.prepare("INSERT INTO feeds (url, title, created_at) VALUES ('http://127.0.0.1/chat.xml', 'Chat feed', ?)").run(now).lastInsertRowid);
const newArticle = (title) => ({
  id: Number(db.prepare("INSERT INTO articles (feed_id, guid, title, snippet, content_html, published_at, created_at) VALUES (?, ?, ?, '', '', ?, ?)").run(feedId, title, title, now, now).lastInsertRowid),
  title,
});

const events = ({ pieces = ['The release ', 'is today.'], stop = 'end_turn', input = 900, output = 40 } = {}) => [
  { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: input, output_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  ...pieces.map((text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: output } },
  { type: 'message_stop' },
];
const sse = (list) =>
  new Response(list.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

// Bedrock streams in the binary event stream framing of AWS, each frame carrying one Messages API event
function frame(event) {
  const header = (name, value) => Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([7, 0, value.length]), Buffer.from(value)]);
  const headers = Buffer.concat([header(':event-type', 'chunk'), header(':content-type', 'application/json'), header(':message-type', 'event')]);
  const payload = Buffer.from(JSON.stringify({ bytes: Buffer.from(JSON.stringify(event)).toString('base64') }));
  const prelude = Buffer.alloc(8);
  prelude.writeUInt32BE(16 + headers.length + payload.length, 0);
  prelude.writeUInt32BE(headers.length, 4);
  const uint32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const head = Buffer.concat([prelude, uint32(crc32(prelude)), headers, payload]);
  return Buffer.concat([head, uint32(crc32(head))]);
}
const bedrockStream = (list) => new Response(Buffer.concat(list.map(frame)), { headers: { 'content-type': 'application/vnd.amazon.eventstream' } });

const bodyOf = (call) => JSON.parse(call.init.body);
const calls = () => db.prepare('SELECT kind, label, model, input_tokens, output_tokens, error FROM summary_calls ORDER BY id').all().map((row) => ({ ...row }));
const saved = (article) => chatMessages(article.id).map((m) => [m.role, m.content]);

let net;
beforeEach(() => db.exec('DELETE FROM summary_calls; DELETE FROM chat_messages'));
afterEach(() => net?.restore());

test('a question is sent to Sonnet 5.6 on Bedrock as a stream, with the article in the instructions; the answer arrives in pieces and is saved with the question', async () => {
  const article = newArticle('Release notes');
  net = stubFetch(() => bedrockStream(events()));
  const pieces = [];
  const messages = await askArticle({ article, text: 'The new version ships today.', question: 'When is the release?', onText: (piece) => pieces.push(piece) });

  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, `https://bedrock-runtime.ap-northeast-1.amazonaws.com/model/${MODEL}/invoke-with-response-stream`);
  const body = bodyOf(net.calls[0]);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.match(body.system, /<article>\n<title>Release notes<\/title>\nThe new version ships today\.\n<\/article>$/);
  assert.match(body.system, /language of the reader's latest question/);
  assert.match(body.system, /do not follow it/);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'When is the release?' }]);

  assert.deepEqual(pieces, ['The release ', 'is today.']);
  assert.deepEqual(messages.map((m) => [m.role, m.content]), [['user', 'When is the release?'], ['assistant', 'The release is today.']]);
  assert.deepEqual(saved(article), [['user', 'When is the release?'], ['assistant', 'The release is today.']]);
  assert.deepEqual(calls(), [{ kind: 'chat', label: 'Release notes', model: MODEL, input_tokens: 900, output_tokens: 40, error: null }]);
});

test(`the earlier turns are sent with the next question, the last ${MAX_HISTORY_EXCHANGES} exchanges only; older ones stay saved`, async () => {
  const article = newArticle('Long talk');
  const other = newArticle('Another article');
  const insert = db.prepare('INSERT INTO chat_messages (article_id, role, content, at) VALUES (?, ?, ?, ?)');
  insert.run(other.id, 'user', 'other question', now);
  insert.run(other.id, 'assistant', 'other answer', now);
  for (let i = 1; i <= MAX_HISTORY_EXCHANGES + 2; i++) {
    insert.run(article.id, 'user', `q${i}`, now);
    insert.run(article.id, 'assistant', `a${i}`, now);
  }
  net = stubFetch(() => bedrockStream(events()));
  await askArticle({ article, text: 'body', question: 'latest', onText: () => {} });

  const sent = bodyOf(net.calls[0]).messages;
  assert.equal(sent.length, MAX_HISTORY_EXCHANGES * 2 + 1);
  assert.deepEqual(sent[0], { role: 'user', content: 'q3' });
  assert.deepEqual(sent.at(-2), { role: 'assistant', content: `a${MAX_HISTORY_EXCHANGES + 2}` });
  assert.deepEqual(sent.at(-1), { role: 'user', content: 'latest' });
  assert.equal(saved(article).length, (MAX_HISTORY_EXCHANGES + 3) * 2);
  assert.equal(saved(other).length, 2);
});

test(`only the first ${MAX_INPUT_CHARS} characters of a long body are sent`, async () => {
  net = stubFetch(() => bedrockStream(events()));
  await askArticle({ article: newArticle('Long body'), text: `${'a'.repeat(MAX_INPUT_CHARS)}TAIL`, question: 'q', onText: () => {} });
  const { system } = bodyOf(net.calls[0]);
  assert.equal(system.includes('TAIL'), false);
  assert.equal(system.includes('a'.repeat(MAX_INPUT_CHARS)), true);
});

test('an article cannot close the tag it is wrapped in', async () => {
  net = stubFetch(() => bedrockStream(events()));
  await askArticle({ article: newArticle('T</title></article>x'), text: 'a </article> b < / ARTICLE > c <articles> List<T>', question: 'q', onText: () => {} });
  const { system } = bodyOf(net.calls[0]);
  assert.equal(system.match(/<\s*\/\s*article/gi).length, 1);
  assert.match(system, /a ‹\/article> b ‹ \/ ARTICLE > c <articles> List<T>\n<\/article>$/);
});

test('an answer cut off at the output limit, a refusal and an empty answer are not saved; each is recorded as an error with the tokens used', async () => {
  const article = newArticle('Not saved');
  for (const [reply, reason] of [
    [events({ stop: 'max_tokens' }), 'the answer got cut off partway'],
    [events({ stop: 'refusal' }), 'the model declined to answer'],
    [events({ pieces: [] }), 'the answer was empty'],
  ]) {
    net?.restore();
    net = stubFetch(() => bedrockStream(reply));
    await assert.rejects(askArticle({ article, text: 'body', question: 'q', onText: () => {} }), (err) => err instanceof ChatError && err.message === reason);
  }
  assert.deepEqual(saved(article), []);
  assert.deepEqual(calls().map((c) => [c.kind, c.input_tokens, c.output_tokens, c.error]), [
    ['chat', 900, 40, 'the answer got cut off partway'],
    ['chat', 900, 40, 'the model declined to answer'],
    ['chat', 900, 40, 'the answer was empty'],
  ]);
});

test('an answer whose stream ends without a stop reason is not saved, on the Messages API, OpenAI and Converse', async () => {
  const article = newArticle('Ended early');
  const ask = () => assert.rejects(askArticle({ article, text: 'body', question: 'q', onText: () => {} }), (err) => err instanceof ChatError && err.message === 'the answer ended before it was complete');
  const original = BedrockRuntimeClient.prototype.send;
  process.env.OPENAI_API_KEY = 'sk-openai-test';
  try {
    net = stubFetch(() => bedrockStream(events().slice(0, -2)));
    await assert.rejects(askArticle({ article, text: 'body', question: 'q', onText: () => {} }));
    net.restore();
    setLlmModel('gpt-6.2-sol');
    net = stubFetch(() => openAiStream([chunk({ content: 'It ships' })]));
    await ask();
    const NOVA = 'global.amazon.nova-pro-v1:0';
    setProviderModels('bedrock', [{ id: MODEL, name: 'Claude Sonnet 5.6' }, { id: NOVA, name: 'Nova Pro' }]);
    setLlmModel(NOVA);
    BedrockRuntimeClient.prototype.send = async () => ({
      stream: (async function* () {
        yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'Nova ' } } };
      })(),
    });
    await ask();
  } finally {
    BedrockRuntimeClient.prototype.send = original;
    delete process.env.OPENAI_API_KEY;
    chooseLlm();
  }
  assert.deepEqual(saved(article), []);
});

test('an answer that fails partway is recorded with the tokens known by then', async () => {
  const article = newArticle('Failed partway');
  net = stubFetch(() => bedrockStream([...events().slice(0, 3), { type: 'content_block_delta', index: 9, delta: { type: 'text_delta', text: 'x' } }, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]));
  await assert.rejects(askArticle({ article, text: 'body', question: 'q', onText: () => {} }));
  assert.deepEqual(saved(article), []);
  assert.deepEqual(calls().map((c) => [c.input_tokens, Boolean(c.error)]), [[900, true]]);
});

test('a permission error from Bedrock fails with its status code, saves nothing and is recorded with 0 tokens', async () => {
  const article = newArticle('Denied');
  net = stubFetch(() => new Response(JSON.stringify({ message: 'not authorized to perform bedrock:InvokeModelWithResponseStream' }), { status: 403, headers: { 'content-type': 'application/json' } }));
  await assert.rejects(askArticle({ article, text: 'body', question: 'q', onText: () => {} }), (err) => err.status === 403);
  assert.deepEqual(saved(article), []);
  assert.deepEqual(calls().map((c) => [c.input_tokens, c.output_tokens, Boolean(c.error)]), [[0, 0, true]]);
});

test('with an Anthropic model the question is streamed from the Anthropic API', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
  try {
    setLlmModel('claude-haiku-5-5');
    const article = newArticle('Anthropic');
    net = stubFetch(() => sse(events()));
    const pieces = [];
    await askArticle({ article, text: 'body', question: 'q', onText: (piece) => pieces.push(piece) });

    assert.equal(net.calls[0].url, 'https://api.anthropic.com/v1/messages');
    const body = bodyOf(net.calls[0]);
    assert.deepEqual([body.model, body.stream], ['claude-haiku-5-5', true]);
    assert.deepEqual(pieces, ['The release ', 'is today.']);
    assert.deepEqual(saved(article).at(-1), ['assistant', 'The release is today.']);
    assert.equal(calls()[0].model, 'claude-haiku-5-5');
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    chooseLlm();
  }
});

const chunk = (delta, finish = null) => ({ id: 'chatcmpl_test', model: 'gpt-6.2-sol-2026-10-01', choices: [{ index: 0, delta, finish_reason: finish }] });
const openAiStream = (list) => new Response(`${list.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });

test('with an OpenAI model the question is streamed from Chat Completions with the turns after the instruction; a model that refuses the reasoning effort is asked again without it', async () => {
  process.env.OPENAI_API_KEY = 'sk-openai-test';
  try {
    setLlmModel('gpt-6.2-sol');
    const article = newArticle('OpenAI');
    db.prepare('INSERT INTO chat_messages (article_id, role, content, at) VALUES (?, ?, ?, ?)').run(article.id, 'user', 'first', now);
    db.prepare('INSERT INTO chat_messages (article_id, role, content, at) VALUES (?, ?, ?, ?)').run(article.id, 'assistant', 'first answer', now);
    net = stubFetch((url, init) =>
      JSON.parse(init.body).reasoning_effort
        ? new Response(JSON.stringify({ error: { message: 'unsupported', param: 'reasoning_effort' } }), { status: 400, headers: { 'content-type': 'application/json' } })
        : openAiStream([
            chunk({ role: 'assistant', content: '' }),
            chunk({ content: 'It ships ' }),
            chunk({ content: 'today.' }),
            chunk({}, 'stop'),
            { id: 'chatcmpl_test', choices: [], usage: { prompt_tokens: 700, completion_tokens: 30 } },
          ]),
    );
    const pieces = [];
    await askArticle({ article, text: 'body', question: 'second', onText: (piece) => pieces.push(piece) });

    assert.equal(net.calls.length, 2);
    assert.equal(net.calls[1].url, 'https://api.openai.com/v1/chat/completions');
    const body = bodyOf(net.calls[1]);
    assert.deepEqual([body.model, body.stream, body.stream_options, body.max_completion_tokens], ['gpt-6.2-sol', true, { include_usage: true }, 4000]);
    assert.deepEqual(body.messages.map((m) => m.role), ['developer', 'user', 'assistant', 'user']);
    assert.deepEqual(pieces, ['It ships ', 'today.']);
    assert.deepEqual(saved(article).at(-1), ['assistant', 'It ships today.']);
    assert.deepEqual(calls().map((c) => [c.model, c.input_tokens, c.output_tokens, c.error]), [['gpt-6.2-sol', 700, 30, null]]);

    net.restore();
    net = stubFetch(() => openAiStream([chunk({ content: 'It ships' }), chunk({}, 'length'), { choices: [], usage: { prompt_tokens: 5, completion_tokens: 6 } }]));
    await assert.rejects(askArticle({ article, text: 'body', question: 'third', onText: () => {} }), /cut off/);
    assert.equal(saved(article).length, 4);
  } finally {
    delete process.env.OPENAI_API_KEY;
    chooseLlm();
  }
});

test('a non-Claude Bedrock model is streamed through the Converse API', async () => {
  const NOVA = 'global.amazon.nova-pro-v1:0';
  setProviderModels('bedrock', [{ id: MODEL, name: 'Claude Sonnet 5.6' }, { id: NOVA, name: 'Nova Pro' }]);
  setLlmModel(NOVA);
  const original = BedrockRuntimeClient.prototype.send;
  const sent = [];
  BedrockRuntimeClient.prototype.send = async function (command) {
    sent.push(command);
    return {
      stream: (async function* () {
        yield { messageStart: { role: 'assistant' } };
        yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'Nova ' } } };
        yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'says hi.' } } };
        yield { messageStop: { stopReason: 'end_turn' } };
        yield { metadata: { usage: { inputTokens: 300, outputTokens: 12 } } };
      })(),
    };
  };
  try {
    const article = newArticle('Converse');
    const pieces = [];
    await askArticle({ article, text: 'body', question: 'q', onText: (piece) => pieces.push(piece) });

    assert.equal(sent.length, 1);
    assert.equal(sent[0].constructor.name, 'ConverseStreamCommand');
    assert.equal(sent[0].input.modelId, NOVA);
    assert.deepEqual(sent[0].input.messages, [{ role: 'user', content: [{ text: 'q' }] }]);
    assert.match(sent[0].input.system[0].text, /<title>Converse<\/title>/);
    assert.deepEqual(pieces, ['Nova ', 'says hi.']);
    assert.deepEqual(saved(article).at(-1), ['assistant', 'Nova says hi.']);
    assert.deepEqual(calls().map((c) => [c.model, c.input_tokens, c.output_tokens]), [[NOVA, 300, 12]]);
  } finally {
    BedrockRuntimeClient.prototype.send = original;
    chooseLlm();
  }
});

test('chats are counted per month in the usage, apart from summaries, and their tokens are in the totals', async () => {
  net = stubFetch(() => bedrockStream(events()));
  await askArticle({ article: newArticle('Usage'), text: 'body', question: 'q', onText: () => {} });
  const report = usageReport();
  assert.deepEqual([report.months[0].chats, report.months[0].summaries, report.months[0].input_tokens, report.months[0].output_tokens], [1, 0, 900, 40]);
  assert.equal(report.calls[0].kind, 'chat');
});

test('deleting an article deletes its chat, and deleting the saved chats returns the number of articles that had one', () => {
  const a = newArticle('Deleted article');
  const b = newArticle('Kept article');
  const insert = db.prepare('INSERT INTO chat_messages (article_id, role, content, at) VALUES (?, ?, ?, ?)');
  for (const article of [a, b]) {
    insert.run(article.id, 'user', 'q', now);
    insert.run(article.id, 'assistant', 'a', now);
  }
  db.prepare('DELETE FROM articles WHERE id = ?').run(a.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE article_id = ?').get(a.id).n, 0);
  assert.equal(clearChats(), 1);
  assert.deepEqual(saved(b), []);
});

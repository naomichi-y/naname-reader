// Calls to the LLM and the translation engines are stubbed and never actually made
import './helpers/env-bedrock.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/db.js';
import { stubFetch } from './helpers/fetch.js';
import { testLlm, testTranslate } from '../server/connection-test.js';
import { setTranslateEngine, setLlmModel, NONE } from '../server/settings.js';
import { chooseLlm } from './helpers/llm.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const message = (text) => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'global.anthropic.claude-sonnet-5-6',
  content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 30, output_tokens: 5 },
});
const calls = () => db.prepare('SELECT source, part, label, engine, error FROM translate_calls ORDER BY id').all().map((row) => ({ ...row }));

let net;
beforeEach(() => {
  db.exec('DELETE FROM translate_calls');
  db.exec('DELETE FROM summary_calls');
  db.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('language', 'ja')");
  chooseLlm();
});
afterEach(() => {
  net?.restore();
  delete process.env.DEEPL_API_KEY;
});

test('LLM test gets a short reply from the selected model and returns provider and model names, the answer and the elapsed time, without recording summary usage', async () => {
  net = stubFetch(() => json(message('OK')));
  const result = await testLlm();
  assert.deepEqual([result.ok, result.name, result.sample], [true, 'Amazon Bedrock / Claude Sonnet 5.6', 'OK']);
  assert.equal(typeof result.ms, 'number');
  assert.equal(net.calls.length, 1);
  assert.match(decodeURIComponent(net.calls[0].url), /global\.anthropic\.claude-sonnet-5-6/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM summary_calls').get().n, 0);
});

test('LLM test does not throw on failure and returns the provider, status code and error text as the reason', async () => {
  net = stubFetch(() => json({ message: 'User is not authorized to perform: bedrock:InvokeModel' }, 403));
  const result = await testLlm();
  assert.equal(result.ok, false);
  assert.match(result.message, /^Amazon Bedrock 403: /);
  assert.match(result.message, /not authorized/);

  net.restore();
  net = stubFetch(() => json(message('')));
  assert.equal((await testLlm()).ok, false);
});

test('with nothing chosen, both tests fail with a message that says so, without calling anything', async () => {
  setLlmModel(NONE);
  net = stubFetch(() => json(message('OK')));
  const llm = await testLlm();
  const translate = await testTranslate();
  assert.deepEqual([llm.ok, llm.message], [false, 'No LLM model is chosen. Choose one in the settings']);
  assert.deepEqual([translate.ok, translate.message], [false, 'No translation engine is chosen. Choose one in the settings']);
  assert.equal(net.calls.length, 0);
  assert.deepEqual(calls(), []);
});

test('translation test translates a short sentence into the translation language with the selected engine and records usage as "test"', async () => {
  net = stubFetch(() => json(message('<lang>en</lang>\n<translation>Subayai chairo no kitsune</translation>')));
  const result = await testTranslate();
  assert.deepEqual([result.ok, result.name, result.sample], [true, 'LLM', 'Subayai chairo no kitsune']);
  assert.match(JSON.parse(net.calls[0].init.body).messages[0].content, /quick brown fox/);
  assert.deepEqual(calls(), [{ source: 'test', part: 'title', label: 'Settings test', engine: 'llm', error: null }]);
});

test('translation test returns the engine name and status code as the reason on failure', async () => {
  process.env.DEEPL_API_KEY = 'key:fx';
  setTranslateEngine('deepl');
  net = stubFetch(() => json({ message: 'Quota exceeded' }, 456));
  const result = await testTranslate();
  assert.deepEqual([result.ok, result.name], [false, 'DeepL']);
  assert.match(result.message, /^DeepL 456/);
  assert.equal(calls()[0].source, 'test');
  assert.ok(calls()[0].error);
});

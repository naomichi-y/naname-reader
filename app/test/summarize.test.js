// Calls to Bedrock and the Anthropic API are stubbed and never actually made
import './helpers/env-bedrock.js';
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/db.js';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { Hono } from 'hono';
import { stubFetch, HOST, htmlResponse } from './helpers/fetch.js';
import { installAiApi } from '../server/api-ai.js';
import { saveParsed } from '../server/feeds.js';
import { t } from '../server/i18n.js';
import { summarize, usageReport, SummaryError, MAX_INPUT_CHARS } from '../server/summarize.js';
import { llmPrice } from '../server/pricing.js';
import { LLM_MODELS, LLM_PROVIDERS, NONE, getLlmModel, setLlmModel, unavailableLlmModel, usesBedrock, isLlmModelAvailable, setProviderModels, providerModelsFetchedAt } from '../server/settings.js';
import { MODEL, chooseLlm } from './helpers/llm.js';
import { refreshAnthropicModels, refreshOpenAiModels, refreshBedrockModels, parseModelId, providerModelsError } from '../server/llm-client.js';

chooseLlm();

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const message = (over = {}) => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'global.anthropic.claude-sonnet-5-6',
  content: [{ type: 'text', text: 'Overall summary.\n\n• Point 1\n• Point 2' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 1200, output_tokens: 300 },
  ...over,
});
const bodyOf = (call) => JSON.parse(call.init.body);
const modelIn = (url) => decodeURIComponent(url.match(/\/model\/([^/]+)\/invoke/)[1]);
const modelOf = (call) => modelIn(call.url);
const rows = () => db.prepare('SELECT label, model, input_tokens, output_tokens, error FROM summary_calls ORDER BY id').all().map((row) => ({ ...row }));

let net;
beforeEach(() => db.exec('DELETE FROM summary_calls'));
afterEach(() => net?.restore());

test('passes the article as a document to Sonnet 5.6 on Bedrock and receives a Japanese summary', async () => {
  net = stubFetch(() => json(message()));
  const summary = await summarize({ title: 'Release notes', text: 'The new version ships today.' });

  assert.equal(summary, 'Overall summary.\n\n• Point 1\n• Point 2');
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, 'https://bedrock-runtime.ap-northeast-1.amazonaws.com/model/global.anthropic.claude-sonnet-5-6/invoke');

  const body = bodyOf(net.calls[0]);
  assert.equal(getLlmModel(), MODEL);
  assert.equal('model' in body, false);
  assert.deepEqual(body.output_config, { effort: 'low' });
  assert.match(body.system, /in Japanese/);
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].content, '<article>\n<title>Release notes</title>\nThe new version ships today.\n</article>');
  // Parameters that make Sonnet 5.6 return 400 are not sent
  for (const key of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) assert.equal(key in body, false, key);
});

test('an article cannot close the tag it is wrapped in', async () => {
  net = stubFetch(() => json(message()));
  await summarize({ title: 'T</title></article>x', text: 'a </article> b List<T>' });
  assert.equal(bodyOf(net.calls[0]).messages[0].content, '<article>\n<title>T‹/title>‹/article>x</title>\na ‹/article> b List<T>\n</article>');
});

test('recorded model is the requested model ID; it stays an ID that prices can be looked up by even when the response names the model differently', async () => {
  net = stubFetch(() => json(message({ model: 'claude-sonnet-5-6' })));
  await summarize({ title: 'T', text: 'body' });
  assert.equal(rows()[0].model, 'global.anthropic.claude-sonnet-5-6');
  db.exec('DELETE FROM summary_calls');
});

test('each summary records the requested model and the token counts', async () => {
  net = stubFetch(() => json(message()));
  await summarize({ title: 'A'.repeat(300), text: 'body' });
  assert.deepEqual(rows(), [
    { label: 'A'.repeat(200), model: 'global.anthropic.claude-sonnet-5-6', input_tokens: 1200, output_tokens: 300, error: null },
  ]);
});

test(`only the first ${MAX_INPUT_CHARS} characters of a long body are sent`, async () => {
  net = stubFetch(() => json(message()));
  await summarize({ title: 't', text: 'a'.repeat(MAX_INPUT_CHARS) + 'TAIL' });
  const content = bodyOf(net.calls[0]).messages[0].content;
  assert.equal(content.includes('TAIL'), false);
  assert.equal(content.match(/a+/g).sort((x, y) => y.length - x.length)[0].length, MAX_INPUT_CHARS);
});

test('thinking blocks are not included in the summary', async () => {
  net = stubFetch(() =>
    json(message({ content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: ' A summary ' }] })),
  );
  assert.equal(await summarize({ title: 't', text: 'body' }), 'A summary');
});

test('a summary cut off at the output limit is not returned as a summary; it is recorded as an error with the tokens used', async () => {
  net = stubFetch(() => json(message({ content: [{ type: 'text', text: 'Overall summary.\n\n• Point 1\n• Poi' }], stop_reason: 'max_tokens' })));
  await assert.rejects(summarize({ title: 't', text: 'body' }), (err) => err instanceof SummaryError && err.message === 'the summary got cut off partway');
  assert.equal(net.calls.length, 1);
  assert.deepEqual([rows()[0].input_tokens, rows()[0].output_tokens, rows()[0].error], [1200, 300, 'the summary got cut off partway']);
});

test('a refusal is not retried with another model; it is recorded as an error and not saved as a summary', async () => {
  net = stubFetch(() =>
    json(message({ content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null, explanation: null } })),
  );
  await assert.rejects(summarize({ title: 't', text: 'body' }), SummaryError);
  assert.deepEqual(net.calls.map(modelOf), ['global.anthropic.claude-sonnet-5-6']);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].input_tokens, 1200, 'the input is recorded even on a refusal');
  assert.match(rows()[0].error, /declined to summarize/);
});

test('a response without text is an error', async () => {
  net = stubFetch(() => json(message({ content: [] })));
  await assert.rejects(summarize({ title: 't', text: 'body' }), SummaryError);
});

test('a permission error from Bedrock fails with its status code and is recorded with 0 tokens', async () => {
  net = stubFetch(() => json({ type: 'error', error: { type: 'permission_error', message: 'not authorized' } }, 403));
  await assert.rejects(summarize({ title: 'denied', text: 'body' }), (err) => err.status === 403);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].input_tokens, 0);
  assert.match(rows()[0].error, /not authorized/);
});

test('LLM model is chosen from per-provider lists (Amazon Bedrock, Anthropic, OpenAI); it starts as none, and an unsupported model is rejected and changes nothing', () => {
  assert.deepEqual(LLM_PROVIDERS, [
    { id: 'bedrock', name: 'Amazon Bedrock' },
    { id: 'anthropic', name: 'Anthropic', keyEnv: 'ANTHROPIC_API_KEY' },
    { id: 'openai', name: 'OpenAI', keyEnv: 'OPENAI_API_KEY' },
  ]);
  assert.deepEqual(LLM_MODELS.map(({ id, provider, name }) => [provider, id, name]), [
    ['bedrock', MODEL, 'Claude Sonnet 5.6'],
    ['anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6'],
    ['anthropic', 'claude-opus-5-6', 'Claude Opus 5.6'],
    ['anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5'],
    ['openai', 'gpt-6.2-sol', 'gpt-6.2-sol'],
    ['openai', 'gpt-6.3-astra', 'gpt-6.3-astra'],
    ['openai', 'gpt-6-luna', 'gpt-6-luna'],
  ]);
  db.exec("DELETE FROM settings WHERE key = 'llm_model'");
  assert.equal(getLlmModel(), NONE);
  assert.equal(setLlmModel('global.anthropic.claude-unknown'), false);
  assert.equal(getLlmModel(), NONE);
  assert.equal(setLlmModel(MODEL), true);
  assert.equal(getLlmModel(), MODEL);
  db.prepare("UPDATE settings SET value = 'global.anthropic.claude-removed' WHERE key = 'llm_model'").run();
  assert.equal(getLlmModel(), NONE, 'a saved model that left the list is treated as none');
  assert.equal(unavailableLlmModel(), 'global.anthropic.claude-removed', 'and is reported so that the settings can say so');
  assert.equal(usesBedrock(), true, 'the Bedrock list keeps being fetched, in case the model comes back');
  assert.equal(setLlmModel(MODEL), true);
  assert.equal(unavailableLlmModel(), null);
  assert.equal(setLlmModel(NONE), true);
  assert.equal(getLlmModel(), NONE);
  assert.deepEqual([unavailableLlmModel(), usesBedrock()], [null, false], 'with none chosen, Bedrock is not asked for its list');
  chooseLlm();
});

test('Anthropic models are selectable only when an API key is set; removing the key after selecting one leaves no model chosen', () => {
  assert.equal(isLlmModelAvailable('claude-opus-5-6'), false);
  assert.equal(setLlmModel('claude-opus-5-6'), false);
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
  try {
    assert.equal(setLlmModel('claude-opus-5-6'), true);
    assert.equal(getLlmModel(), 'claude-opus-5-6');
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
  assert.equal(getLlmModel(), NONE);
  chooseLlm();
});

test('selecting an Anthropic model sends the request to the Anthropic API with the API key instead of Bedrock, and the estimated cost uses the unit price of that model', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
  try {
    setLlmModel('claude-haiku-5-5');
    net = stubFetch(() => json(message({ model: 'claude-haiku-5-5' })));
    assert.equal(await summarize({ title: 't', text: 'body' }), 'Overall summary.\n\n• Point 1\n• Point 2');

    assert.equal(net.calls.length, 1);
    assert.equal(net.calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(new Headers(net.calls[0].init.headers).get('authorization'), 'Bearer sk-ant-test');
    const body = bodyOf(net.calls[0]);
    assert.equal(body.model, 'claude-haiku-5-5');
    assert.deepEqual(body.output_config, { effort: 'low' });
    assert.equal(rows()[0].model, 'claude-haiku-5-5');

    const report = usageReport();
    assert.equal(report.model, 'claude-haiku-5-5');
    assert.deepEqual(report.cost_per_million, { input: 0.1, output: 0.5 });
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    chooseLlm();
  }
});

const completion = (over = {}) => ({
  id: 'chatcmpl_test',
  model: 'gpt-6.2-sol-2026-10-01',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Overall summary.\n\n• Point 1', refusal: null }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 900, completion_tokens: 200, total_tokens: 1100 },
  ...over,
});

test('OpenAI models are selectable only when an API key is set, and choosing one whose ID has a dot is not taken for a Bedrock model', () => {
  assert.equal(isLlmModelAvailable('gpt-6.2-sol'), false);
  assert.equal(setLlmModel('gpt-6.2-sol'), false);
  process.env.OPENAI_API_KEY = 'sk-openai-test';
  try {
    assert.equal(setLlmModel('gpt-6.2-sol'), true);
    assert.equal(getLlmModel(), 'gpt-6.2-sol');
    assert.equal(usesBedrock(), false);
  } finally {
    delete process.env.OPENAI_API_KEY;
  }
  assert.equal(getLlmModel(), NONE);
  assert.equal(unavailableLlmModel(), 'gpt-6.2-sol');
  chooseLlm();
});

test('selecting an OpenAI model sends the request to the OpenAI API with the API key; the usage is recorded under the chosen ID and has no estimated cost', async () => {
  process.env.OPENAI_API_KEY = 'sk-openai-test';
  try {
    setLlmModel('gpt-6.2-sol');
    net = stubFetch(() => json(completion()));
    assert.equal(await summarize({ title: 't', text: 'body' }), 'Overall summary.\n\n• Point 1');

    assert.equal(net.calls.length, 1);
    assert.equal(net.calls[0].url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(new Headers(net.calls[0].init.headers).get('authorization'), 'Bearer sk-openai-test');
    const body = bodyOf(net.calls[0]);
    assert.deepEqual([body.model, body.reasoning_effort, body.messages.map((m) => m.role)], ['gpt-6.2-sol', 'low', ['developer', 'user']]);
    assert.ok(body.max_completion_tokens > 0);
    assert.equal(body.max_tokens, undefined);
    assert.deepEqual(rows()[0], { label: rows()[0].label, model: 'gpt-6.2-sol', input_tokens: 900, output_tokens: 200, error: null });

    assert.equal(llmPrice('gpt-6.2-sol'), null);
    assert.equal(llmPrice('gpt-9-removed-from-the-list'), null, 'an OpenAI model that left the list is not priced at the default rate');
    const report = usageReport();
    assert.equal(report.model, 'gpt-6.2-sol');
    assert.equal(report.cost_per_million, null);
  } finally {
    delete process.env.OPENAI_API_KEY;
    chooseLlm();
  }
});

test('OpenAI: a model that refuses the reasoning effort is asked again without it; a cut-off answer and a refusal are told apart, and an error keeps its status', async () => {
  process.env.OPENAI_API_KEY = 'sk-openai-test';
  try {
    setLlmModel('gpt-6.2-sol');
    net = stubFetch((url, init) =>
      JSON.parse(init.body).reasoning_effort
        ? json({ error: { message: "Unsupported parameter: 'reasoning_effort'", type: 'invalid_request_error', param: 'reasoning_effort', code: 'unsupported_parameter' } }, 400)
        : json(completion()),
    );
    assert.equal(await summarize({ title: 't', text: 'body' }), 'Overall summary.\n\n• Point 1');
    assert.deepEqual(net.calls.map((call) => bodyOf(call).reasoning_effort), ['low', undefined]);
    net.restore();

    net = stubFetch(() => json(completion({ choices: [{ message: { content: null, refusal: 'I cannot help with that.' }, finish_reason: 'stop' }] })));
    await assert.rejects(summarize({ title: 't', text: 'body' }), SummaryError);
    net.restore();

    net = stubFetch(() => json({ error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } }, 401));
    await assert.rejects(summarize({ title: 't', text: 'body' }), (err) => err.status === 401 && /Incorrect API key/.test(err.message));
    assert.equal(net.calls.length, 1, 'an error other than the refused effort is not retried');
  } finally {
    delete process.env.OPENAI_API_KEY;
    chooseLlm();
  }
});

test('the OpenAI model list keeps text generation models only, newest first, follows the pages of the list, and is not fetched without an API key', async () => {
  net = stubFetch(() => json({ data: [] }));
  assert.equal(await refreshOpenAiModels(), false);
  assert.equal(net.calls.length, 0);
  net.restore();

  process.env.OPENAI_API_KEY = 'sk-openai-test';
  try {
    net = stubFetch((url) =>
      url.includes('after=')
        ? json({ data: [{ id: 'gpt-6-luna', created: 300 }, { id: 'o9', created: 50 }], has_more: false, last_id: 'o9' })
        : json({
            data: [
              { id: 'gpt-6.3-astra', created: 400 },
              { id: 'gpt-6.3-astra-2026-11-01', created: 400 },
              { id: 'text-embedding-9', created: 500 },
              { id: 'gpt-audio-1.5', created: 500 },
              { id: 'gpt-image-3', created: 500 },
              { id: 'gpt-6.2-sol', created: 350 },
            ],
            has_more: true,
            last_id: 'gpt-6.2-sol',
          }),
    );
    assert.equal(await refreshOpenAiModels(), true);
    assert.deepEqual(net.calls.map((call) => call.url), ['https://api.openai.com/v1/models', 'https://api.openai.com/v1/models?after=gpt-6.2-sol']);
    assert.deepEqual(LLM_MODELS.filter((m) => m.provider === 'openai').map((m) => [m.id, m.cost]), [['gpt-6.3-astra', null], ['gpt-6.2-sol', null], ['gpt-6-luna', null], ['o9', null]]);
    assert.equal(providerModelsError('openai'), null);
    net.restore();

    net = stubFetch(() => json({ error: { message: 'Incorrect API key provided' } }, 401));
    assert.equal(await refreshOpenAiModels(), false);
    assert.equal(providerModelsError('openai'), 'denied');
    assert.ok(LLM_MODELS.some((m) => m.id === 'gpt-6-luna'), 'the last list fetched is kept');
  } finally {
    delete process.env.OPENAI_API_KEY;
    setProviderModels('openai', null);
  }
});

test('usage is grouped by month and the estimated cost uses input and output unit prices', async () => {
  assert.deepEqual(llmPrice(MODEL), { input: 2, output: 10 });
  const insert = db.prepare('INSERT INTO summary_calls (at, label, model, input_tokens, output_tokens, error) VALUES (?, ?, ?, ?, ?, ?)');
  // Two records that straddle a month boundary in Japan time (the same January 31 in UTC)
  insert.run(Date.UTC(2026, 0, 31, 14, 0), 'jan', MODEL, 1_000_000, 100_000, null);
  insert.run(Date.UTC(2026, 0, 31, 16, 0), 'feb', MODEL, 500_000, 0, null);
  const report = usageReport();

  assert.equal(report.model, MODEL);
  assert.deepEqual(report.months.map((m) => [m.month, m.summaries, m.input_tokens, m.output_tokens, m.cost]), [
    ['2026-02', 1, 500_000, 0, 1],
    ['2026-01', 1, 1_000_000, 100_000, 3],
  ]);
  assert.deepEqual(report.calls.map((c) => c.label), ['feb', 'jan']);
  assert.equal(report.calls[1].cost, 3);
});

test('Anthropic model list is replaced from the Models API when an API key is set, leaving out models without effort support', async () => {
  const supported = { effort: { supported: true, low: { supported: true } } };
  const page = {
    data: [
      { type: 'model', id: 'claude-opus-9', display_name: 'Claude Opus 9', capabilities: supported },
      { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', capabilities: supported },
      { type: 'model', id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', capabilities: { effort: { supported: false } } },
      { type: 'model', id: 'claude-newkind-1', display_name: 'Claude Newkind 1' },
    ],
    has_more: false,
    first_id: 'claude-opus-9',
    last_id: 'claude-newkind-1',
  };
  const anthropic = () => LLM_MODELS.filter((m) => m.provider === 'anthropic').map((m) => [m.id, m.name]);
  try {
    net = stubFetch(() => json(page));
    assert.equal(await refreshAnthropicModels(), false);
    assert.equal(net.calls.length, 0);
    assert.equal(providerModelsFetchedAt('anthropic'), null);

    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    assert.equal(await refreshAnthropicModels(), true);
    assert.match(net.calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/models/);
    assert.deepEqual(anthropic(), [
      ['claude-opus-9', 'Claude Opus 9'],
      ['claude-haiku-5-5', 'Claude Haiku 5.5'],
      ['claude-newkind-1', 'Claude Newkind 1'],
    ]);
    assert.equal(LLM_MODELS[0].id, MODEL, 'the Bedrock models are unchanged and stay first');
    assert.ok(providerModelsFetchedAt('anthropic') > 0);
    assert.equal(setLlmModel('claude-opus-9'), true);
    assert.equal(setLlmModel('claude-sonnet-5-6'), false);
    assert.deepEqual([llmPrice('claude-haiku-5-5'), llmPrice('claude-opus-9'), llmPrice('claude-newkind-1')], [
      { input: 0.1, output: 0.5 },
      { input: 4, output: 20 },
      { input: 2, output: 10 },
    ]);
    assert.deepEqual(llmPrice('claude-opus-4-8'), { input: 5, output: 25 }, 'records of a model gone from the list still use its unit price when it is in the table');

    net.restore();
    net = stubFetch(() => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401));
    assert.equal(await refreshAnthropicModels(), false);
    assert.equal(providerModelsError('anthropic'), 'denied', 'the rejected API key is remembered and shown in the UI');
    assert.equal(anthropic().length, 3);
    assert.equal(anthropic()[0][0], 'claude-opus-9');
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    setProviderModels('anthropic', null);
    chooseLlm();
  }
  assert.deepEqual(anthropic().map(([id]) => id), ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'], 'falls back to the initial list');
});

test('Bedrock model list is replaced from the inference profile list: one widest-scope profile per model, Claude newest first and the rest by name', async () => {
  const profile = (inferenceProfileId, inferenceProfileName = 'x', status = 'ACTIVE') => ({ inferenceProfileId, inferenceProfileName, status, type: 'SYSTEM_DEFINED' });
  const bedrock = () => LLM_MODELS.filter((m) => m.provider === 'bedrock').map((m) => [m.id, m.name, m.api]);
  try {
    assert.equal(providerModelsFetchedAt('bedrock'), null);
    const ok = await refreshBedrockModels(async () => [
      profile('global.openai.gpt-9', 'Global OpenAI GPT 9'),
      profile('apac.amazon.nova-pro-v1:0', 'APAC Nova Pro'),
      profile('jp.amazon.nova-2-lite-v1:0', 'JP Amazon Nova 2 Lite'), // For the same model, only the wider scope (global.) is listed
      profile('global.amazon.nova-2-lite-v1:0', 'GLOBAL Amazon Nova 2 Lite'),
      profile('global.anthropic.claude-haiku-5-5'),
      profile('jp.anthropic.claude-sonnet-5-6'),
      profile('global.anthropic.claude-sonnet-5-6'),
      profile('global.anthropic.claude-opus-5-6'),
      profile('global.anthropic.claude-opus-5'),
      profile('global.anthropic.claude-opus-4-7'),
      profile('global.anthropic.claude-opus-4-6-v1'), // Claude before 4.7 is called through the Converse API
      profile('global.anthropic.claude-fable-5-2', 'x', 'LEGACY'), // Not in a usable state
      profile('global.cohere.embed-v4:0', 'Global Cohere Embed v4'), // A model that does not generate text
      profile('global.twelvelabs.pegasus-1-2-v1:0', 'Global TwelveLabs Pegasus'),
    ]);
    assert.equal(ok, true);
    assert.deepEqual(bedrock(), [
      ['global.anthropic.claude-opus-5-6', 'Claude Opus 5.6', 'messages'],
      ['global.anthropic.claude-sonnet-5-6', 'Claude Sonnet 5.6', 'messages'],
      ['global.anthropic.claude-haiku-5-5', 'Claude Haiku 5.5', 'messages'],
      ['global.anthropic.claude-opus-5', 'Claude Opus 5', 'messages'],
      ['global.anthropic.claude-opus-4-7', 'Claude Opus 4.7', 'messages'],
      ['global.anthropic.claude-opus-4-6-v1', 'Claude Opus 4.6', 'converse'],
      ['global.amazon.nova-2-lite-v1:0', 'Amazon Nova 2 Lite', 'converse'],
      ['apac.amazon.nova-pro-v1:0', 'Nova Pro', 'converse'],
      ['global.openai.gpt-9', 'OpenAI GPT 9', 'converse'],
    ]);
    assert.deepEqual(
      [...new Set(LLM_MODELS.filter((m) => m.provider === 'bedrock').map((m) => `${m.vendor}:${m.vendorName}`))],
      ['anthropic:Anthropic', 'amazon:Amazon', 'openai:OpenAI'],
    );
    assert.ok(providerModelsFetchedAt('bedrock') > 0);
    assert.equal(getLlmModel(), MODEL, 'the chosen model stays even when the first in the list changes');
    assert.equal(setLlmModel('global.anthropic.claude-opus-5-6'), true);
    const opus = LLM_MODELS.find((m) => m.id === 'global.anthropic.claude-opus-5-6');
    assert.deepEqual([opus.priceName, opus.cost], ['Claude Opus 5.6', { input: 4, output: 20 }]);
    assert.deepEqual(llmPrice('global.anthropic.claude-haiku-5-5'), { input: 0.1, output: 0.5 });
    const nova = LLM_MODELS.find((m) => m.id === 'apac.amazon.nova-pro-v1:0');
    assert.deepEqual([nova.priceName, nova.cost], [undefined, null]);
    assert.equal(llmPrice('apac.amazon.nova-pro-v1:0'), null);
    assert.equal(llmPrice('global.meta.llama-gone'), null);

    assert.equal(providerModelsError('bedrock'), null);
    assert.equal(await refreshBedrockModels(async () => { throw Object.assign(new Error('not authorized'), { name: 'AccessDeniedException' }); }), false);
    assert.equal(providerModelsError('bedrock'), 'denied', 'the missing permission is remembered and shown in the UI');
    assert.equal(await refreshBedrockModels(async () => [profile('global.cohere.embed-v4:0')]), false);
    assert.equal(providerModelsError('bedrock'), 'failed');
    assert.equal(bedrock().length, 9);

    chooseLlm();
    await refreshBedrockModels(async () => [profile('global.anthropic.claude-opus-5-6'), profile('global.anthropic.claude-haiku-5-5')]);
    assert.equal(providerModelsError('bedrock'), null, 'the failure record is cleared once the list is fetched');
    assert.equal(getLlmModel(), NONE, 'the chosen model left the list, so no model is used');
  } finally {
    setProviderModels('bedrock', null);
    chooseLlm();
  }
  assert.deepEqual(bedrock(), [[MODEL, 'Claude Sonnet 5.6', 'messages']], 'falls back to the initial Bedrock list');
});

test('non-Claude Bedrock models are called through the Converse API, with no estimated cost and not included in the total', async () => {
  const NOVA = 'apac.amazon.nova-pro-v1:0';
  const original = BedrockRuntimeClient.prototype.send;
  const sent = [];
  let reply = () => ({ output: { message: { content: [{ text: ' Nova summary ' }] } }, stopReason: 'end_turn', usage: { inputTokens: 900, outputTokens: 120 } });
  BedrockRuntimeClient.prototype.send = async function (command) {
    sent.push(command.input);
    return reply(command.input);
  };
  net = stubFetch(() => assert.fail('the Messages API is not called'));
  try {
    setProviderModels('bedrock', [{ id: MODEL, name: 'Claude Sonnet 5.6' }, { id: NOVA, name: 'Nova Pro' }]);
    assert.equal(setLlmModel(NOVA), true);
    assert.equal(await summarize({ title: 'T', text: 'body' }), 'Nova summary');

    assert.equal(sent.length, 1);
    assert.equal(sent[0].modelId, NOVA);
    assert.match(sent[0].system[0].text, /summarizes technical articles and news in Japanese/);
    assert.deepEqual(sent[0].messages, [{ role: 'user', content: [{ text: '<article>\n<title>T</title>\nbody\n</article>' }] }]);
    assert.deepEqual(sent[0].inferenceConfig, { maxTokens: 4000 });
    assert.deepEqual(rows(), [{ label: 'T', model: NOVA, input_tokens: 900, output_tokens: 120, error: null }]);

    const report = usageReport();
    assert.equal(report.cost_per_million, null);
    assert.equal(report.calls[0].cost, null);
    assert.equal(report.months[0].cost, 0);
    assert.equal(report.months[0].input_tokens, 900);

    sent.length = 0;
    reply = (input) => {
      if (input.inferenceConfig) throw Object.assign(new Error('The maximum tokens you requested exceeds the model limit'), { name: 'ValidationException', $metadata: { httpStatusCode: 400 } });
      return { output: { message: { content: [{ text: 'ok' }] } }, stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } };
    };
    assert.equal(await summarize({ title: 'T', text: 'body' }), 'ok');
    assert.deepEqual(sent.map((input) => 'inferenceConfig' in input), [true, false]);

    reply = () => ({ output: { message: { content: [] } }, stopReason: 'content_filtered', usage: { inputTokens: 5, outputTokens: 0 } });
    await assert.rejects(summarize({ title: 'T', text: 'body' }), SummaryError);
    reply = () => {
      throw Object.assign(new Error('not authorized'), { name: 'AccessDeniedException', $metadata: { httpStatusCode: 403 } });
    };
    await assert.rejects(summarize({ title: 'T', text: 'body' }), (err) => err.status === 403);
  } finally {
    BedrockRuntimeClient.prototype.send = original;
    setProviderModels('bedrock', null);
    chooseLlm();
  }
});

test('family and version are read from the model ID, and the date is not counted as the minor version', () => {
  const read = (id) => {
    const model = parseModelId(id);
    return model && [model.family, model.major, model.minor, model.name];
  };
  assert.deepEqual(read('global.anthropic.claude-sonnet-5-6'), ['sonnet', 5, 6, 'Claude Sonnet 5.6']);
  assert.deepEqual(read('claude-opus-5'), ['opus', 5, 0, 'Claude Opus 5']);
  assert.deepEqual(read('anthropic.claude-opus-4-20250514-v1:0'), ['opus', 4, 0, 'Claude Opus 4']);
  assert.deepEqual(read('anthropic.claude-haiku-4-5-20251001-v1:0'), ['haiku', 4, 5, 'Claude Haiku 4.5']);
  assert.equal(read('anthropic.claude-3-5-sonnet-20241022-v2:0'), null);
});

const api = new Hono();
installAiApi(api);
api.onError((err, c) => c.json({ error: err.message }, err.status ?? 500));

test('the model is the one chosen when the summary was asked for, even if it changes while the full text is fetched or the LLM answers', async () => {
  const feedId = Number(db.prepare("INSERT INTO feeds (url, created_at) VALUES ('http://203.0.113.20/model.xml', 0)").run().lastInsertRowid);
  const id = Number(db.prepare("INSERT INTO articles (feed_id, guid, title, url, published_at, created_at) VALUES (?, 'm', 'M', ?, 0, 0)").run(feedId, `${HOST}/page`).lastInsertRowid);
  const page = `<html><body><article><h1>M</h1><p>${'Some text of the article, long enough to be taken as its body. '.repeat(20)}</p></article></body></html>`;
  let status = 403;
  net = stubFetch((url) => {
    setLlmModel(NONE);
    if (url === `${HOST}/page`) return htmlResponse(page);
    return status === 200 ? json(message()) : json({ message: 'not authorized' }, status);
  });
  try {
    chooseLlm();
    const refused = await api.request(`/articles/${id}/summarize`, { method: 'POST' });
    assert.equal(refused.status, 502);
    assert.equal((await refused.json()).error, t('summary.bedrock_permission_error'));
    status = 200;
    chooseLlm();
    db.prepare('UPDATE articles SET full_html = NULL WHERE id = ?').run(id);
    assert.equal((await api.request(`/articles/${id}/summarize`, { method: 'POST' })).status, 200);
    assert.deepEqual(rows().map((row) => row.model), [MODEL, MODEL]);
  } finally {
    chooseLlm();
    db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
  }
});

test('a summary that arrives after its article was deleted is not saved to an article taken in meanwhile', async () => {
  const addFeed = (url) => ({ id: Number(db.prepare('INSERT INTO feeds (url, created_at) VALUES (?, 0)').run(url).lastInsertRowid), url });
  const take = (feed, guid) => {
    saveParsed(feed, { title: 'F', link: null, items: [{ guid, formerGuids: [], url: null, title: guid, author: null, snippet: '', content: `<p>${'text '.repeat(100)}</p>`, image: null, published: null }] });
    return db.prepare('SELECT id FROM articles WHERE feed_id = ? AND guid = ?').get(feed.id, guid).id;
  };
  const [deleted, kept] = [addFeed('http://127.0.0.1/deleted.xml'), addFeed('http://127.0.0.1/kept.xml')];
  const id = take(deleted, 'old');
  let next;
  net = stubFetch(() => {
    db.prepare('DELETE FROM feeds WHERE id = ?').run(deleted.id);
    next = take(kept, 'new');
    return json(message());
  });

  assert.equal((await api.request(`/articles/${id}/summarize`, { method: 'POST' })).status, 404);
  assert.notEqual(next, id);
  assert.equal(db.prepare('SELECT summary FROM articles WHERE id = ?').get(next).summary, null);
});

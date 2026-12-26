import Anthropic from '@anthropic-ai/sdk';
import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import { BedrockClient, ListInferenceProfilesCommand } from '@aws-sdk/client-bedrock';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { LLM_MODELS, providerKey, setProviderModels, parseModelId, bedrockApi, isOpenAiModelId } from './settings.js';

export { parseModelId };

const env = (name, fallback) => (process.env[name] ?? '').trim() || fallback;

const options = {
  timeout: 120_000,
  maxRetries: 1,
  // Use the fetch that is current at each call (so tests can swap out the network)
  fetch: (...args) => globalThis.fetch(...args),
};

// In Tokyo the Messages API side (bedrock-mantle) has no Sonnet 5.6, so use bedrock-runtime
const bedrock = new AnthropicBedrock({ awsRegion: env('BEDROCK_REGION', env('AWS_REGION', 'ap-northeast-1')), ...options });

let anthropic = null;
let anthropicKey = null;
function anthropicClient() {
  const key = providerKey('anthropic');
  if (!anthropic || key !== anthropicKey) {
    anthropic = new Anthropic({ apiKey: key, ...options });
    anthropicKey = key;
  }
  return anthropic;
}

let converseClient;
async function converse({ model, system, content, maxTokens, timeout }) {
  converseClient ??= new BedrockRuntimeClient({ region: env('BEDROCK_REGION', env('AWS_REGION', 'ap-northeast-1')), maxAttempts: 2 });
  const send = (inferenceConfig) =>
    converseClient.send(
      new ConverseCommand({ modelId: model, system: [{ text: system }], messages: [{ role: 'user', content: [{ text: content }] }], ...(inferenceConfig ? { inferenceConfig } : {}) }),
      { abortSignal: AbortSignal.timeout(timeout ?? options.timeout) },
    );
  let res;
  try {
    try {
      res = await send({ maxTokens });
    } catch (err) {
      // For models that do not accept the requested length, retry without specifying a length
      if (err.name !== 'ValidationException' || !/max.?tokens|maximum tokens/i.test(err.message ?? '')) throw err;
      res = await send(null);
    }
  } catch (err) {
    err.status ??= err.$metadata?.httpStatusCode;
    throw err;
  }
  const text = (res.output?.message?.content ?? []).map((block) => (typeof block.text === 'string' ? block.text : '')).join('');
  const stop = res.stopReason === 'max_tokens' ? 'max_tokens' : ['content_filtered', 'guardrail_intervened'].includes(res.stopReason) ? 'refusal' : 'end';
  return { text: text.trim(), stop, model, usage: { input_tokens: res.usage?.inputTokens ?? 0, output_tokens: res.usage?.outputTokens ?? 0 } };
}

async function messages(client, { model, system, content, maxTokens, timeout }) {
  const message = await client.messages.create(
    {
      model,
      max_tokens: maxTokens,
      output_config: { effort: 'low' },
      system,
      messages: [{ role: 'user', content }],
    },
    timeout ? { timeout } : undefined,
  );
  const text = message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
  const stop = message.stop_reason === 'refusal' ? 'refusal' : message.stop_reason === 'max_tokens' ? 'max_tokens' : 'end';
  return { text, stop, model: message.model || model, usage: { input_tokens: message.usage?.input_tokens ?? 0, output_tokens: message.usage?.output_tokens ?? 0 } };
}

const OPENAI_URL = 'https://api.openai.com/v1';
async function openai(path, body, timeout) {
  const res = await globalThis.fetch(`${OPENAI_URL}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${providerKey('openai')}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout ?? options.timeout),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = data?.error ?? {};
    throw Object.assign(new Error(error.message || `OpenAI ${res.status}`), { name: 'OpenAIError', status: res.status, code: error.code ?? null, param: error.param ?? null });
  }
  return data;
}

async function chat({ model, system, content, maxTokens, timeout }) {
  const send = (effort) =>
    openai(
      '/chat/completions',
      { model, messages: [{ role: 'developer', content: system }, { role: 'user', content }], max_completion_tokens: maxTokens, ...(effort ? { reasoning_effort: effort } : {}) },
      timeout,
    );
  let data;
  try {
    data = await send('low');
  } catch (err) {
    // Models without reasoning refuse the effort, so retry without it
    if (err.status !== 400 || err.param !== 'reasoning_effort') throw err;
    data = await send(null);
  }
  const choice = data?.choices?.[0] ?? {};
  const text = typeof choice.message?.content === 'string' ? choice.message.content.trim() : '';
  const stop = choice.message?.refusal || choice.finish_reason === 'content_filter' ? 'refusal' : choice.finish_reason === 'length' ? 'max_tokens' : 'end';
  // The response names a dated snapshot; the usage record keeps the ID that was chosen in the settings
  return { text, stop, model, usage: { input_tokens: data?.usage?.prompt_tokens ?? 0, output_tokens: data?.usage?.completion_tokens ?? 0 } };
}

export function complete(request) {
  const model = LLM_MODELS.find((m) => m.id === request.model);
  if (model?.provider === 'anthropic') return messages(anthropicClient(), request);
  if (model ? model.provider === 'openai' : isOpenAiModelId(request.model)) return chat(request);
  return (model ? model.api : bedrockApi(request.model)) === 'converse' ? converse(request) : messages(bedrock, request);
}

const listErrors = { bedrock: null, anthropic: null, openai: null };
export const providerModelsError = (provider) => listErrors[provider] ?? null;
const errorKind = (err) => {
  const status = err.status ?? err.$metadata?.httpStatusCode;
  return status === 401 || status === 403 || err.name === 'AccessDeniedException' ? 'denied' : 'failed';
};

// Models that do not generate text (embedding, reranking, video understanding, etc.). The list API does not return the kind, so exclude them by ID
const NOT_TEXT_GENERATION = /embed|rerank|twelvelabs\.|stability\./i;
// One model has several inference profiles with different scopes, so show only the first one in this order
const PROFILE_SCOPES = ['global', 'jp', 'apac'];
const scopeRank = (id) => {
  const rank = PROFILE_SCOPES.indexOf(id.split('.')[0]);
  return rank < 0 ? PROFILE_SCOPES.length : rank;
};
const FAMILIES = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'];

let bedrockControl;
async function listInferenceProfiles() {
  bedrockControl ??= new BedrockClient({ region: env('BEDROCK_REGION', env('AWS_REGION', 'ap-northeast-1')) });
  const profiles = [];
  let token;
  do {
    const page = await bedrockControl.send(new ListInferenceProfilesCommand({ typeEquals: 'SYSTEM_DEFINED', nextToken: token }));
    profiles.push(...(page.inferenceProfileSummaries ?? []));
    token = page.nextToken;
  } while (token);
  return profiles;
}

export async function refreshBedrockModels(list = listInferenceProfiles) {
  try {
    const byModel = new Map();
    for (const profile of await list()) {
      const id = profile.inferenceProfileId ?? '';
      if (!id.includes('.') || (profile.status && profile.status !== 'ACTIVE') || NOT_TEXT_GENERATION.test(id)) continue;
      const key = id.slice(id.indexOf('.') + 1);
      const current = byModel.get(key);
      if (!current || scopeRank(id) < scopeRank(current.id)) byModel.set(key, { id, profileName: profile.inferenceProfileName });
    }
    const models = [...byModel.values()].map(({ id, profileName }) => {
      const claude = id.includes('.anthropic.') ? parseModelId(id) : null;
      // Build Claude names from the ID (the AWS price list is also searched by names of this form)
      const name = claude?.name ?? (String(profileName ?? '').replace(/^(global|apac|jp|us|eu)\s+/i, '').trim() || id);
      return { id, name, claude };
    });
    if (!models.length) {
      listErrors.bedrock = 'failed';
      return false;
    }
    models.sort((a, b) => {
      if (a.claude && b.claude) {
        return b.claude.major - a.claude.major || b.claude.minor - a.claude.minor || FAMILIES.indexOf(a.claude.family) - FAMILIES.indexOf(b.claude.family);
      }
      if (a.claude || b.claude) return a.claude ? -1 : 1;
      return a.name.localeCompare(b.name, 'en', { numeric: true });
    });
    setProviderModels('bedrock', models);
    listErrors.bedrock = null;
    return true;
  } catch (err) {
    listErrors.bedrock = errorKind(err);
    console.error('bedrock model list failed:', err.$metadata?.httpStatusCode ?? '', err.name, err.message);
    return false;
  }
}

export async function refreshAnthropicModels() {
  if (!providerKey('anthropic')) {
    listErrors.anthropic = null;
    return false;
  }
  try {
    const models = [];
    for await (const model of anthropicClient().models.list()) {
      // Requests specify effort, so models that do not support it (they return 400) are left out of the list
      const effort = model.capabilities?.effort;
      if (effort && !(effort.low?.supported ?? effort.supported)) continue;
      models.push({ id: model.id, name: model.display_name || model.id });
    }
    if (!models.length) {
      listErrors.anthropic = 'failed';
      return false;
    }
    setProviderModels('anthropic', models);
    listErrors.anthropic = null;
    return true;
  } catch (err) {
    listErrors.anthropic = errorKind(err);
    console.error('anthropic model list failed:', err.status ?? '', err.name, err.message);
    return false;
  }
}

// The list API does not return the kind of a model, so text generation models are picked by ID
const OPENAI_NOT_TEXT_GENERATION = /audio|realtime|tts|transcribe|whisper|image|embedding|moderation|search|instruct|codex|computer-use|deep-research/i;
// A dated snapshot ("…-2026-01-15") duplicates the alias it belongs to
const OPENAI_SNAPSHOT = /-\d{4}-\d{2}-\d{2}$/;
const OPENAI_LIST_MAX_PAGES = 5;

export async function refreshOpenAiModels() {
  if (!providerKey('openai')) {
    listErrors.openai = null;
    return false;
  }
  try {
    const found = [];
    let after = '';
    for (let page = 0; page < OPENAI_LIST_MAX_PAGES; page++) {
      const data = await openai(`/models${after ? `?after=${encodeURIComponent(after)}` : ''}`);
      found.push(...(data?.data ?? []));
      if (!data?.has_more || !data.last_id) break;
      after = data.last_id;
    }
    const models = found
      .filter((m) => typeof m?.id === 'string' && isOpenAiModelId(m.id) && !OPENAI_NOT_TEXT_GENERATION.test(m.id) && !OPENAI_SNAPSHOT.test(m.id))
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
      .map((m) => ({ id: m.id, name: m.id }));
    if (!models.length) {
      listErrors.openai = 'failed';
      return false;
    }
    setProviderModels('openai', models);
    listErrors.openai = null;
    return true;
  } catch (err) {
    listErrors.openai = errorKind(err);
    console.error('openai model list failed:', err.status ?? '', err.name, err.message);
    return false;
  }
}

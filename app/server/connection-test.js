// This makes a real call, so it costs a little
import { complete } from './llm-client.js';
import { translateTitle, failureReason } from './translate.js';
import { LLM_MODELS, getLlmModel, llmProviderName, getTranslateEngine, engineName, getLanguage, NONE } from './settings.js';
import { t } from './i18n.js';

const TIMEOUT_MS = 30_000;
// Thinking counts too, so allow more than the length of the answer
const MAX_TOKENS = 1000;
const SAMPLE = { en: 'The quick brown fox jumps over the lazy dog.', fr: 'Le vif renard brun saute par-dessus le chien paresseux.' };
const SAMPLE_MAX_CHARS = 120;

const detail = (reason, err) => [reason, String(err.message || '').slice(0, 200)].filter(Boolean).join(': ');

async function run(name, action) {
  const started = Date.now();
  try {
    return { ok: true, name, sample: String(await action()).slice(0, SAMPLE_MAX_CHARS), ms: Date.now() - started };
  } catch (err) {
    console.error('connection test failed:', name, err.name, err.status ?? '', err.message);
    return { ok: false, name, message: err.reason ?? String(err.message || err), ms: Date.now() - started };
  }
}

export function testLlm() {
  const model = getLlmModel();
  const name = `${llmProviderName(model)} / ${LLM_MODELS.find((m) => m.id === model)?.name ?? model}`;
  return run(name, async () => {
    if (model === NONE) throw new Error(t('summary.no_model'));
    let result;
    try {
      result = await complete({ model, system: 'This is a connection check. Reply with only the word you are asked for.', content: 'Reply with only "OK".', maxTokens: MAX_TOKENS, timeout: TIMEOUT_MS });
    } catch (err) {
      throw Object.assign(err, { reason: detail(err.status ? `${llmProviderName(model)} ${err.status}` : err.name, err) });
    }
    if (result.stop === 'refusal' || !result.text) throw new Error(t('test.no_answer'));
    return result.text;
  });
}

export function testTranslate() {
  const language = getLanguage();
  return run(engineName(getTranslateEngine()), async () => {
    try {
      return (await translateTitle(language === 'en' ? SAMPLE.fr : SAMPLE.en, { source: 'test', label: t('test.label') }, language)).text;
    } catch (err) {
      const reason = failureReason(err);
      throw Object.assign(err, { reason: reason === err.message ? reason : detail(reason, err) });
    }
  });
}

import { db } from './db.js';
import en from './locales/en.js';
import ja from './locales/ja.js';

export const LANGUAGES = ['ja', 'en'].map((code) => ({ code }));
export const languageId = (code) => `language.${String(code).toLowerCase().replace('-', '_')}`;
const FALLBACK_LANGUAGE = 'en';
const LANGUAGE_BEFORE_RECORDED = 'ja';

const isSupported = (code) => LANGUAGES.some((l) => l.code === code);

export function getLanguage() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'language'").get();
  if (row && isSupported(row.value)) return row.value;
  const display = getDisplayLanguage();
  return isSupported(display) ? display : FALLBACK_LANGUAGE;
}

export function setLanguage(code) {
  if (!isSupported(code)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('language', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(code);
  return true;
}

export const THEMES = ['system', 'light', 'dark', 'sky', 'violet', 'midnight'];
const DEFAULT_THEME = 'system';

export function getTheme() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'theme'").get();
  return row && THEMES.includes(row.value) ? row.value : DEFAULT_THEME;
}

export function setTheme(theme) {
  if (!THEMES.includes(theme)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('theme', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(theme);
  return true;
}

export const HOME_DAYS_CHOICES = [1, 2, 3, 7];
export const DEFAULT_HOME_DAYS = 1;

export function getHomeDays() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'home_days'").get();
  const days = row ? Number(row.value) : NaN;
  return HOME_DAYS_CHOICES.includes(days) ? days : DEFAULT_HOME_DAYS;
}

export function setHomeDays(days) {
  if (!HOME_DAYS_CHOICES.includes(days)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('home_days', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(days));
  return true;
}

export const RECOMMEND_ARTICLES_CHOICES = [20, 50, 100, 200];
export const DEFAULT_RECOMMEND_ARTICLES = 50;

export function getRecommendArticles() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'recommend_articles'").get();
  const count = row ? Number(row.value) : NaN;
  return RECOMMEND_ARTICLES_CHOICES.includes(count) ? count : DEFAULT_RECOMMEND_ARTICLES;
}

export function setRecommendArticles(count) {
  if (!RECOMMEND_ARTICLES_CHOICES.includes(count)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('recommend_articles', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(count));
  return true;
}

export const UNCATEGORIZED = 'none';

// The hidden categories are kept, not the shown ones, so that a category added later is shown on Home
export function getHomeHiddenCategories() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'home_hidden_categories'").get();
  try {
    const ids = JSON.parse(row?.value ?? '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

export function setHomeHiddenCategories(ids) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('home_hidden_categories', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify([...new Set(ids)]));
}

// Number of days to keep read articles. 0 means never remove
export const ARTICLE_RETENTION_CHOICES = [30, 60, 90, 180, 365, 0];
export const DEFAULT_ARTICLE_RETENTION_DAYS = 90;

export function getArticleRetentionDays() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'article_retention_days'").get();
  const days = row ? Number(row.value) : NaN;
  return ARTICLE_RETENTION_CHOICES.includes(days) ? days : DEFAULT_ARTICLE_RETENTION_DAYS;
}

export function setArticleRetentionDays(days) {
  if (!ARTICLE_RETENTION_CHOICES.includes(days)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('article_retention_days', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(days));
  return true;
}

// Each name is what the language calls itself. When adding one, add its translations too (server/locales/ and web/src/locales/)
export const DISPLAY_LANGUAGES = [
  { code: 'ja', name: ja['display_language.name'] },
  { code: 'en', name: en['display_language.name'] },
];
const DEFAULT_DISPLAY_LANGUAGE = 'en';

const isDisplayLanguage = (code) => DISPLAY_LANGUAGES.some((l) => l.code === code);

export function getDisplayLanguage() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'display_language'").get();
  return row && isDisplayLanguage(row.value) ? row.value : DEFAULT_DISPLAY_LANGUAGE;
}

export function setDisplayLanguage(code) {
  if (!isDisplayLanguage(code)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('display_language', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(code);
  return true;
}

export const LLM_PROVIDERS = [
  { id: 'bedrock', name: 'Amazon Bedrock' },
  { id: 'anthropic', name: 'Anthropic', keyEnv: 'ANTHROPIC_API_KEY' },
  { id: 'openai', name: 'OpenAI', keyEnv: 'OPENAI_API_KEY' },
];

export const providerKey = (id) => {
  const provider = LLM_PROVIDERS.find((p) => p.id === id);
  return provider?.keyEnv ? (process.env[provider.keyEnv] ?? '').trim() : '';
};

export const isProviderAvailable = (id) => {
  const provider = LLM_PROVIDERS.find((p) => p.id === id);
  return Boolean(provider) && (!provider.keyEnv || Boolean(providerKey(id)));
};

// Dollars per million tokens. Neither the list API nor the AWS price list has these unit prices, so they are kept here (update them here when the prices change)
const ANTHROPIC_PRICES = {
  'claude-fable-5-2': { input: 8, output: 40 },
  'claude-mythos-5-2': { input: 8, output: 40 },
  'claude-fable-5-1': { input: 10, output: 50 },
  'claude-mythos-5-1': { input: 10, output: 50 },
  'claude-fable-5': { input: 10, output: 50 },
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-opus-4-7': { input: 5, output: 25 },
  'claude-opus-4-6': { input: 5, output: 25 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
const ANTHROPIC_FAMILY_PRICES = [
  ['claude-fable-', { input: 8, output: 40 }],
  ['claude-mythos-', { input: 8, output: 40 }],
  ['claude-opus-', { input: 4, output: 20 }],
  ['claude-sonnet-', { input: 2, output: 10 }],
  ['claude-haiku-', { input: 0.1, output: 0.5 }],
];
export const anthropicCost = (id) =>
  ANTHROPIC_PRICES[id] ?? ANTHROPIC_FAMILY_PRICES.find(([prefix]) => String(id).startsWith(prefix))?.[1] ?? null;

// The list shown before any list has been fetched from the API. Bedrock ids are inference profile IDs
const FALLBACK_MODELS = {
  bedrock: [{ id: 'global.anthropic.claude-sonnet-5-6', name: 'Claude Sonnet 5.6' }],
  anthropic: [
    { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' },
    { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
  ],
  openai: [
    { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol' },
    { id: 'gpt-6.3-astra', name: 'gpt-6.3-astra' },
    { id: 'gpt-6-luna', name: 'gpt-6-luna' },
  ],
};
const FALLBACK_COST = { input: 2, output: 10 };

// In old-style IDs (claude-3-5-sonnet-… and dated ones), the version is followed by an 8-digit date, which is not counted as the minor part
export function parseModelId(id) {
  const match = String(id).match(/claude-(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/);
  if (!match) return null;
  const [, family, major, minor = '0'] = match;
  return { family, major: Number(major), minor: Number(minor), name: `Claude ${family[0].toUpperCase()}${family.slice(1)} ${major}${minor === '0' ? '' : `.${minor}`}` };
}

// Claude 4.7 and later are called through the Messages API. Earlier Claude models do not accept the API version the current SDK sends, so they are called through the Converse API like non-Claude models
const MESSAGES_MIN_VERSION = [4, 7];
export function bedrockApi(id) {
  const claude = String(id).includes('.anthropic.') ? parseModelId(id) : null;
  const [major, minor] = MESSAGES_MIN_VERSION;
  return claude && (claude.major > major || (claude.major === major && claude.minor >= minor)) ? 'messages' : 'converse';
}

// Bedrock IDs have the form "scope.vendor.model", so read the vendor from the second part
const VENDOR_NAMES = { anthropic: 'Anthropic', amazon: 'Amazon', openai: 'OpenAI', xai: 'xAI', moonshotai: 'Moonshot AI', zai: 'Z.AI', meta: 'Meta', mistral: 'Mistral AI', deepseek: 'DeepSeek', cohere: 'Cohere', qwen: 'Qwen', google: 'Google' };
const vendorOf = (key) => ({ vendor: key, vendorName: VENDOR_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1) });
const bedrockVendor = (id) => vendorOf(String(id).split('.')[1] || 'other');

const toModel = {
  bedrock: ({ id, name }) => {
    const api = bedrockApi(id);
    const claude = id.indexOf('claude-');
    const cost = claude < 0 ? null : (anthropicCost(id.slice(claude)) ?? { ...FALLBACK_COST });
    return { id, provider: 'bedrock', ...bedrockVendor(id), api, name, ...(api === 'messages' ? { priceName: name } : {}), cost };
  },
  anthropic: ({ id, name }) => ({ id, provider: 'anthropic', ...vendorOf('anthropic'), api: 'messages', name, cost: anthropicCost(id) ?? { ...FALLBACK_COST } }),
  // OpenAI has no price API and no price table is kept, so usage on these models is left out of the cost estimates
  openai: ({ id, name }) => ({ id, provider: 'openai', ...vendorOf('openai'), api: 'chat', name, cost: null }),
};

const savedKey = (provider) => `${provider}_models`;
function savedModels(provider) {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(savedKey(provider));
    const saved = row ? JSON.parse(row.value) : null;
    const ok = Array.isArray(saved?.models) && saved.models.length && saved.models.every((m) => typeof m?.id === 'string' && typeof m?.name === 'string');
    return ok ? saved : null;
  } catch {
    return null;
  }
}

const build = () => LLM_PROVIDERS.flatMap((p) => (savedModels(p.id)?.models ?? FALLBACK_MODELS[p.id]).map(toModel[p.id]));

// This is replaced when the list is fetched again, so callers read this value each time
export let LLM_MODELS = build();

export function setProviderModels(provider, models) {
  if (models) {
    const value = JSON.stringify({ at: Date.now(), models: models.map(({ id, name }) => ({ id, name })) });
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(savedKey(provider), value);
  } else {
    db.prepare('DELETE FROM settings WHERE key = ?').run(savedKey(provider));
  }
  LLM_MODELS = build();
}

export const providerModelsFetchedAt = (provider) => savedModels(provider)?.at ?? null;

// Nothing is chosen at first, so that no billed call happens until the user picks a model or an engine
export const NONE = 'none';

export const isLlmModelAvailable = (id) => {
  if (id === NONE) return true;
  const model = LLM_MODELS.find((m) => m.id === id);
  return Boolean(model) && isProviderAvailable(model.provider);
};

export const llmProviderName = (id) => {
  const model = LLM_MODELS.find((m) => m.id === id);
  return LLM_PROVIDERS.find((p) => p.id === model?.provider)?.name ?? '';
};

const savedLlmModel = () => db.prepare("SELECT value FROM settings WHERE key = 'llm_model'").get()?.value ?? NONE;

export function getLlmModel() {
  const id = savedLlmModel();
  return isLlmModelAvailable(id) ? id : NONE;
}

export function unavailableLlmModel() {
  const id = savedLlmModel();
  return isLlmModelAvailable(id) ? null : id;
}

// Bedrock IDs have the form "scope.vendor.model". OpenAI IDs can contain a dot too ("gpt-6.2-sol"), but never as "word.word."
export const isBedrockModelId = (id) => /^[a-z]+\.[a-z0-9]+\./.test(String(id));
export const isOpenAiModelId = (id) => /^(gpt-|chatgpt-|o\d)/.test(String(id));

// Reads the saved value, so a model that left the list still counts
export function usesBedrock() {
  const id = savedLlmModel();
  return id !== NONE && isBedrockModelId(id);
}

export function setLlmModel(id) {
  if (!isLlmModelAvailable(id)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('llm_model', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(id);
  // Otherwise choosing a model later, for summaries only, would quietly turn LLM translation back on
  if (id === NONE) db.prepare("UPDATE settings SET value = ? WHERE key = 'translate_engine' AND value = 'llm'").run(NONE);
  return true;
}

export const TRANSLATE_ENGINES = [
  { id: 'llm', name: 'LLM' },
  { id: 'google', name: 'Google Cloud Translation', keyEnv: 'GOOGLE_TRANSLATE_API_KEY' },
  { id: 'deepl', name: 'DeepL', keyEnv: 'DEEPL_API_KEY' },
];

export const engineKey = (id) => {
  const engine = TRANSLATE_ENGINES.find((e) => e.id === id);
  return engine?.keyEnv ? (process.env[engine.keyEnv] ?? '').trim() : '';
};

export const isEngineAvailable = (id, model = getLlmModel()) => {
  if (id === NONE) return true;
  const engine = TRANSLATE_ENGINES.find((e) => e.id === id);
  return Boolean(engine) && (engine.keyEnv ? Boolean(engineKey(id)) : model !== NONE);
};

// Removed engines. They cannot be selected, but they remain in the usage records, so only their names are kept
const RETIRED_ENGINES = { amazon: 'Amazon Translate' };

export const engineName = (id) => TRANSLATE_ENGINES.find((e) => e.id === id)?.name ?? RETIRED_ENGINES[id] ?? id;

export function getTranslateEngine() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'translate_engine'").get();
  return row && isEngineAvailable(row.value) ? row.value : NONE;
}

export function setTranslateEngine(id) {
  if (!isEngineAvailable(id)) return false;
  db.prepare("INSERT INTO settings (key, value) VALUES ('translate_engine', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(id);
  return true;
}

// Prompts are written in English, so they name the language in English
export const languageName = (code) => en[languageId(code)] ?? code;

// Regional and script variants (en and en-US) are treated as the same language
const base = (code) => String(code).toLowerCase().split('-')[0];
export const sameLanguage = (a, b) => Boolean(a && b) && base(a) === base(b);

// Translations and summaries made before the language was recorded are Japanese
export const savedIn = (code) => code || LANGUAGE_BEFORE_RECORDED;

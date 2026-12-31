import { db } from './db.js';
import { HttpError } from './net.js';
import { listCategories } from './api-feeds.js';
import { testLlm, testTranslate } from './connection-test.js';
import { refreshBedrockModels, providerModelsError } from './llm-client.js';
import { refreshPrices } from './pricing.js';
import {
  LANGUAGES, DISPLAY_LANGUAGES, LLM_MODELS, LLM_PROVIDERS, TRANSLATE_ENGINES,
  getLanguage, setLanguage, getDisplayLanguage, setDisplayLanguage, getLlmModel, setLlmModel, unavailableLlmModel, usesBedrock,
  getTranslateEngine, setTranslateEngine, isEngineAvailable,
  isLlmModelAvailable, isProviderAvailable, providerModelsFetchedAt,
  languageId,
  THEMES, getTheme, setTheme,
  ARTICLE_RETENTION_CHOICES, getArticleRetentionDays, setArticleRetentionDays,
  RECOMMEND_ARTICLES_CHOICES, getRecommendArticles, setRecommendArticles,
  HOME_DAYS_CHOICES, getHomeDays, setHomeDays, UNCATEGORIZED, getHomeHiddenCategories, setHomeHiddenCategories,
} from './settings.js';
import { t } from './i18n.js';

// Not called unless a Bedrock model is chosen (an install that does not use AWS has no credentials, and every attempt would fail)
export const refreshBedrock = async () => {
  if (process.env.PRICE_LOOKUP === 'off' || !usesBedrock()) return;
  await refreshBedrockModels();
  refreshPrices();
};

const homeCategories = () => {
  const hidden = getHomeHiddenCategories();
  const categories = listCategories();
  if (hidden.includes(UNCATEGORIZED) || db.prepare('SELECT 1 FROM feeds WHERE category_id IS NULL').get()) categories.push({ id: UNCATEGORIZED, name: null });
  return categories.map(({ id, name }) => ({ id, name, shown: !hidden.includes(id) }));
};

const isHomeCategoryList = (ids) =>
  Array.isArray(ids) && ids.every((id) => id === UNCATEGORIZED || (Number.isInteger(id) && db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id)));

const settings = () => ({
  display_language: getDisplayLanguage(),
  display_languages: DISPLAY_LANGUAGES,
  theme: getTheme(),
  themes: THEMES,
  article_retention_days: getArticleRetentionDays(),
  article_retention_choices: ARTICLE_RETENTION_CHOICES,
  home_days: getHomeDays(),
  home_days_choices: HOME_DAYS_CHOICES,
  home_categories: homeCategories(),
  recommend_articles: getRecommendArticles(),
  recommend_articles_choices: RECOMMEND_ARTICLES_CHOICES,
  language: getLanguage(),
  languages: LANGUAGES.map((l) => ({ ...l, name: t(languageId(l.code)) })),
  translate_engine: getTranslateEngine(),
  translate_engines: TRANSLATE_ENGINES.map(({ id, name, keyEnv }) => ({ id, name, available: isEngineAvailable(id), key_env: keyEnv ?? null })),
  llm_model: getLlmModel(),
  llm_model_unavailable: unavailableLlmModel(),
  llm_models: LLM_MODELS.map(({ id, name, provider, vendor, vendorName }) => ({ id, name, provider, vendor, vendor_name: vendorName, available: isLlmModelAvailable(id) })),
  llm_providers: LLM_PROVIDERS.map(({ id, name, keyEnv }) => ({
    id, name, available: isProviderAvailable(id), key_env: keyEnv ?? null, models_fetched_at: providerModelsFetchedAt(id), models_error: providerModelsError(id),
  })),
});

export function installSettingsApi(api) {
  api.get('/settings', (c) => c.json(settings()));

  // Called when the Bedrock provider is picked in the settings, so that its models can be listed before one is chosen
  api.post('/settings/models', async (c) => {
    const { provider } = await c.req.json().catch(() => ({}));
    if (provider !== 'bedrock') throw new HttpError(400, 'Unknown provider');
    if (process.env.PRICE_LOOKUP !== 'off') await refreshBedrockModels();
    return c.json(settings());
  });

  // Even when the connection fails, this returns 200 with ok false in the result
  api.post('/settings/test', async (c) => {
    const { target } = await c.req.json().catch(() => ({}));
    if (target === 'llm') return c.json(await testLlm());
    if (target === 'translate') return c.json(await testTranslate());
    throw new HttpError(400, 'Unknown target');
  });

  api.put('/settings', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const has = (key) => body[key] !== undefined;
    if (!['display_language', 'theme', 'language', 'translate_engine', 'llm_model', 'article_retention_days', 'home_days', 'home_hidden_categories', 'recommend_articles'].some(has)) throw new HttpError(400, t('api.settings.nothing_to_change'));
    // If any value is not selectable, refuse without changing anything
    if (has('language') && !LANGUAGES.some((l) => l.code === body.language)) throw new HttpError(400, t('api.settings.language_invalid'));
    if (has('display_language') && !DISPLAY_LANGUAGES.some((l) => l.code === body.display_language)) {
      throw new HttpError(400, t('api.settings.display_language_invalid'));
    }
    if (has('theme') && !THEMES.includes(body.theme)) throw new HttpError(400, t('api.settings.theme_invalid'));
    if (has('article_retention_days') && !ARTICLE_RETENTION_CHOICES.includes(body.article_retention_days)) throw new HttpError(400, t('api.settings.retention_invalid'));
    if (has('home_days') && !HOME_DAYS_CHOICES.includes(body.home_days)) throw new HttpError(400, t('api.settings.home_days_invalid'));
    if (has('recommend_articles') && !RECOMMEND_ARTICLES_CHOICES.includes(body.recommend_articles)) throw new HttpError(400, t('api.settings.recommend_articles_invalid'));
    if (has('home_hidden_categories') && !isHomeCategoryList(body.home_hidden_categories)) throw new HttpError(400, t('api.settings.home_categories_invalid'));
    if (has('llm_model') && !isLlmModelAvailable(body.llm_model)) throw new HttpError(400, t('api.settings.model_invalid'));
    if (has('translate_engine') && !isEngineAvailable(body.translate_engine, has('llm_model') ? body.llm_model : getLlmModel())) throw new HttpError(400, t('api.settings.engine_invalid'));
    if (has('display_language')) setDisplayLanguage(body.display_language);
    if (has('theme')) setTheme(body.theme);
    if (has('article_retention_days')) setArticleRetentionDays(body.article_retention_days);
    if (has('home_days')) setHomeDays(body.home_days);
    if (has('recommend_articles')) setRecommendArticles(body.recommend_articles);
    if (has('home_hidden_categories')) setHomeHiddenCategories(body.home_hidden_categories);
    if (has('language')) setLanguage(body.language);
    const usedBedrock = usesBedrock();
    if (has('llm_model')) setLlmModel(body.llm_model);
    if (has('translate_engine')) setTranslateEngine(body.translate_engine);
    if (!usedBedrock) await refreshBedrock();
    return c.json(settings());
  });
}

import { stream } from 'hono/streaming';
import { db } from './db.js';
import { HttpError } from './net.js';
import { getArticle, ARTICLE_TILE_COLUMNS } from './api-articles.js';
import { extractFullText } from './fulltext.js';
import { parse } from './parse.js';
import { translateHtml, translateTitle, saveTranslatedBody, failureReason, usageReport as translateUsage } from './translate.js';
import { summarize, SummaryError, usageReport as summaryUsage, MIN_INPUT_CHARS, MAX_INPUT_CHARS } from './summarize.js';
import { askArticle, chatMessages, clearChats, ChatError, MAX_QUESTION_CHARS } from './chat.js';
import { askArticles, askPage, clearAsk, hasArticles, isAnswered } from './ask.js';
import { recommendations, refreshRecommendations, hideFeed, unhideFeed, RecommendError } from './recommend.js';
import { articleRecommendations, refreshArticleRecommendations } from './recommend-articles.js';
import { getLanguage, getLlmModel, getTranslateEngine, languageName, llmProviderName, sameLanguage, savedIn, NONE } from './settings.js';
import { t } from './i18n.js';

const summarizing = new Map();

// The feed content is often only an excerpt, so the LLM is given the full text when it can be fetched
async function textForLlm(article) {
  let fullHtml = article.full_html;
  if (!fullHtml && article.url) {
    try {
      fullHtml = await extractFullText(article.url);
      db.prepare('UPDATE articles SET full_html = ? WHERE id = ?').run(fullHtml, article.id);
    } catch (err) {
      console.error('fulltext for the LLM failed:', err.message);
    }
  }
  return parse('text', [fullHtml || article.content_html, MAX_INPUT_CHARS]);
}

async function summarizeArticle(article, language, model) {
  const text = await textForLlm(article);
  if (text.length < MIN_INPUT_CHARS) throw new HttpError(400, t('summary.too_short'));
  const summary = await summarize({ title: article.title, text, language: languageName(language), model });
  db.prepare('UPDATE articles SET summary = ?, summary_lang = ? WHERE id = ?').run(summary, language, article.id);
}

function llmFailure(err, area, OwnError, text) {
  if (err instanceof HttpError) return err;
  console.error(`${area} failed:`, err.name, err.status ?? '', err.message);
  if (err instanceof OwnError) return new HttpError(502, text.error(err.message));
  // 403 is returned when the instance role lacks permission or the model has not been enabled
  const provider = llmProviderName(err.model ?? getLlmModel());
  if (err.status === 403 && provider === 'Amazon Bedrock') return new HttpError(502, text.denied());
  return new HttpError(502, text.error(err.status ? `${provider} ${err.status}` : err.name));
}

const summaryFailure = (err) =>
  llmFailure(err, 'summarize', SummaryError, { error: (reason) => t('summary.error', { reason }), denied: () => t('summary.bedrock_permission_error') });

const recommendFailure = (err) =>
  llmFailure(err, 'recommend', RecommendError, { error: (reason) => t('recommend.error', { reason }), denied: () => t('recommend.bedrock_permission_error') });

const chatFailure = (err) =>
  llmFailure(err, 'chat', ChatError, { error: (reason) => t('chat.error', { reason }), denied: () => t('chat.bedrock_permission_error') });

const askFailure = (err) =>
  llmFailure(err, 'ask', ChatError, { error: (reason) => t('chat.error', { reason }), denied: () => t('ask.bedrock_permission_error') });

const answering = new Set();
let asking = false;
const MAX_REQUEST_ID_CHARS = 100;
const translating = new Map();

// Even when the excerpt and full-text translations are requested at the same time, the title is translated only once
const translatingTitles = new Map();

function translateArticleTitle(article, meta, language) {
  const saved = db.prepare('SELECT translated_title, source_lang, translation_lang FROM articles WHERE id = ?').get(article.id);
  if (saved?.translated_title && savedIn(saved.translation_lang) === language) return Promise.resolve(saved.source_lang);
  const key = `${article.id}:${language}`;
  if (!translatingTitles.has(key)) {
    const run = async () => {
      const title = await translateTitle(article.title, meta, language);
      db.prepare('UPDATE articles SET translated_title = ?, source_lang = ?, translation_lang = ? WHERE id = ?').run(
        title.text,
        title.source,
        language,
        article.id,
      );
      return title.source;
    };
    translatingTitles.set(key, run().finally(() => translatingTitles.delete(key)));
  }
  return translatingTitles.get(key);
}

async function translateArticle(article, full, language, send) {
  const meta = { source: 'article', label: article.title };
  // Discard any translation left in the previous language (so the title and body do not mix languages)
  if (savedIn(article.translation_lang) !== language) {
    db.prepare(
      'UPDATE articles SET translated_title = NULL, translated_html = NULL, translated_full_html = NULL, translation_lang = ? WHERE id = ?',
    ).run(language, article.id);
  }
  if (!article.translated_title) {
    // Articles already in the translation language do not get their body translated
    if (sameLanguage(await translateArticleTitle(article, meta, language), language)) return;
  }
  send({ title: db.prepare('SELECT translated_title FROM articles WHERE id = ?').get(article.id)?.translated_title });
  const [source, column] = full
    ? [article.full_html, 'translated_full_html']
    : [article.content_html, 'translated_html'];
  if (source && !article[column]) {
    const body = await translateHtml(source, article.url || article.feed_site_url, meta, language, (html) => send({ html }));
    saveTranslatedBody(article.id, full, body, language);
  }
}

// A request that joins a translation in progress first gets what has been translated so far
function startTranslation(article, full, language) {
  const job = { soFar: {}, listeners: new Set() };
  const send = (event) => {
    Object.assign(job.soFar, event);
    for (const listener of job.listeners) listener(event);
  };
  job.finished = translateArticle(article, full, language, send);
  return job;
}

const ndjson = (c, run) => {
  c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
  c.header('X-Accel-Buffering', 'no');
  return stream(c, (out) => run((event) => out.write(`${JSON.stringify(event)}\n`).catch(() => {})));
};

// Read once here: the setting may change before the answer is asked for
async function questionOf(c) {
  const body = await c.req.json().catch(() => ({}));
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  const model = getLlmModel();
  if (model === NONE) throw new HttpError(400, t('chat.no_model'));
  if (!question) throw new HttpError(400, t('chat.no_question'));
  if (question.length > MAX_QUESTION_CHARS) throw new HttpError(400, t('chat.too_long', { n: MAX_QUESTION_CHARS }));
  return { question, model, requestId: typeof body.request_id === 'string' ? body.request_id.slice(0, MAX_REQUEST_ID_CHARS) : null };
}

export function installAiApi(api) {
  api.post('/articles/:id/summarize', async (c) => {
    const article = getArticle(c.req.param('id'));
    if (!article.summary) {
      // Read once here: the full text is fetched before the call, and the setting may change meanwhile
      const model = getLlmModel();
      if (model === NONE) throw new HttpError(400, t('summary.no_model'));
      const language = getLanguage();
      const key = `${article.id}:${language}`;
      if (!summarizing.has(key)) {
        summarizing.set(key, summarizeArticle(article, language, model).finally(() => summarizing.delete(key)));
      }
      try {
        await summarizing.get(key);
      } catch (err) {
        throw summaryFailure(err);
      }
    }
    return c.json({ article: getArticle(article.id) });
  });

  api.get('/articles/:id/chat', (c) => c.json({ messages: chatMessages(getArticle(c.req.param('id')).id) }));

  api.post('/articles/:id/chat', async (c) => {
    const article = getArticle(c.req.param('id'));
    const { question, model } = await questionOf(c);
    if (answering.has(article.id)) throw new HttpError(409, t('chat.busy'));
    answering.add(article.id);
    // The answer is finished and saved even when the browser goes away partway: what was generated is billed either way
    return ndjson(c, async (send) => {
      try {
        const text = await textForLlm(article);
        if (!text) throw new HttpError(400, t('chat.no_text'));
        const messages = await askArticle({ article, text, question, model, onText: (delta) => send({ text: delta }) });
        await send({ messages });
      } catch (err) {
        await send({ error: chatFailure(err).message });
      } finally {
        answering.delete(article.id);
      }
    });
  });

  api.get('/ask', (c) => {
    const request = c.req.query('request');
    return c.json({ ...askPage(Number(c.req.query('before')) || undefined), running: asking, ...(request && { answered: isAnswered(request) }) });
  });

  api.post('/ask', async (c) => {
    const { question, model, requestId } = await questionOf(c);
    if (asking) throw new HttpError(409, t('ask.busy'));
    if (!hasArticles()) throw new HttpError(400, t('ask.no_articles'));
    asking = true;
    // The answer is finished and saved even when the browser goes away partway: what was generated is billed either way
    return ndjson(c, async (send) => {
      try {
        await send(await askArticles({ question, model, requestId, onSources: send, onText: (delta) => send({ text: delta }) }));
      } catch (err) {
        await send({ error: askFailure(err).message });
      } finally {
        asking = false;
      }
    });
  });

  api.delete('/ask', (c) => {
    // An answer saved after this would bring back a conversation without its beginning
    if (asking) throw new HttpError(409, t('ask.busy'));
    return c.json({ deleted: clearAsk() });
  });

  api.post('/articles/:id/translate', async (c) => {
    const article = getArticle(c.req.param('id'));
    const body = await c.req.json().catch(() => ({}));
    const full = body.full === true;
    if (full && !article.full_html) throw new HttpError(400, t('translation.full_text_required'));
    if (article.same_language) return c.json({ article });
    if (getTranslateEngine() === NONE) throw new HttpError(400, t('translation.no_engine'));

    const language = getLanguage();
    const key = `${article.id}:${full}:${language}`;
    if (!translating.has(key)) {
      const job = startTranslation(article, full, language);
      job.finished = job.finished.finally(() => translating.delete(key));
      translating.set(key, job);
    }
    const job = translating.get(key);
    // The translation is finished and saved even when the browser goes away partway: what was sent is billed either way
    return ndjson(c, async (send) => {
      if (Object.keys(job.soFar).length) send(job.soFar);
      job.listeners.add(send);
      try {
        await job.finished;
        await send({ article: getArticle(article.id) });
      } catch (err) {
        console.error('translate failed:', err.engine ?? '', err.name, err.status ?? '', err.message);
        await send({ error: t('translation.error', { reason: failureReason(err) }) });
      } finally {
        job.listeners.delete(send);
      }
    });
  });

  api.get('/home/recommended', (c) => c.json(articleRecommendations(ARTICLE_TILE_COLUMNS)));

  api.post('/home/recommended', async (c) => {
    try {
      await refreshArticleRecommendations();
    } catch (err) {
      throw recommendFailure(err);
    }
    return c.json(articleRecommendations(ARTICLE_TILE_COLUMNS));
  });

  api.get('/translate/usage', (c) => c.json(translateUsage()));

  api.get('/summary/usage', (c) => c.json(summaryUsage()));

  api.get('/recommendations', (c) => c.json(recommendations()));

  api.post('/recommendations', async (c) => {
    try {
      await refreshRecommendations();
    } catch (err) {
      throw recommendFailure(err);
    }
    return c.json(recommendations());
  });

  api.post('/recommendations/hidden', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    hideFeed(body?.url);
    return c.json(recommendations());
  });

  api.delete('/recommendations/hidden', (c) => {
    unhideFeed(c.req.query('url') ?? '');
    return c.json(recommendations());
  });

  api.delete('/cache/translations', (c) => {
    const { changes } = db.prepare(`
      UPDATE articles
      SET translated_title = NULL, translated_html = NULL, translated_full_html = NULL, source_lang = NULL, translation_lang = NULL
      WHERE translated_title IS NOT NULL OR translated_html IS NOT NULL OR translated_full_html IS NOT NULL
    `).run();
    return c.json({ deleted: Number(changes) });
  });

  api.delete('/cache/summaries', (c) => {
    const { changes } = db.prepare('UPDATE articles SET summary = NULL, summary_lang = NULL WHERE summary IS NOT NULL').run();
    return c.json({ deleted: Number(changes) });
  });

  api.delete('/cache/chats', (c) => c.json({ deleted: clearChats() }));
}

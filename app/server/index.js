import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { HttpError } from './net.js';
import { refreshAll, isRefreshing } from './feeds.js';
import { getDisplayLanguage, getTheme } from './settings.js';
import { t } from './i18n.js';
import { PRICE_REFRESH_MS } from './pricing.js';
import { refreshAnthropicModels, refreshOpenAiModels } from './llm-client.js';
import { installAuth } from './auth.js';
import { installFeedApi, REFRESH_INTERVAL_MS } from './api-feeds.js';
import { installArticleApi } from './api-articles.js';
import { installAiApi } from './api-ai.js';
import { installSettingsApi, refreshBedrock } from './api-settings.js';
import { runCleanup, CLEANUP_INTERVAL_MS } from './cleanup.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const CLEANUP_FIRST_DELAY_MS = 60 * 1000;
const HSTS_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

const app = new Hono();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: t('api.server_error') }, 500);
});

app.use('*', async (c, next) => {
  await next();
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; img-src * data:; media-src *; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  );
  c.header('Referrer-Policy', 'no-referrer');
  // Files under /assets/ have a content hash in their names, so they can be cached for a long time
  // A redirect to the login page or the app's HTML can also be the answer there, and must not be kept
  const isAsset = c.req.path.startsWith('/assets/') && c.res.ok && !c.res.headers.get('content-type')?.startsWith('text/html');
  if (isAsset) c.header('Cache-Control', 'public, max-age=31536000, immutable');
  // Not even no-cache: the browser could show what was on the screen again after logout
  else c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Robots-Tag', 'noindex');
  c.header('Strict-Transport-Security', `max-age=${HSTS_MAX_AGE_SECONDS}`);
});

app.use(
  '*',
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: t('api.payload_too_large') }, 413),
  }),
);

// The login check runs before the API and before serving the app
installAuth(app);

const api = new Hono();
installFeedApi(api);
installArticleApi(api);
installAiApi(api);
installSettingsApi(api);
api.all('*', () => {
  throw new HttpError(404, 'Not found');
});

app.route('/api', api);

// Insert <html lang> and data-theme here (so another language or color scheme does not flash before the settings are fetched from the API)
const page = async (c) =>
  c.html((await readFile('./dist/index.html', 'utf8')).replace('<html lang="en">', `<html lang="${getDisplayLanguage()}" data-theme="${getTheme()}">`));

// Handle this first so that index.html is not returned as is as a static file
app.get('/', page);
app.get('/index.html', page);
app.use('*', serveStatic({ root: './dist' }));
app.get('*', page);

const port = Number(process.env.PORT) || 3000;
serve({ fetch: app.fetch, port }, () => console.log(`Naname Reader listening on :${port}`));

setTimeout(refreshAll, 5000);
setTimeout(runCleanup, CLEANUP_FIRST_DELAY_MS);
setInterval(runCleanup, CLEANUP_INTERVAL_MS);

refreshBedrock();
setInterval(refreshBedrock, PRICE_REFRESH_MS);
refreshAnthropicModels();
setInterval(refreshAnthropicModels, PRICE_REFRESH_MS);
refreshOpenAiModels();
setInterval(refreshOpenAiModels, PRICE_REFRESH_MS);
setInterval(() => isRefreshing() || refreshAll(), REFRESH_INTERVAL_MS);


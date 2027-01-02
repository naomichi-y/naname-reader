import { t } from './i18n.js';

async function checked(res) {
  if (res.status === 401) {
    window.location.href = `/auth/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    return new Promise(() => {});
  }
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  throw Object.assign(new Error(data.error || t('common.error', { status: res.status })), { status: res.status });
}

// An error that is shown until it is closed is taken away when the same request succeeds later: each failure carries the name of its request, and each success is announced
const successListeners = new Set();
export const onRequestSuccess = (listener) => {
  successListeners.add(listener);
  return () => successListeners.delete(listener);
};

async function request(path, { method = 'GET', json, body, headers } = {}) {
  const name = `${method} ${path}`;
  try {
    const res = await checked(
      await fetch(`/api${path}`, {
        method,
        headers: json ? { 'content-type': 'application/json', ...headers } : headers,
        body: json ? JSON.stringify(json) : body,
      }),
    );
    const data = await res.json().catch(() => ({}));
    for (const listener of successListeners) listener(name);
    return data;
  } catch (err) {
    err.request = name;
    throw err;
  }
}

// The response arrives as one JSON object per line: what has been made so far, then the saved result or an error
async function readEvents(path, json, interrupted, onEvent) {
  const res = await checked(await fetch(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }));
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read().catch(() => {
      throw new Error(interrupted);
    });
    buffer += value ?? '';
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        throw new Error(interrupted);
      }
      if (event.error) throw new Error(event.error);
      onEvent(event);
    }
    if (done) break;
  }
}

async function askChat(id, question, onText) {
  const interrupted = t('chat.interrupted');
  let messages = null;
  await readEvents(`/articles/${id}/chat`, { question }, interrupted, (event) => {
    if (event.text) onText(event.text);
    if (event.messages) messages = event.messages;
  });
  if (!messages) throw new Error(interrupted);
  return messages;
}

async function ask(question, requestId, { onSources, onText }) {
  const interrupted = t('ask.interrupted');
  let saved = null;
  await readEvents('/ask', { question, request_id: requestId }, interrupted, (event) => {
    if (event.sources) onSources(event);
    if (event.text) onText(event.text);
    if (event.messages) saved = event;
  });
  if (!saved) throw new Error(interrupted);
  return saved;
}

// onPartial gets the title and the beginning of the body (each time the whole of it so far) until the saved article arrives
async function translate(id, full, onPartial) {
  const interrupted = t('translation.interrupted');
  const partial = {};
  let article = null;
  await readEvents(`/articles/${id}/translate`, { full }, interrupted, (event) => {
    if (event.article) article = event.article;
    else onPartial({ ...Object.assign(partial, event) });
  });
  if (!article) throw new Error(interrupted);
  return { article };
}

const query = (params) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return entries.length ? `?${new URLSearchParams(entries)}` : '';
};

const scopeParams = (scope) =>
  scope.type === 'feed' ? { feed_id: scope.id } : scope.type === 'category' ? { category_id: scope.id ?? 'none' } : {};

export const api = {
  me: () => fetch('/api/me').then((res) => (res.ok ? res.json() : { login: null })),
  logout: () => fetch('/auth/logout', { method: 'POST' }),
  feeds: () => request('/feeds'),
  addFeed: (url, categoryId) => request('/feeds', { method: 'POST', json: { url, category_id: categoryId } }),
  updateFeed: (id, fields) => request(`/feeds/${id}`, { method: 'PATCH', json: fields }),
  addCategory: (name) => request('/categories', { method: 'POST', json: { name } }),
  renameCategory: (id, name) => request(`/categories/${id}`, { method: 'PATCH', json: { name } }),
  removeCategory: (id) => request(`/categories/${id}`, { method: 'DELETE' }),
  removeFeed: (id) => request(`/feeds/${id}`, { method: 'DELETE' }),
  importOpml: (xml) => request('/opml', { method: 'POST', body: xml, headers: { 'content-type': 'text/xml' } }),
  refreshAll: () => request('/refresh', { method: 'POST' }),
  articles: (scope, { unread, before }) =>
    request(
      `/articles${query({
        ...scopeParams(scope),
        ...(scope.type === 'bookmarks' ? { bookmarked: 1 } : scope.type === 'history' ? { history: 1 } : { unread: unread ? 1 : undefined }),
        before,
      })}`,
    ),
  article: (id) => request(`/articles/${id}`),
  setRead: (id, read) => request(`/articles/${id}/read`, { method: 'POST', json: { read } }),
  recordOpening: (id) => request(`/articles/${id}/read`, { method: 'POST', json: { read: true, reopened: true } }),
  setBookmark: (id, bookmarked) => request(`/articles/${id}/bookmark`, { method: 'POST', json: { bookmarked } }),
  fullText: (id) => request(`/articles/${id}/fulltext`, { method: 'POST' }),
  translate,
  reorder: (fields) => request('/order', { method: 'PUT', json: fields }),
  home: () => request('/home'),
  recommendedArticles: () => request('/home/recommended'),
  findRecommendedArticles: () => request('/home/recommended', { method: 'POST' }),
  search: (q) => request(`/search${query({ q })}`),
  feedStatus: () => request('/feeds/status'),
  translateUsage: () => request('/translate/usage'),
  summarize: (id) => request(`/articles/${id}/summarize`, { method: 'POST' }),
  chat: (id) => request(`/articles/${id}/chat`),
  askChat,
  askMessages: ({ before, requestId } = {}) => request(before ? `/ask?before=${before}` : requestId ? `/ask?request=${encodeURIComponent(requestId)}` : '/ask'),
  ask,
  clearAsk: () => request('/ask', { method: 'DELETE' }),
  summaryUsage: () => request('/summary/usage'),
  recommendations: () => request('/recommendations'),
  findRecommendations: () => request('/recommendations', { method: 'POST' }),
  hideRecommendation: (url) => request('/recommendations/hidden', { method: 'POST', json: { url } }),
  unhideRecommendation: (url) => request(`/recommendations/hidden${query({ url })}`, { method: 'DELETE' }),
  settings: () => request('/settings'),
  clearSaved: (kind) => request(`/cache/${kind}`, { method: 'DELETE' }),
  saveSettings: (settings) => request('/settings', { method: 'PUT', json: settings }),
  uploadIcon: (blob) => request('/account/icon', { method: 'PUT', body: blob, headers: { 'content-type': blob.type } }),
  removeIcon: () => request('/account/icon', { method: 'DELETE' }),
  changeLogin: (current, login) => request('/account/login', { method: 'POST', json: { current, login } }),
  changePassword: (current, next) => request('/account/password', { method: 'POST', json: { current, next } }),
  passkeys: () => request('/account/passkeys'),
  passkeyOptions: (current) => request('/account/passkeys/options', { method: 'POST', json: { current } }),
  addPasskey: (name, response) => request('/account/passkeys', { method: 'POST', json: { name, response } }),
  renamePasskey: (id, name) => request(`/account/passkeys/${id}`, { method: 'PATCH', json: { name } }),
  deletePasskey: (id, current) => request(`/account/passkeys/${id}`, { method: 'DELETE', json: { current } }),
  listModels: (provider) => request('/settings/models', { method: 'POST', json: { provider } }),
  testSetting: (target) => request('/settings/test', { method: 'POST', json: { target } }),
  clearBookmarks: () => request('/bookmarks/clear', { method: 'POST' }),
  markAllRead: (scope) => request('/mark-read', { method: 'POST', json: scopeParams(scope) }),
};

// The server passes the display language in <html lang>. When it changes, the page is reloaded
import en from './locales/en.js';
import ja from './locales/ja.js';

const CATALOGS = { en, ja };
const LOCALES = { ja: 'ja-JP', en: 'en-US' };

export const displayLanguage = document.documentElement.lang in CATALOGS ? document.documentElement.lang : 'en';

export const locale = LOCALES[displayLanguage];

const catalog = CATALOGS[displayLanguage];

/** The key is a message ID. A message missing from the display language falls back to English. */
export function t(id, params) {
  const text = catalog[id] ?? en[id] ?? id;
  return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? params[name] : match)) : text;
}

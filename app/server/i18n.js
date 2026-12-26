import { getDisplayLanguage } from './settings.js';
import en from './locales/en.js';
import ja from './locales/ja.js';

const CATALOGS = { en, ja };

export function t(id, params) {
  const text = CATALOGS[getDisplayLanguage()]?.[id] ?? en[id] ?? id;
  return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? params[name] : match)) : text;
}

import { useSyncExternalStore } from 'react';
import { t } from './i18n.js';

const languageListeners = new Set();
export const NONE = 'none';
// canTranslate and canSummarize stay false until the settings arrive, so the icons do not flash when nothing is chosen
let languageSetting = { code: 'ja', name: t('language.ja'), canTranslate: false, canSummarize: false };
export const applySettings = (s) =>
  languageStore.set({
    code: s.language,
    name: s.languages.find((l) => l.code === s.language)?.name ?? s.language,
    canTranslate: s.translate_engine !== NONE,
    canSummarize: s.llm_model !== NONE,
  });
const languageStore = {
  subscribe: (listener) => {
    languageListeners.add(listener);
    return () => languageListeners.delete(listener);
  },
  get: () => languageSetting,
  set: (value) => {
    languageSetting = value;
    languageListeners.forEach((listener) => listener());
  },
};
export const useLanguage = () => useSyncExternalStore(languageStore.subscribe, languageStore.get);

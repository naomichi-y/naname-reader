import { t } from './i18n.js';
import { createStore, useStore } from './store.js';

export const NONE = 'none';
// canTranslate and canSummarize stay false until the settings arrive, so the icons do not flash when nothing is chosen.
// loaded tells "not known yet" from "nothing is chosen", for the tabs of Home, which keep their height until it is known
const languageStore = createStore({ code: 'ja', name: t('language.ja'), canTranslate: false, canSummarize: false, loaded: false });
export const applySettings = (s) =>
  languageStore.set({
    code: s.language,
    name: s.languages.find((l) => l.code === s.language)?.name ?? s.language,
    canTranslate: s.translate_engine !== NONE,
    canSummarize: s.llm_model !== NONE,
    loaded: true,
  });
export const useLanguage = () => useStore(languageStore);

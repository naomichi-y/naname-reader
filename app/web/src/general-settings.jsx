import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { locale, t } from './i18n.js';
import { applySettings, NONE } from './language.js';
import { byName } from './format.js';
import { MoreMenu, useAccountForm } from './ui.jsx';

export function GeneralSettings({ onError }) {
  const [data, setData] = useState(null);
  const [saving, setSaving] = useState(false);
  const [provider, setProvider] = useState(null);
  const [tests, setTests] = useState({});
  const homeCategorySeq = useRef(0);
  const savedSummaries = useClearSaved('summaries', {
    confirm: t('settings.saved.summaries.confirm'),
    delete: t('settings.saved.summaries.delete'),
    deleted: (n) => t('settings.saved.summaries.deleted', { n }),
  });
  const savedChats = useClearSaved('chats', {
    confirm: t('settings.saved.chats.confirm'),
    delete: t('settings.saved.chats.delete'),
    deleted: (n) => t('settings.saved.chats.deleted', { n }),
  });
  const savedTranslations = useClearSaved('translations', {
    confirm: t('settings.saved.translations.confirm'),
    delete: t('settings.saved.translations.delete'),
    deleted: (n) => t('settings.saved.translations.deleted', { n }),
  });

  useEffect(() => {
    api.settings().then(setData).catch(onError);
  }, [onError]);

  if (!data) return <p className="empty">{t('common.loading')}</p>;

  const change = async (settings) => {
    setSaving(true);
    try {
      await api.saveSettings(settings);
      // For the translation language and display language, translations and text in the previous language remain unless the page is reloaded
      window.location.reload();
    } catch (err) {
      setSaving(false);
      onError(err);
    }
  };

  const changeTheme = async (theme) => {
    setSaving(true);
    try {
      setData(await api.saveSettings({ theme }));
      document.documentElement.dataset.theme = theme;
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };
  const themeNames = {
    system: t('settings.theme.system'),
    light: t('settings.theme.light'),
    dark: t('settings.theme.dark'),
    sky: t('settings.theme.sky'),
    violet: t('settings.theme.violet'),
    midnight: t('settings.theme.midnight'),
  };

  const changeHomeDays = async (days) => {
    setSaving(true);
    try {
      setData(await api.saveSettings({ home_days: days }));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const changeHomeCategory = async (id, shown) => {
    const seq = ++homeCategorySeq.current;
    const previous = data.home_categories;
    const next = previous.map((c) => (c.id === id ? { ...c, shown } : c));
    setData((current) => ({ ...current, home_categories: next }));
    try {
      const saved = await api.saveSettings({ home_hidden_categories: next.filter((c) => !c.shown).map((c) => c.id) });
      if (seq === homeCategorySeq.current) setData(saved);
    } catch (err) {
      if (seq === homeCategorySeq.current) setData((current) => ({ ...current, home_categories: previous }));
      onError(err);
    }
  };

  const changeRetention = async (days) => {
    setSaving(true);
    try {
      setData(await api.saveSettings({ article_retention_days: days }));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const current = data.llm_models.find((m) => m.id === data.llm_model);
  const shownProvider = provider ?? current?.provider ?? NONE;
  const providerModels = byName(data.llm_models.filter((m) => m.provider === shownProvider));
  const inProvider = providerModels.some((m) => m.id === data.llm_model);
  const vendors = [...new Map(providerModels.map((m) => [m.vendor, m.vendor_name])).entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  const modelOption = (m) => (
    <option key={m.id} value={m.id} disabled={!m.available}>
      {m.name}
    </option>
  );

  const runTest = async (target) => {
    setTests((all) => ({ ...all, [target]: { running: true } }));
    try {
      const result = await api.testSetting(target);
      setTests((all) => ({ ...all, [target]: { result } }));
    } catch (err) {
      setTests((all) => ({ ...all, [target]: { result: { ok: false, message: err.message } } }));
    }
  };
  const testButton = (target) => (
    <button className="button" disabled={saving || tests[target]?.running} title={t('settings.test.hint')} onClick={() => runTest(target)}>
      {tests[target]?.running ? t('settings.test.running') : t('settings.test.run')}
    </button>
  );
  const testResult = (target) => {
    const result = tests[target]?.result;
    if (!result) return null;
    const seconds = (result.ms / 1000).toFixed(1);
    return result.ok ? (
      <p className="hint settings-note test-ok">{t('settings.test.ok', { name: result.name, seconds, sample: result.sample })}</p>
    ) : (
      <p className="dialog-error settings-note">{t('settings.test.failed', { message: result.message })}</p>
    );
  };

  const listModels = async (id) => {
    setSaving(true);
    try {
      setData(await api.listModels(id));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  // Saved translations and summaries are not made again, so no reload is needed
  const changeQuietly = async (settings) => {
    setSaving(true);
    setTests({});
    try {
      const saved = await api.saveSettings(settings);
      setData(saved);
      applySettings(saved);
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h2 className="settings-section">{t('settings.group.display')}</h2>
      <div className="settings-head">
        <h3>{t('settings.theme.title')}</h3>
      </div>
      <div className="theme-options" role="radiogroup" aria-label={t('settings.theme.title')}>
        {data.themes.map((id) => (
          <label key={id} className="theme-option">
            <input type="radio" name="theme" value={id} checked={data.theme === id} disabled={saving} onChange={() => changeTheme(id)} />
            <span className="theme-preview" aria-hidden="true">
              {(id === 'system' ? ['light', 'dark'] : [id]).map((colors) => (
                <span key={colors} className="theme-chip" data-theme={colors}>
                  <span className="theme-chip-side" />
                  <span className="theme-chip-main">
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
              ))}
            </span>
            <span className="theme-name">{themeNames[id]}</span>
          </label>
        ))}
      </div>
      <p className="hint settings-note">
        {t('settings.theme.hint')}
      </p>

      <div className="settings-head">
        <h3>{t('settings.display_language.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.display_language.title')}
          value={data.display_language}
          disabled={saving}
          onChange={(e) => change({ display_language: e.target.value })}
        >
          {/* Show each language name as the language calls itself (so users can find their own language even after switching to one they cannot read) */}
          {byName(data.display_languages).map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">{t('settings.display_language.hint')}</p>

      <h2 className="settings-section">{t('settings.group.translation')}</h2>
      <div className="settings-head">
        <h3>{t('settings.language.title')}</h3>
      </div>
      <div className="settings-filter">
        <select aria-label={t('settings.language.title')} value={data.language} disabled={saving} onChange={(e) => change({ language: e.target.value })}>
          {byName(data.languages).map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">
        {t('settings.language.hint')}
      </p>

      <div className="settings-head">
        <h3>{t('settings.llm.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.llm.provider')}
          value={shownProvider}
          disabled={saving}
          onChange={(e) => {
            setProvider(e.target.value);
            if (e.target.value === NONE && data.llm_model !== NONE) changeQuietly({ llm_model: NONE });
            if (e.target.value === 'bedrock') listModels('bedrock');
          }}
        >
          <option value={NONE}>{t('settings.llm.none')}</option>
          {byName(data.llm_providers).map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {p.available ? p.name : t('settings.llm.api_key_required', { name: p.name })}
            </option>
          ))}
        </select>
        {shownProvider !== NONE && (
        <select aria-label={t('settings.llm.title')} value={inProvider ? data.llm_model : ''} disabled={saving} onChange={(e) => changeQuietly({ llm_model: e.target.value })}>
          {!inProvider && (
            <option value="" disabled>
              {t('settings.llm.choose_model')}
            </option>
          )}
          {vendors.length > 1
            ? vendors.map(([id, name]) => (
                <optgroup key={id} label={name}>
                  {providerModels.filter((m) => m.vendor === id).map(modelOption)}
                </optgroup>
              ))
            : providerModels.map(modelOption)}
        </select>
        )}
        {data.llm_model !== NONE && testButton('llm')}
        <MoreMenu label={t('settings.saved.menu_llm')}>
          {savedSummaries.item}
          {savedChats.item}
        </MoreMenu>
      </div>
      {testResult('llm')}
      {savedSummaries.result}
      {savedChats.result}
      {data.llm_model_unavailable && <p className="dialog-error settings-note">{t('settings.llm.unavailable', { model: data.llm_model_unavailable })}</p>}
      {data.llm_providers
        .filter((p) => p.id === shownProvider && p.available && p.models_error)
        .map((p) => (
          <p key={p.id} className="dialog-error settings-note">
            {p.models_error !== 'denied'
              ? t('settings.llm.list_error', { name: p.name })
              : p.id === 'bedrock'
                ? t('settings.llm.bedrock_permission_error')
                : t('settings.llm.permission_error', { name: p.name })}
          </p>
        ))}
      <p className="hint settings-note">
        {t('settings.llm.hint', {
          anthropic: data.llm_providers.find((p) => p.id === 'anthropic')?.key_env,
          openai: data.llm_providers.find((p) => p.id === 'openai')?.key_env,
        })}
      </p>

      <div className="settings-head">
        <h3>{t('settings.engine.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.engine.title')}
          value={data.translate_engine}
          disabled={saving}
          onChange={(e) => changeQuietly({ translate_engine: e.target.value })}
        >
          <option value={NONE}>{t('settings.engine.none')}</option>
          {byName(data.translate_engines).map((e) => (
            <option key={e.id} value={e.id} disabled={!e.available}>
              {e.available ? e.name : e.key_env ? t('settings.engine.no_api_key', { name: e.name }) : t('settings.engine.no_model', { name: e.name })}
            </option>
          ))}
        </select>
        {data.translate_engine !== NONE && testButton('translate')}
        <MoreMenu label={t('settings.saved.menu_translate')}>{savedTranslations.item}</MoreMenu>
      </div>
      {testResult('translate')}
      {savedTranslations.result}
      <p className="hint settings-note">
        {t('settings.engine.hint', {
          google: data.translate_engines.find((e) => e.id === 'google')?.key_env,
          deepl: data.translate_engines.find((e) => e.id === 'deepl')?.key_env,
        })}
      </p>

      <h2 className="settings-section">{t('settings.group.recommendations')}</h2>
      <div className="settings-head">
        <h3>{t('settings.recommend.articles_heading')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.recommend.articles_title')}
          value={data.recommend_articles}
          disabled={saving}
          onChange={(e) => change({ recommend_articles: Number(e.target.value) })}
        >
          {data.recommend_articles_choices.map((n) => (
            <option key={n} value={n}>
              {t('settings.recommend.articles', { n })}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">{t('settings.recommend.hint')}</p>

      <h2 className="settings-section">{t('settings.group.home')}</h2>
      <div className="settings-head">
        <h3>{t('settings.home.days_heading')}</h3>
      </div>
      <div className="settings-filter">
        <select aria-label={t('settings.home.title')} value={data.home_days} disabled={saving} onChange={(e) => changeHomeDays(Number(e.target.value))}>
          {data.home_days_choices.map((days) => (
            <option key={days} value={days}>
              {days === 1 ? t('settings.home.one_day') : t('settings.home.days', { n: days })}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">{t('settings.home.hint')}</p>

      {data.home_categories.length > 0 && (
        <>
          <div className="settings-head">
            <h3>{t('settings.home.categories_heading')}</h3>
          </div>
          <div className="settings-filter" role="group" aria-label={t('settings.home.categories_title')}>
            {data.home_categories.map((category) => (
              <label key={category.id} className="toggle settings-check">
                <input type="checkbox" checked={category.shown} onChange={(e) => changeHomeCategory(category.id, e.target.checked)} />
                <span>{category.name ?? t('feeds.uncategorized')}</span>
              </label>
            ))}
          </div>
          <p className="hint settings-note">{t('settings.home.categories_hint')}</p>
        </>
      )}

      <h2 className="settings-section">{t('settings.group.articles')}</h2>
      <div className="settings-head">
        <h3>{t('settings.retention.title')}</h3>
      </div>
      <div className="settings-filter">
        <select
          aria-label={t('settings.retention.title')}
          value={data.article_retention_days}
          disabled={saving}
          onChange={(e) => changeRetention(Number(e.target.value))}
        >
          {data.article_retention_choices.map((days) => (
            <option key={days} value={days}>
              {days ? t('settings.retention.days', { n: days }) : t('settings.retention.never')}
            </option>
          ))}
        </select>
      </div>
      <p className="hint settings-note">
        {t('settings.retention.hint')}
      </p>
    </>
  );
}

// kind is 'translations', 'summaries' or 'chats'
function useClearSaved(kind, text) {
  const { busy, run, result } = useAccountForm();
  const [deleted, setDeleted] = useState(null);

  const clear = () => {
    if (busy || !window.confirm(text.confirm)) return;
    setDeleted(null);
    run(async () => setDeleted((await api.clearSaved(kind)).deleted));
  };

  return {
    item: (
      <button type="button" role="menuitem" className="danger" disabled={busy} onClick={clear}>
        {text.delete}
      </button>
    ),
    result: deleted === null ? result : <p className="hint settings-note test-ok">{text.deleted(deleted)}</p>,
  };
}

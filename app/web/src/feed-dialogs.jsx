import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { UNCATEGORIZED } from './format.js';
import { useBackdropClose } from './ui.jsx';

function CategorySelect({ categories, value, onChange }) {
  return (
    <select
      aria-label={t('feeds.category.title')}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
    >
      <option value="">{UNCATEGORIZED}</option>
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function EditDialog({ target, categories, onClose, onSaved }) {
  const isFeed = target.type === 'feed';
  const ref = useRef(null);
  const [title, setTitle] = useState(isFeed ? target.feed.title : '');
  const [categoryId, setCategoryId] = useState(isFeed ? target.feed.category_id : null);
  const [name, setName] = useState(target.category?.name || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    ref.current.showModal();
  }, []);
  const backdropClose = useBackdropClose(ref);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isFeed) await api.updateFeed(target.feed.id, { title, category_id: categoryId });
      else if (target.type === 'new-category') await api.addCategory(name);
      else if (name.trim() !== target.category.name) await api.renameCategory(target.category.id, name);
      await onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const heading = isFeed ? t('feeds.edit.title') : target.type === 'new-category' ? t('feeds.category.add') : t('feeds.category.rename_title');

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} {...backdropClose}>
      <form onSubmit={submit}>
        <h2>{heading}</h2>
        {isFeed ? (
          <>
            <label>
              {t('feeds.edit.feed_title')}
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </label>
            <label>
              {t('feeds.category.title')}
              <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
            </label>
          </>
        ) : (
          <label>
            {t('feeds.category.name')}
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
          </label>
        )}
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="link" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function AddFeedDialog({ categories, defaultCategoryId, defaultUrl, onClose, onAdded, onImported }) {
  const ref = useRef(null);
  const fileRef = useRef(null);
  const [url, setUrl] = useState(defaultUrl);
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    ref.current.showModal();
  }, []);
  const backdropClose = useBackdropClose(ref);

  const run = async (task) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    if (!url.trim() || busy) return;
    run(async () => {
      const { feed, added } = await api.addFeed(url.trim(), categoryId);
      await onAdded(feed, added);
    });
  };

  const importFile = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) run(async () => onImported(await api.importOpml(await file.text())));
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} {...backdropClose}>
      <form onSubmit={submit}>
        <h2>{t('feeds.add.title')}</h2>
        <label>
          {t('feeds.add.url')}
          <input
            type="text"
            inputMode="url"
            placeholder="https://example.com/"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoFocus
          />
        </label>
        <label>
          {t('feeds.category.title')}
          <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
        </label>
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="link import" disabled={busy} onClick={() => fileRef.current.click()}>
            {t('feeds.add.import_opml')}
          </button>
          <input ref={fileRef} type="file" accept=".opml,.xml,text/xml" hidden onChange={importFile} />
          <button type="button" className="link" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !url.trim()}>
            {busy ? t('feeds.add.submitting') : t('feeds.add.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { BookmarkIcon, ExternalIcon, Spinner } from './icons.jsx';
import { useBackdropClose } from './ui.jsx';
import { CutNotice, OriginalOnlyToggle, PaneDivider, splitStyles, TranslationPaneClose, useOriginalOnly, useSplitRatio, useSyncedScroll } from './panes.jsx';
import { CopyUrlButton, SummaryButton, SummarySection, useSummary } from './article-actions.jsx';
import { ChatButton, ChatPanel } from './chat.jsx';

export function ReaderDialog({ article, me, onClose, onLoaded, onBookmark }) {
  const ref = useRef(null);
  const [doc, setDoc] = useState(article);
  const [error, setError] = useState(null);
  const [translateError, setTranslateError] = useState(null);
  const originalPane = useRef(null);
  const translationPane = useRef(null);
  // The state is shared with the preview (the preview side also reverts it)
  const shownTarget = `article-${article.id}`;
  const originalOnly = useOriginalOnly(shownTarget);
  const [originalSize, translationSize] = splitStyles(useSplitRatio());
  useSyncedScroll(originalPane, translationPane, `${doc.same_language}-${Boolean(error)}-${originalOnly}`);
  const [summary, toggleSummary] = useSummary(article.summary, async () => {
    const data = await api.summarize(article.id);
    onLoaded({ id: article.id, summary: data.article.summary });
    return data.article.summary;
  });

  useEffect(() => {
    ref.current.showModal();
  }, []);
  const backdropClose = useBackdropClose(ref);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let current = article;
      try {
        if (!current.full_html) current = (await api.fullText(article.id)).article;
        if (cancelled) return;
        setDoc(current);
        onLoaded(current);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id]);

  const language = useLanguage();
  const needsTranslation = Boolean(doc.full_html && !doc.same_language && !doc.translated_full_html && !originalOnly);
  useEffect(() => {
    if (!needsTranslation) return;
    let cancelled = false;
    setTranslateError(null);
    api
      .translate(article.id, true)
      .then((data) => {
        if (cancelled) return;
        setDoc(data.article);
        onLoaded(data.article);
      })
      .catch((err) => {
        if (!cancelled) setTranslateError(err.message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article.id, needsTranslation]);

  return (
    <dialog ref={ref} className="reader" onClose={onClose} {...backdropClose}>
      <header className="reader-head">
        <span className="reader-actions">
          {article.url && (
            <a className="open-reader" href={article.url} target="_blank" rel="noopener noreferrer" title={t('articles.open_original')} aria-label={t('articles.open_original')}>
              <ExternalIcon />
            </a>
          )}
          {article.url && <CopyUrlButton url={article.url} />}
          <SummaryButton open={summary.open} onClick={toggleSummary} />
          <ChatButton />
          {!error && <OriginalOnlyToggle value={originalOnly} target={shownTarget} />}
          <button
            className={`open-reader ${article.bookmarked_at ? 'bookmarked' : ''}`}
            title={article.bookmarked_at ? t('bookmarks.remove') : t('bookmarks.add')}
            aria-label={article.bookmarked_at ? t('bookmarks.remove') : t('bookmarks.add')}
            aria-pressed={Boolean(article.bookmarked_at)}
            onClick={() => onBookmark(article, !article.bookmarked_at)}
          >
            <BookmarkIcon />
          </button>
          <button className="reader-close" aria-label={t('common.close')} onClick={onClose}>
            ×
          </button>
        </span>
      </header>

      <div className="pane" ref={originalPane} style={originalSize}>
        <article>
          <h1>{doc.title}</h1>
          <p className="article-meta">{doc.feed_title}</p>
          <SummarySection state={summary} />
          {doc.full_html && <div className="content" dangerouslySetInnerHTML={{ __html: doc.full_html }} />}
          {!doc.full_html && !error && <p className="hint">{t('reader.fetching')}</p>}
          {error && doc.content_html && <p className="hint">{t('reader.fallback_notice', { reason: error })}</p>}
          {error && doc.content_html && <div className="content" dangerouslySetInnerHTML={{ __html: doc.content_html }} />}
          {error && !doc.content_html && (
            <p className="dialog-error">
              {error} {article.url && t('reader.open_original_hint')}
            </p>
          )}
        </article>
      </div>

      {!doc.same_language && !error && !originalOnly && <PaneDivider />}
      {!doc.same_language && !error && !originalOnly && (
        <div className="pane translation" lang={language.code} ref={translationPane} style={translationSize}>
          <TranslationPaneClose />
          <article>
            <p className="pane-label">{t('translation.pane_label', { language: language.name })}</p>
            {doc.translated_title && <h1>{doc.translated_title}</h1>}
            {doc.translated_full_html && (
              <CutNotice show={Boolean(doc.translated_full_cut)}>
                <div className="content" dangerouslySetInnerHTML={{ __html: doc.translated_full_html }} />
              </CutNotice>
            )}
            {translateError && <p className="dialog-error">{translateError}</p>}
            {!doc.translated_full_html && !translateError && <p className="hint"><Spinner />{t('translation.loading')}</p>}
          </article>
        </div>
      )}
      <ChatPanel article={article} me={me} />
    </dialog>
  );
}

import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { useModal } from './ui.jsx';
import { OriginalOnlyToggle, splitStyles, TranslationPane, useOriginalOnly, useSplitRatio, useSyncedScroll, useTranslationOnly } from './panes.jsx';
import { ArticleMeta, BookmarkButton, CopyUrlButton, OpenOriginalLink, SummaryButton, SummarySection, useSummary } from './article-actions.jsx';
import { ChatButton, ChatPanel } from './chat.jsx';

export function ReaderDialog({ article, me, onClose, onLoaded, onBookmark }) {
  const modal = useModal();
  const [doc, setDoc] = useState(article);
  const [error, setError] = useState(null);
  const [translateError, setTranslateError] = useState(null);
  const [partial, setPartial] = useState(null);
  const originalPane = useRef(null);
  const translationPane = useRef(null);
  // The state is shared with the preview (the preview side also reverts it)
  const shownTarget = `article-${article.id}`;
  const originalOnly = useOriginalOnly(shownTarget);
  const [originalSize, translationSize] = splitStyles(useSplitRatio());
  const translationShown = !doc.same_language && !error && !originalOnly;
  const translationOnly = useTranslationOnly() && translationShown;
  useSyncedScroll(originalPane, translationPane, `${doc.same_language}-${Boolean(error)}-${originalOnly}-${translationOnly}-${Boolean(doc.translated_full_html)}-${Boolean(doc.full_html)}-${translationOnly && partial?.html?.length}`, article.id);
  const [summary, toggleSummary] = useSummary(article.summary, async () => {
    const data = await api.summarize(article.id);
    onLoaded({ id: article.id, summary: data.article.summary });
    return data.article.summary;
  });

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

  const needsTranslation = Boolean(doc.full_html && !doc.same_language && !doc.translated_full_html && !originalOnly);
  useEffect(() => {
    setPartial(null);
    if (!needsTranslation) return;
    let cancelled = false;
    setTranslateError(null);
    api
      .translate(article.id, true, (soFar) => !cancelled && setPartial(soFar))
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

  const head = (
    <>
      <ArticleMeta article={doc} />
      <SummarySection state={summary} />
    </>
  );

  return (
    <dialog className="reader" onClose={onClose} {...modal}>
      <header className="reader-head">
        <span className="reader-actions">
          {article.url && <OpenOriginalLink url={article.url} />}
          {article.url && <CopyUrlButton url={article.url} />}
          <SummaryButton open={summary.open} onClick={toggleSummary} />
          <ChatButton />
          {!error && <OriginalOnlyToggle value={originalOnly} target={shownTarget} />}
          <BookmarkButton article={article} onBookmark={onBookmark} />
          <button className="reader-close" aria-label={t('common.close')} onClick={onClose}>
            ×
          </button>
        </span>
      </header>

      {!translationOnly && (
        <div className="pane" ref={originalPane} style={originalSize}>
          <article>
            <h1>{doc.title}</h1>
            {head}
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
      )}

      {translationShown && (
        <TranslationPane
          paneRef={translationPane}
          size={translationSize}
          only={translationOnly}
          head={head}
          title={doc.translated_title || partial?.title}
          originalTitle={doc.title}
          html={doc.translated_full_html || partial?.html}
          partial={!doc.translated_full_html}
          cut={doc.translated_full_cut}
          error={translateError}
          loading={!doc.translated_full_html}
        />
      )}
      <ChatPanel article={article} me={me} />
    </dialog>
  );
}

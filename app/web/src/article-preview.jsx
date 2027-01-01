import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { ExpandIcon } from './icons.jsx';
import { IconButton } from './ui.jsx';
import { OriginalOnlyToggle, splitStyles, TranslationPane, useOriginalOnly, useResetShown, useSplitRatio, useSyncedScroll, useTranslationOnly } from './panes.jsx';
import { ArticleMeta, BookmarkButton, CopyUrlButton, OpenOriginalLink, SummaryButton, SummarySection } from './article-actions.jsx';
import { ChatButton, ChatPanel } from './chat.jsx';

export function ArticlePreview({ article, setArticle, selectedId, fullLoading, readerOpen, me, onBack, onPrevious, onNext, onRead, onBookmark, onOpenReader }) {
  const [translateError, setTranslateError] = useState(null);
  const [partial, setPartial] = useState(null);
  const body = article && (article.full_html || article.content_html);
  const translation = article && (article.full_html ? article.translated_full_html : article.translated_html);
  const translationCut = article && (article.full_html ? article.translated_full_cut : article.translated_cut);
  // Do not translate while the full text is being fetched (so both the feed content and the full text are not translated and billed twice)
  const shownTarget = article ? `article-${article.id}` : null;
  const originalOnly = useOriginalOnly(shownTarget);
  useResetShown(shownTarget);
  const [originalSize, translationSize] = splitStyles(useSplitRatio());
  const needsTranslation = Boolean(
    article && !article.same_language && !originalOnly && !fullLoading && !(article.translated_title && (translation || !body)),
  );
  const articleId = article?.id;
  const translatingFull = Boolean(article?.full_html);

  useEffect(() => {
    setTranslateError(null);
    setPartial(null);
    if (!needsTranslation) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const data = await api.translate(articleId, translatingFull, (soFar) => !cancelled && setPartial(soFar));
        if (cancelled) return;
        // same_language: an article that turned out to be in the translation language already. Do not show the translation pane
        const { translated_title, translated_html, translated_full_html, translated_cut, translated_full_cut, same_language } = data.article;
        setArticle((a) => (a && a.id === articleId ? { ...a, translated_title, translated_html, translated_full_html, translated_cut, translated_full_cut, same_language } : a));
      } catch (err) {
        if (!cancelled) setTranslateError(err.message);
      }
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [articleId, translatingFull, needsTranslation]);

  // Summaries are not made automatically (each press is billed)
  const [summaryState, setSummaryState] = useState({ id: null, loading: false, error: null });
  const summaryOpen = Boolean(article && summaryState.id === article.id);
  const toggleSummary = async () => {
    const id = article.id;
    if (summaryOpen) return setSummaryState({ id: null, loading: false, error: null });
    if (article.summary) return setSummaryState({ id, loading: false, error: null });
    setSummaryState({ id, loading: true, error: null });
    try {
      const data = await api.summarize(id);
      // Take in only the summary (also taking in the full text the server fetched would change what is shown and translated)
      setArticle((a) => (a && a.id === id ? { ...a, summary: data.article.summary } : a));
      setSummaryState((s) => (s.id === id ? { ...s, loading: false } : s));
    } catch (err) {
      setSummaryState((s) => (s.id === id ? { ...s, loading: false, error: err.message } : s));
    }
  };

  // A button that was pressed at the end of the list is disabled and can no longer be pressed with the keyboard: the focus goes to the other one
  const previousButton = useRef(null);
  const nextButton = useRef(null);
  // Before the browser paints: it takes the focus off a disabled button by itself afterwards
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused !== previousButton.current && focused !== nextButton.current) return;
    if (!focused.disabled) return;
    const other = focused === nextButton.current ? previousButton.current : nextButton.current;
    if (!other.disabled) other.focus();
  }, [onPrevious, onNext]);

  const translationShown = Boolean(article && !article.same_language && !originalOnly);
  // Without a body there is nothing to translate, and the original pane says why
  const canTranslationOnly = Boolean(body || fullLoading);
  const translationOnly = useTranslationOnly() && translationShown && canTranslationOnly;
  const originalPane = useRef(null);
  const translationPane = useRef(null);
  useSyncedScroll(originalPane, translationPane, `${articleId}-${Boolean(article?.same_language)}-${originalOnly}-${translationOnly}-${Boolean(translation)}-${Boolean(article?.full_html)}-${translationOnly && partial?.html?.length}`, articleId);

  // The button that opens the dialog moves between the panes with "translation only", so the one that was pressed may be gone when the dialog closes: the focus goes to the one that is there
  const openButton = useRef(null);
  const openedFromButton = useRef(false);
  useEffect(() => {
    if (readerOpen) return;
    if (openedFromButton.current && document.activeElement === document.body) openButton.current?.focus({ preventScroll: true });
    openedFromButton.current = false;
  }, [readerOpen]);

  const head = article && (
    <>
      <div className="title-actions">
        {article.url && (
          <>
            <IconButton
              label={t('reader.open')}
              ref={openButton}
              onClick={() => {
                openedFromButton.current = true;
                onOpenReader();
              }}
            >
              <ExpandIcon />
            </IconButton>
            <OpenOriginalLink url={article.url} className="open-original" />
            <CopyUrlButton url={article.url} />
          </>
        )}
        <SummaryButton open={summaryOpen} onClick={toggleSummary} />
        <ChatButton />
        <OriginalOnlyToggle value={originalOnly} target={shownTarget} />
        <BookmarkButton article={article} onBookmark={onBookmark} />
      </div>
      <ArticleMeta article={article} />
      <SummarySection state={{ ...summaryState, open: summaryOpen, text: article.summary }} />
    </>
  );

  return (
    <main className="preview">
      {!selectedId && <p className="empty">{t('articles.preview_empty')}</p>}
      {/* The bar stays while the next article loads, so that the focus stays on the button that was pressed */}
      {selectedId && (
        <div className={`preview-bar${article ? '' : ' pending'}`}>
          <button
            className="link back"
            onClick={onBack}
          >
            {t('articles.back_to_list')}
          </button>
          {article && fullLoading && <span className="toolbar-status">{t('articles.fetching_full_text')}</span>}
          {article && (
            <button className="link" onClick={() => onRead(article, !article.read_at)}>
              {article.read_at ? t('articles.mark_unread') : t('articles.mark_read')}
            </button>
          )}
        <span className="step">
          <button className="link" ref={previousButton} disabled={!onPrevious} onClick={onPrevious}>
            {t('articles.previous')}
          </button>
          <button className="link" ref={nextButton} disabled={!onNext} onClick={onNext}>
            {t('articles.next')}
          </button>
        </span>
      </div>
      )}
      {selectedId && !article && <p className="empty">{t('common.loading')}</p>}
      {article && !readerOpen && <ChatPanel article={article} me={me} />}
      {article && (
        <>
          {!translationOnly && (
            <div className="pane" key={`original-${article.id}`} ref={originalPane} style={originalSize}>
              <article>
                <h1>
                  {article.url ? (
                    <a href={article.url} target="_blank" rel="noopener noreferrer">
                      {article.title}
                    </a>
                  ) : (
                    article.title
                  )}
                </h1>
                {head}
                {body ? (
                  <div className="content" dangerouslySetInnerHTML={{ __html: body }} />
                ) : (
                  <p className="hint">
                    {fullLoading
                      ? t('articles.fetching_text')
                      : t('articles.text_error')}
                  </p>
                )}
              </article>
            </div>
          )}

          {translationShown && (
              <TranslationPane
                key={`translation-${article.id}`}
                paneRef={translationPane}
                size={translationSize}
                only={translationOnly}
                canOnly={canTranslationOnly}
                head={head}
                title={article.translated_title || partial?.title}
                originalTitle={article.title}
                html={translation || partial?.html}
                partial={!translation}
                cut={translationCut}
                error={translateError}
                loading={needsTranslation}
              />
            )}
        </>
      )}
    </main>
  );
}

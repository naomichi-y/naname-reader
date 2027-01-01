import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createStore, useStore } from './store.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { SplitIcon, TranslateIcon } from './icons.jsx';
import { IconButton, Working } from './ui.jsx';

// Merely opening an article does not translate it (a translation is made only when requested with the icon). Not saved in the browser
localStorage.removeItem('showTranslation'); // Remove the value previously saved in the browser
export const shownStore = createStore(null);
export const useOriginalOnly = (target) => useStore(shownStore) !== target || !target;
export const useResetShown = (target) => useEffect(() => () => shownStore.set(null), [target]);

// How a translation is shown is a habit of the reader, so unlike whether to show one it is kept for every article
const translationOnlyStore = createStore(localStorage.getItem('translationOnly') === '1');
export const useTranslationOnly = () => useStore(translationOnlyStore);

const SPLIT_DEFAULT = 0.5;
const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;
const SPLIT_STEP = 0.05;
const clampSplit = (value) => (Number.isFinite(value) ? Math.min(Math.max(value, SPLIT_MIN), SPLIT_MAX) : SPLIT_DEFAULT);
const splitStore = createStore(clampSplit(Number.parseFloat(localStorage.getItem('splitRatio') ?? '')));
// The ratio changes many times while dragging, so it is saved only when the operation ends
const saveSplit = () => localStorage.setItem('splitRatio', String(splitStore.get()));
export const useSplitRatio = () => useStore(splitStore);
export const splitStyles = (ratio) => [{ flexGrow: ratio * 100 }, { flexGrow: (1 - ratio) * 100 }];

function PaneDivider() {
  const ratio = useSplitRatio();
  const ref = useRef(null);
  const move = (e) => {
    const el = ref.current;
    if (!el.hasPointerCapture(e.pointerId)) return;
    const top = el.previousElementSibling.getBoundingClientRect().top;
    const bottom = el.nextElementSibling.getBoundingClientRect().bottom;
    const room = bottom - top - el.offsetHeight;
    if (room > 0) splitStore.set(clampSplit((e.clientY - el.offsetHeight / 2 - top) / room));
  };
  const set = (value) => {
    splitStore.set(clampSplit(value));
    saveSplit();
  };
  return (
    <div
      ref={ref}
      className="pane-divider"
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('translation.split.aria')}
      aria-valuemin={SPLIT_MIN * 100}
      aria-valuemax={SPLIT_MAX * 100}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      title={t('translation.split.hint')}
      onPointerDown={(e) => {
        // Prevent text selection from starting
        e.preventDefault();
        ref.current.focus();
        ref.current.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={saveSplit}
      onPointerCancel={saveSplit}
      onDoubleClick={() => set(SPLIT_DEFAULT)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        set(ratio + (e.key === 'ArrowUp' ? -SPLIT_STEP : SPLIT_STEP));
      }}
    />
  );
}

export function OriginalOnlyToggle({ value, target }) {
  const language = useLanguage();
  const label = value ? t('translation.show_translation', { language: language.name }) : t('translation.show_original_only');
  if (!language.canTranslate) return null;
  return (
    <IconButton label={label} pressed={value} onClick={() => shownStore.set(value ? target : null)}>
      <TranslateIcon />
    </IconButton>
  );
}

// Shown before the translation and again where it stops
function CutNotice({ show, children }) {
  const notice = show && <p className="hint">{t('translation.cut_notice')}</p>;
  return (
    <>
      {notice}
      {children}
      {notice}
    </>
  );
}

function TranslationOnlyToggle({ paneRef }) {
  const only = useTranslationOnly();
  const label = only ? t('translation.show_both') : t('translation.show_only');
  const toggle = () => {
    const pane = paneRef.current;
    const top = () => pane.querySelector('.content')?.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    const before = top();
    const scrolled = pane.scrollTop > 0;
    flushSync(() => translationOnlyStore.set(!only));
    localStorage.setItem('translationOnly', only ? '0' : '1');
    // The icons and the summary move between the panes, so keep the line being read in its place
    if (scrolled && Number.isFinite(before)) pane.scrollTop += top() - before;
  };
  return (
    <button className="pane-close" title={label} aria-label={label} onClick={toggle}>
      <SplitIcon split={only} />
    </button>
  );
}

function TranslationPaneButtons({ paneRef }) {
  const language = useLanguage();
  const label = t('translation.close_pane', { language: language.name });
  return (
    <div className="pane-close-row">
      <TranslationOnlyToggle paneRef={paneRef} />
      <button className="pane-close" title={label} aria-label={label} onClick={() => shownStore.set(null)}>
        ×
      </button>
    </div>
  );
}

// The translation has the same paragraph structure as the original, so map positions per paragraph. When the paragraph counts differ, match by the ratio to the whole
export function useSyncedScroll(refA, refB, key) {
  useEffect(() => {
    const a = refA.current;
    const b = refB.current;
    if (!a || !b) return;

    const blocks = (pane) => {
      let el = pane.querySelector('.content');
      if (!el) return [];
      while (el.children.length === 1 && el.firstElementChild.children.length) el = el.firstElementChild;
      return [...el.children];
    };
    const topOf = (pane, el) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;

    const sync = (from, to) => {
      const byRatio = () => {
        const max = from.scrollHeight - from.clientHeight;
        to.scrollTop = max > 0 ? (from.scrollTop / max) * (to.scrollHeight - to.clientHeight) : 0;
      };
      const src = blocks(from);
      const dst = blocks(to);
      if (!src.length || src.length !== dst.length) return byRatio();

      const y = from.scrollTop;
      const firstTop = topOf(from, src[0]);
      if (y <= firstTop) {
        to.scrollTop = firstTop > 0 ? (y / firstTop) * topOf(to, dst[0]) : 0;
        return;
      }
      const i = src.findIndex((el) => topOf(from, el) + el.offsetHeight > y);
      if (i < 0) return byRatio();
      const progress = Math.min(Math.max((y - topOf(from, src[i])) / (src[i].offsetHeight || 1), 0), 1);
      to.scrollTop = topOf(to, dst[i]) + progress * dst[i].offsetHeight;
    };

    // Use only the side being operated as the reference (so the synced side's scroll is not sent back)
    let active = null;
    let frame = 0;
    const cleanups = [];
    for (const [pane, other] of [[a, b], [b, a]]) {
      const activate = () => {
        active = pane;
      };
      const onScroll = () => {
        active ??= pane;
        if (active !== pane) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => sync(pane, other));
      };
      for (const type of ['pointerenter', 'pointerdown', 'wheel', 'touchstart', 'focusin']) {
        pane.addEventListener(type, activate, { passive: true });
        cleanups.push(() => pane.removeEventListener(type, activate));
      }
      pane.addEventListener('scroll', onScroll, { passive: true });
      cleanups.push(() => pane.removeEventListener('scroll', onScroll));
    }
    // The original comes back beside a translation that was read on its own
    if (b.scrollTop > 0) {
      active = b;
      sync(b, a);
    }
    return () => {
      cancelAnimationFrame(frame);
      cleanups.forEach((fn) => fn());
    };
  }, [refA, refB, key]);
}

// head: what the original pane has under its title, given while that pane is not shown
export function TranslationPane({ paneRef, size, only, head, title, html, cut, error, loading }) {
  const language = useLanguage();
  return (
    <>
      {!only && <PaneDivider />}
      <div className="pane translation" lang={language.code} ref={paneRef} style={size}>
        <TranslationPaneButtons paneRef={paneRef} />
        <article>
          <p className="pane-label">{t('translation.pane_label', { language: language.name })}</p>
          {title && <h1>{title}</h1>}
          {only && head}
          {html && (
            <CutNotice show={Boolean(cut)}>
              <div className="content" dangerouslySetInnerHTML={{ __html: html }} />
            </CutNotice>
          )}
          {error && <p className="dialog-error">{error}</p>}
          {loading && !error && <Working>{t('translation.loading')}</Working>}
        </article>
      </div>
    </>
  );
}

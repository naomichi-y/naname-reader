import { useEffect, useRef } from 'react';
import { createStore, useStore } from './store.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { TranslateIcon } from './icons.jsx';
import { IconButton, Working } from './ui.jsx';

// Merely opening an article does not translate it (a translation is made only when requested with the icon). Not saved in the browser
localStorage.removeItem('showTranslation'); // Remove the value previously saved in the browser
export const shownStore = createStore(null);
export const useOriginalOnly = (target) => useStore(shownStore) !== target || !target;
export const useResetShown = (target) => useEffect(() => () => shownStore.set(null), [target]);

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

function TranslationPaneClose() {
  const language = useLanguage();
  const label = t('translation.close_pane', { language: language.name });
  return (
    <div className="pane-close-row">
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
    const hasOwnText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    // A translation still being made ends partway, maybe inside containers: the last element of each level is opened, so that it is not matched with the whole of its original
    const partialPairs = (original, translated) => {
      const pairs = [...translated.children].slice(0, original.children.length).map((el, i) => [original.children[i], el]);
      const [src, dst] = pairs.at(-1) ?? [];
      if (!src?.children.length || hasOwnText(src)) return pairs;
      return [...pairs.slice(0, -1), ...partialPairs(src, dst)];
    };
    const matched = () => {
      const original = a.querySelector('.content');
      const translated = b.querySelector('.content[data-partial]');
      if (!original || !translated) return { partial: false, original: blocks(a), translated: blocks(b) };
      const pairs = partialPairs(original, translated);
      return { partial: true, original: pairs.map(([el]) => el), translated: pairs.map(([, el]) => el) };
    };
    const topOf = (pane, el) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;

    const sync = (from, to) => {
      const byRatio = () => {
        const max = from.scrollHeight - from.clientHeight;
        to.scrollTop = max > 0 ? (from.scrollTop / max) * (to.scrollHeight - to.clientHeight) : 0;
      };
      const { partial, original, translated } = matched();
      const [src, dst] = from === a ? [original, translated] : [translated, original];
      if (!src.length || src.length !== dst.length) return byRatio();

      const y = from.scrollTop;
      const firstTop = topOf(from, src[0]);
      if (y <= firstTop) {
        to.scrollTop = firstTop > 0 ? (y / firstTop) * topOf(to, dst[0]) : 0;
        return;
      }
      let i = src.findIndex((el) => topOf(from, el) + el.offsetHeight > y);
      if (i < 0 && !partial) return byRatio();
      if (i < 0) i = src.length - 1;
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
    return () => {
      cancelAnimationFrame(frame);
      cleanups.forEach((fn) => fn());
    };
  }, [refA, refB, key]);
}

export function TranslationPane({ paneRef, size, title, html, partial, cut, error, loading }) {
  const language = useLanguage();
  return (
    <>
      <PaneDivider />
      <div className="pane translation" lang={language.code} ref={paneRef} style={size}>
        <TranslationPaneClose />
        <article>
          <p className="pane-label">{t('translation.pane_label', { language: language.name })}</p>
          {title && <h1>{title}</h1>}
          {html && (
            <CutNotice show={Boolean(cut)}>
              <div className="content" data-partial={partial || undefined} dangerouslySetInnerHTML={{ __html: html }} />
            </CutNotice>
          )}
          {error && <p className="dialog-error">{error}</p>}
          {loading && !error && <Working>{t('translation.loading')}</Working>}
        </article>
      </div>
    </>
  );
}

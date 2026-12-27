import { useEffect, useRef, useSyncExternalStore } from 'react';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { TranslateIcon } from './icons.jsx';

// Merely opening an article does not translate it (a translation is made only when requested with the icon). Not saved in the browser
localStorage.removeItem('showTranslation'); // Remove the value previously saved in the browser
const shownListeners = new Set();
let shownTarget = null;
export const shownStore = {
  subscribe: (listener) => {
    shownListeners.add(listener);
    return () => shownListeners.delete(listener);
  },
  get: () => shownTarget,
  set: (target) => {
    if (shownTarget === target) return;
    shownTarget = target;
    shownListeners.forEach((listener) => listener());
  },
};
export const useOriginalOnly = (target) => useSyncExternalStore(shownStore.subscribe, shownStore.get) !== target || !target;
export const useResetShown = (target) => useEffect(() => () => shownStore.set(null), [target]);

const SPLIT_DEFAULT = 0.5;
const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.8;
const SPLIT_STEP = 0.05;
const clampSplit = (value) => (Number.isFinite(value) ? Math.min(Math.max(value, SPLIT_MIN), SPLIT_MAX) : SPLIT_DEFAULT);
const splitListeners = new Set();
let splitRatio = clampSplit(Number.parseFloat(localStorage.getItem('splitRatio') ?? ''));
const splitStore = {
  subscribe: (listener) => {
    splitListeners.add(listener);
    return () => splitListeners.delete(listener);
  },
  get: () => splitRatio,
  // This is called many times while dragging, so save only when the operation ends (save)
  set: (value) => {
    splitRatio = clampSplit(value);
    splitListeners.forEach((listener) => listener());
  },
  save: () => localStorage.setItem('splitRatio', String(splitRatio)),
};
export const useSplitRatio = () => useSyncExternalStore(splitStore.subscribe, splitStore.get);
export const splitStyles = (ratio) => [{ flexGrow: ratio * 100 }, { flexGrow: (1 - ratio) * 100 }];

export function PaneDivider() {
  const ratio = useSplitRatio();
  const ref = useRef(null);
  const move = (e) => {
    const el = ref.current;
    if (!el.hasPointerCapture(e.pointerId)) return;
    const top = el.previousElementSibling.getBoundingClientRect().top;
    const bottom = el.nextElementSibling.getBoundingClientRect().bottom;
    const room = bottom - top - el.offsetHeight;
    if (room > 0) splitStore.set((e.clientY - el.offsetHeight / 2 - top) / room);
  };
  const set = (value) => {
    splitStore.set(value);
    splitStore.save();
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
      onPointerUp={() => splitStore.save()}
      onPointerCancel={() => splitStore.save()}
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
    <button
      className="open-reader"
      title={label}
      aria-label={label}
      aria-pressed={value}
      onClick={() => shownStore.set(value ? target : null)}
    >
      <TranslateIcon />
    </button>
  );
}

// Shown before the translation and again where it stops
export function CutNotice({ show, children }) {
  const notice = show && <p className="hint">{t('translation.cut_notice')}</p>;
  return (
    <>
      {notice}
      {children}
      {notice}
    </>
  );
}

export function TranslationPaneClose() {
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
    return () => {
      cancelAnimationFrame(frame);
      cleanups.forEach((fn) => fn());
    };
  }, [refA, refB, key]);
}

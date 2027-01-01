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

// With "translation only" the icons move to the other pane, and × goes away with its pane: the focus goes to the translation icon that is there, without scrolling away from the paragraph being read
const setShown = (button, target) => {
  const root = button.closest('.preview, dialog');
  flushSync(() => shownStore.set(target));
  if (!button.isConnected) root?.querySelector('.shown-toggle')?.focus({ preventScroll: true });
};

export function OriginalOnlyToggle({ value, target }) {
  const language = useLanguage();
  const label = value ? t('translation.show_translation', { language: language.name }) : t('translation.show_original_only');
  if (!language.canTranslate) return null;
  return (
    <IconButton
      label={label}
      className="shown-toggle"
      pressed={value}
      onClick={(e) => setShown(e.currentTarget, value ? target : null)}
    >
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

// only: what is on the screen, which is not the saved choice where the original is shown anyway
function TranslationOnlyToggle({ paneRef, only }) {
  const label = only ? t('translation.show_both') : t('translation.show_only');
  const toggle = () => {
    const pane = paneRef.current;
    const top = () => pane.querySelector('.content')?.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    const before = top();
    const scrolled = pane.scrollTop > 0;
    flushSync(() => translationOnlyStore.set(!only));
    // The icons and the summary move between the panes, so keep the line being read in its place
    if (scrolled && Number.isFinite(before)) pane.scrollTop += top() - before;
    // Last: where the browser refuses to save, the view has still switched in place
    localStorage.setItem('translationOnly', only ? '0' : '1');
  };
  return (
    <button className="pane-close" title={label} aria-label={label} onClick={toggle}>
      <SplitIcon split={only} />
    </button>
  );
}

function TranslationPaneButtons({ paneRef, only, canOnly }) {
  const language = useLanguage();
  const label = t('translation.close_pane', { language: language.name });
  return (
    <div className="pane-close-row">
      {canOnly && <TranslationOnlyToggle paneRef={paneRef} only={only} />}
      <button className="pane-close" title={label} aria-label={label} onClick={(e) => setShown(e.currentTarget, null)}>
        ×
      </button>
    </div>
  );
}

// The translation has the same paragraph structure as the original, so map positions per paragraph. When the paragraph counts differ, match by the ratio to the whole
const blocks = (pane) => {
  let el = pane.querySelector('.content');
  if (!el) return [];
  while (el.children.length === 1 && el.firstElementChild.children.length) el = el.firstElementChild;
  return [...el.children];
};
const topOf = (pane, el) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
const hasOwnText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
// A translation still being made ends partway, maybe inside containers, so its paragraphs cannot be counted against those of the original: they are found by the way down to them (way), which is the same in both
const isPartial = (pane) => Boolean(pane.querySelector('.content[data-partial]'));
const progressIn = (pane, el) => Math.min(Math.max((pane.scrollTop - topOf(pane, el)) / (el.offsetHeight || 1), 0), 1);
const wayOf = (pane) => {
  const way = [];
  let el = pane.querySelector('.content');
  do {
    const children = [...el.children];
    const index = children.findIndex((child) => topOf(pane, child) + child.offsetHeight > pane.scrollTop);
    way.push(index < 0 ? children.length - 1 : index);
    el = children[way.at(-1)];
  } while (el.children.length && !hasOwnText(el));
  return { way, wayProgress: progressIn(pane, el) };
};
// reached is false when the text does not go that far yet: el is then the last there is
const follow = (pane, way) => {
  let el = pane.querySelector('.content');
  for (const index of way) {
    const next = el.children[index];
    if (!next) {
      while (el.lastElementChild && !hasOwnText(el)) el = el.lastElementChild;
      return { el, reached: false };
    }
    el = next;
  }
  return { el, reached: true };
};
// Where a pane is scrolled to: the paragraph and how far into it, or how far into what is above the first paragraph (lead)
const positionOf = (pane) => {
  const max = pane.scrollHeight - pane.clientHeight;
  const ratio = max > 0 ? pane.scrollTop / max : 0;
  const els = blocks(pane);
  if (!els.length) return { ratio, count: 0 };
  const y = pane.scrollTop;
  const firstTop = topOf(pane, els[0]);
  const partial = isPartial(pane);
  if (y <= firstTop) return { ratio, partial, count: els.length, lead: firstTop > 0 ? y / firstTop : 0 };
  const at = { ratio, partial, ...wayOf(pane) };
  const index = els.findIndex((el) => topOf(pane, el) + el.offsetHeight > y);
  return index < 0 ? { ...at, count: 0 } : { ...at, count: els.length, index, progress: progressIn(pane, els[index]) };
};
const placeOf = (pane, at) => {
  const els = blocks(pane);
  const byWay = els.length > 0 && (at.partial || isPartial(pane));
  if (byWay && at.way) {
    const { el, reached } = follow(pane, at.way);
    return { top: topOf(pane, el) + (reached ? at.wayProgress : 1) * el.offsetHeight, reached };
  }
  if (at.lead !== undefined && (byWay || els.length === at.count)) return { top: at.lead * topOf(pane, els[0]), reached: true };
  if (!at.count || els.length !== at.count) return { top: at.ratio * (pane.scrollHeight - pane.clientHeight), reached: !byWay };
  return { top: topOf(pane, els[at.index]) + at.progress * els[at.index].offsetHeight, reached: true };
};
const scrollTo = (pane, at) => {
  pane.scrollTop = placeOf(pane, at).top;
};
// Whether a translation still being made has the paragraph already, and enough below it to scroll there
const canScrollTo = (pane, at) => {
  const { top, reached } = placeOf(pane, at);
  return !isPartial(pane) || (reached && top <= pane.scrollHeight - pane.clientHeight + 1);
};

// scope: the article. A position read in one article is not used in another
export function useSyncedScroll(refA, refB, key, scope) {
  // Where the article is being read in a pane that is shown alone. The other pane is not there to follow it, and starts from here when it takes its place
  const held = useRef(null);
  useEffect(() => {
    const a = refA.current;
    const b = refB.current;
    // An article that was closed starts from the top when it is opened again
    if ((!a && !b) || held.current?.scope !== scope) held.current = null;
    if (!a && !b) return;
    if (!a || !b) {
      const pane = a || b;
      // Not in a frame callback: the pane may be gone by the next frame
      const record = () => {
        if (blocks(pane).length) held.current = { scope, pane, at: positionOf(pane) };
      };
      // Only a position of the other pane is taken over: this one is where it is (its text may have changed, and the key with it).
      // A translation that is still being made keeps the position until its text is there, unless it is scrolled before that
      const waiting = held.current && held.current.pane !== pane;
      const ready = blocks(pane).length > 0 && (!waiting || canScrollTo(pane, held.current.at));
      if (waiting && ready) scrollTo(pane, held.current.at);
      if (ready) record();
      pane.addEventListener('scroll', record, { passive: true });
      return () => pane.removeEventListener('scroll', record);
    }
    const readAlone = held.current?.pane === b;
    held.current = null;

    const sync = (from, to) => scrollTo(to, positionOf(from));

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
    // The original comes back beside a translation that was read on its own. Not when the translation is only completed: the original may have been read further
    if (readAlone && b.scrollTop > 0) {
      active = b;
      sync(b, a);
    }
    return () => {
      cancelAnimationFrame(frame);
      cleanups.forEach((fn) => fn());
    };
  }, [refA, refB, key, scope]);
}

// head: what the original pane has under its title, given while that pane is not shown
// originalTitle: shown in place of the title until that is translated. Only what is translated is marked with the translation language: the rest is read out in the display language
// canOnly: false where the original is shown whatever the choice, so that the button does not change a choice that cannot be seen
export function TranslationPane({ paneRef, size, only, canOnly = true, head, title, originalTitle, html, partial, cut, error, loading }) {
  const language = useLanguage();
  return (
    <>
      {!only && <PaneDivider />}
      <div className="pane translation" ref={paneRef} style={size}>
        <TranslationPaneButtons paneRef={paneRef} only={only} canOnly={canOnly} />
        <article>
          <p className="pane-label">{t('translation.pane_label', { language: language.name })}</p>
          {title ? <h1 lang={language.code}>{title}</h1> : only && <h1>{originalTitle}</h1>}
          {only && head}
          {html && (
            <CutNotice show={Boolean(cut)}>
              <div className="content" lang={language.code} data-partial={partial || undefined} dangerouslySetInnerHTML={{ __html: html }} />
            </CutNotice>
          )}
          {error && <p className="dialog-error">{error}</p>}
          {loading && !error && <Working>{t('translation.loading')}</Working>}
        </article>
      </div>
    </>
  );
}

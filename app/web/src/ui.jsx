import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from './i18n.js';
import { Spinner } from './icons.jsx';

// The props of a <dialog> that opens when it is mounted. It closes only when pressed outside the frame and released outside the frame (so dragging a text selection in an input out past the edge does not close it)
export function useModal() {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  const pressedOutside = useRef(false);
  const isOutside = (e) => {
    if (e.target !== ref.current) return false;
    const rect = ref.current.getBoundingClientRect();
    return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
  };
  return {
    ref,
    onMouseDown: (e) => {
      pressedOutside.current = isOutside(e);
    },
    onClick: (e) => {
      if (pressedOutside.current && isOutside(e)) ref.current.close();
    },
  };
}

const MENU_EDGE_PX = 8;
export function MoreMenu({ label, children }) {
  const [open, setOpen] = useState(false);
  const list = useRef(null);
  useLayoutEffect(() => {
    if (!open) return;
    const rect = list.current.getBoundingClientRect();
    const over = rect.right - (window.innerWidth - MENU_EDGE_PX);
    if (over > 0) list.current.style.left = `${-Math.min(over, rect.left - MENU_EDGE_PX)}px`;
  }, [open]);
  return (
    <span className="more-menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" className="button" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        …
      </button>
      {open && (
        <>
          <div className="account-backdrop" onClick={() => setOpen(false)} />
          <div className="more-menu-list" ref={list} role="menu" aria-label={label} onClick={() => setOpen(false)}>
            {children}
          </div>
        </>
      )}
    </span>
  );
}

export function AccountPhoto({ me, large = false }) {
  const className = `account-photo${large ? ' large' : ''}`;
  return me.icon ? (
    <img className={className} src={`/api/account/icon?v=${me.icon}`} alt="" />
  ) : (
    <span className={`${className} placeholder`} aria-hidden="true">
      {me.login.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function useAccountForm() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const run = async (action, done) => {
    setBusy(true);
    try {
      const answer = await action();
      setMessage({ ok: true, text: typeof done === 'function' ? done(answer) : done });
    } catch (err) {
      setMessage({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const result = message && <p className={message.ok ? 'hint settings-note test-ok' : 'dialog-error settings-note'}>{message.text}</p>;
  return { busy, run, result, fail: (text) => setMessage({ ok: false, text }) };
}

export function Favicon({ feed }) {
  const [failed, setFailed] = useState(false);
  if (!feed.icon_url || failed) {
    return (
      <span className="favicon placeholder" aria-hidden="true">
        {(feed.title || '?').trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return <img className="favicon" src={feed.icon_url} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export function Count({ value }) {
  return value ? <span className="count">{value}</span> : null;
}

export function PageHeader({ title, onMenu, children }) {
  return (
    <header className="list-head">
      <button className="menu" aria-label={t('nav.open_menu')} onClick={onMenu}>
        ☰
      </button>
      <h1>{title}</h1>
      {children}
    </header>
  );
}

// A tab that cannot be used yet is given the reason as its third value: it stays in the tab order, so that the reason can be read, and does nothing when pressed
export function Tabs({ tabs, tab, onTab, label }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([id, text, reason]) => {
        // The tab that is open (by its URL) is shown as open: its screen says what is missing
        const unavailable = tab !== id && reason;
        return (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            aria-disabled={unavailable ? true : undefined}
            title={unavailable || undefined}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => unavailable || onTab(id)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

export function IconButton({ label, className = '', pressed, onClick, ref, children }) {
  return (
    <button ref={ref} className={`open-reader ${className}`} title={label} aria-label={label} aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}

// The input is emptied after each choice, so that the same file can be chosen again
export function FileButton({ className, disabled, accept, inputLabel, onFile, children }) {
  const input = useRef(null);
  const choose = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) onFile(file);
  };
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current.click()}>
        {children}
      </button>
      <input ref={input} type="file" accept={accept} aria-label={inputLabel} hidden onChange={choose} />
    </>
  );
}

export function OpmlButton({ className, disabled, onFile }) {
  return (
    <FileButton className={className} disabled={disabled} accept=".opml,.xml,text/xml" onFile={onFile}>
      {t('feeds.add.import_opml')}
    </FileButton>
  );
}

export function Field({ label, onChange, ...input }) {
  return (
    <label>
      <span>{label}</span>
      <input required onChange={(e) => onChange(e.target.value)} {...input} />
    </label>
  );
}

export const Loading = () => <p className="empty">{t('common.loading')}</p>;

export const Working = ({ children }) => (
  <p className="hint">
    <Spinner />
    {children}
  </p>
);

import { useLayoutEffect, useRef, useState } from 'react';

// Close only when pressed outside the frame and released outside the frame (so dragging a text selection in an input out past the edge does not close it)
export function useBackdropClose(ref) {
  const pressedOutside = useRef(false);
  const isOutside = (e) => {
    if (e.target !== ref.current) return false;
    const rect = ref.current.getBoundingClientRect();
    return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
  };
  return {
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
      await action();
      setMessage({ ok: true, text: done });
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

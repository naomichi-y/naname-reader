import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createStore, useStore } from './store.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { BrandMark, ChatIcon, Spinner } from './icons.jsx';
import { AccountPhoto, IconButton } from './ui.jsx';

const CHAT_MAX_QUESTION_CHARS = 2000;
let focusChat = false;
const openStore = createStore(false);
const setChatOpen = (open) => {
  focusChat = open;
  openStore.set(open);
};

const CHAT_FOLLOW_PX = 40;
const CHAT_MOVE_STEP_PX = 24;
const CHAT_FIXED_QUERY = '(max-width: 720px)';
const offsetStore = createStore({ x: 0, y: 0 });
const setOffset = (x, y) => {
  const offset = offsetStore.get();
  if (x !== offset.x || y !== offset.y) offsetStore.set({ x, y });
};

// The panel is moved by an offset from its place at the bottom right, kept inside the screen (inside the dialog when it is in one)
function useChatMove(panel) {
  const offset = useStore(offsetStore);
  const drag = useRef(null);
  const fixed = () => window.matchMedia(CHAT_FIXED_QUERY).matches;
  const baseRect = () => {
    const rect = panel.current.getBoundingClientRect();
    const { x, y } = offsetStore.get();
    return { left: rect.left - x, right: rect.right - x, top: rect.top - y, bottom: rect.bottom - y };
  };
  const moveTo = (base, x, y) => {
    const bounds = panel.current.closest('dialog')?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    setOffset(
      Math.round(Math.max(Math.min(x, bounds.right - base.right), bounds.left - base.left)),
      Math.round(Math.max(Math.min(y, bounds.bottom - base.bottom), bounds.top - base.top)),
    );
  };

  useLayoutEffect(() => {
    const fit = () => {
      const { x, y } = offsetStore.get();
      if (!fixed() && panel.current.offsetWidth) moveTo(baseRect(), x, y);
    };
    // The dialog is shown only after this effect, and the panel has no size until then
    const observer = new ResizeObserver(() => !drag.current && fit());
    observer.observe(panel.current);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onHandle = (e) => !e.target.closest('button') && !fixed();
  return {
    style: { transform: `translate(${offset.x}px, ${offset.y}px)` },
    handle: {
      tabIndex: 0,
      title: t('chat.move'),
      'aria-label': t('chat.move'),
      onPointerDown: (e) => {
        if (e.button !== 0 || !onHandle(e)) return;
        drag.current = { base: baseRect(), from: offsetStore.get(), x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e) => {
        const d = drag.current;
        if (d) moveTo(d.base, d.from.x + e.clientX - d.x, d.from.y + e.clientY - d.y);
      },
      onPointerUp: () => {
        drag.current = null;
      },
      onPointerCancel: () => {
        drag.current = null;
      },
      onDoubleClick: (e) => {
        if (onHandle(e)) setOffset(0, 0);
      },
      onKeyDown: (e) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!step || e.target !== e.currentTarget || fixed()) return;
        e.preventDefault();
        const { x, y } = offsetStore.get();
        moveTo(baseRect(), x + step[0] * CHAT_MOVE_STEP_PX, y + step[1] * CHAT_MOVE_STEP_PX);
      },
    },
  };
}

export function ChatButton() {
  const language = useLanguage();
  const open = useStore(openStore);
  if (!language.canSummarize) return null;
  const label = open ? t('chat.close') : t('chat.open');
  return (
    <IconButton label={label} className={open ? 'active' : ''} pressed={open} onClick={() => setChatOpen(!open)}>
      <ChatIcon />
    </IconButton>
  );
}

export function ChatPanel({ article, me }) {
  const language = useLanguage();
  const open = useStore(openStore);
  if (!open || !language.canSummarize) return null;
  return <ChatBox key={article.id} article={article} me={me} />;
}

export function ChatMessage({ role, me, status = false, children }) {
  const user = role === 'user';
  return (
    <div className={`chat-row ${user ? 'user' : 'assistant'}`}>
      {user ? me && <AccountPhoto me={me} /> : <span className="chat-avatar"><BrandMark /></span>}
      <div className={status ? 'chat-status' : `chat-message ${user ? 'user' : 'assistant'}`}>{children}</div>
    </div>
  );
}

// The log follows the answer only while its end is in view, so that the start can be read meanwhile
export function useFollowedLog(shown) {
  const log = useRef(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, shown);
  return {
    log,
    onScroll: (e) => {
      const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
      follow.current = scrollHeight - scrollTop - clientHeight < CHAT_FOLLOW_PX;
    },
    followNext: () => {
      follow.current = true;
    },
  };
}

export function ChatForm({ input, draft, disabled, onDraft, onSend }) {
  return (
    <form
      className="chat-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      <textarea
        ref={input}
        rows={2}
        maxLength={CHAT_MAX_QUESTION_CHARS}
        aria-label={t('chat.question')}
        placeholder={t('chat.placeholder')}
        value={draft}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={(e) => {
          // Enter also confirms a conversion in an input method, and that must not send. Safari marks it with keyCode 229 only
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          onSend();
        }}
      />
      <button type="submit" className="primary" disabled={!draft.trim() || disabled}>
        {t('chat.send')}
      </button>
    </form>
  );
}

// Kept outside the panel, because it is mounted anew in the preview, in the dialog and for each article while an answer is being written
const EMPTY_CHAT = { messages: null, pending: null, error: null, draft: '', answers: 0 };
const chatsStore = createStore(new Map());
const chatOf = (id) => chatsStore.get().get(id) ?? EMPTY_CHAT;
const updateChat = (id, change) => {
  const current = chatOf(id);
  chatsStore.set(new Map(chatsStore.get()).set(id, { ...current, ...(typeof change === 'function' ? change(current) : change) }));
};

async function sendChat(id) {
  const { draft, pending, messages } = chatOf(id);
  const question = draft.trim();
  if (!question || pending || !messages) return;
  updateChat(id, { error: null, draft: '', pending: { question, text: '' } });
  try {
    const saved = await api.askChat(id, question, (delta) =>
      updateChat(id, (chat) => ({ pending: { ...chat.pending, text: chat.pending.text + delta } })),
    );
    updateChat(id, (chat) => ({ messages: saved, pending: null, answers: chat.answers + 1 }));
  } catch (err) {
    updateChat(id, (chat) => ({ error: err.message, pending: null, draft: chat.draft || question }));
  }
}

function ChatBox({ article, me }) {
  const { messages, pending, error, draft } = useStore(chatsStore, () => chatOf(article.id));
  const [loadError, setLoadError] = useState(null);
  const input = useRef(null);
  const panel = useRef(null);
  const move = useChatMove(panel);

  useEffect(() => {
    let cancelled = false;
    const { answers } = chatOf(article.id);
    api
      .chat(article.id)
      .then((data) => {
        // An answer that arrived meanwhile is newer than this response
        if (chatOf(article.id).answers === answers) updateChat(article.id, { messages: data.messages });
      })
      .catch((err) => {
        if (cancelled) return;
        updateChat(article.id, (chat) => ({ messages: chat.messages ?? [] }));
        setLoadError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [article.id]);

  useEffect(() => {
    // Only when the panel was just opened: on a move to another article the focus would take the keys of the shortcuts
    if (focusChat) input.current.focus();
    focusChat = false;
  }, []);

  const { log, onScroll, followNext } = useFollowedLog([messages, pending, error, loadError]);

  const send = () => {
    followNext();
    setLoadError(null);
    sendChat(article.id);
  };

  return (
    <aside className="chat" ref={panel} style={move.style} aria-label={t('chat.title')}>
      <header className="chat-head" {...move.handle}>
        <strong>{t('chat.title')}</strong>
        <button className="reader-close" aria-label={t('chat.close')} onClick={() => setChatOpen(false)}>
          ×
        </button>
      </header>
      <div className="chat-log" ref={log} onScroll={onScroll} aria-live="polite">
        <ChatMessage role="assistant">{t('chat.greeting', { title: article.title })}</ChatMessage>
        {!messages && <p className="chat-status loading"><Spinner />{t('common.loading')}</p>}
        {messages?.map((m) => (
          <ChatMessage key={m.id} role={m.role} me={me}>{m.content}</ChatMessage>
        ))}
        {pending && <ChatMessage role="user" me={me}>{pending.question}</ChatMessage>}
        {pending && (
          <ChatMessage role="assistant" status={!pending.text}>
            {pending.text || <><Spinner />{t('chat.answering')}</>}
          </ChatMessage>
        )}
        {(error || loadError) && <p className="dialog-error">{error || loadError}</p>}
      </div>
      <ChatForm
        input={input}
        draft={draft}
        disabled={Boolean(pending) || !messages}
        onDraft={(text) => updateChat(article.id, { draft: text })}
        onSend={send}
      />
    </aside>
  );
}

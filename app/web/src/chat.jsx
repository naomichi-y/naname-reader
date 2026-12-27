import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './api.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { BrandMark, ChatIcon, Spinner } from './icons.jsx';
import { AccountPhoto } from './ui.jsx';

const CHAT_MAX_QUESTION_CHARS = 2000;
const chatListeners = new Set();
let chatOpen = false;
let focusChat = false;
const chatStore = {
  subscribe(listener) {
    chatListeners.add(listener);
    return () => chatListeners.delete(listener);
  },
  get: () => chatOpen,
  set(value) {
    chatOpen = value;
    focusChat = value;
    chatListeners.forEach((listener) => listener());
  },
};
const useChatOpen = () => useSyncExternalStore(chatStore.subscribe, chatStore.get);

const CHAT_FOLLOW_PX = 40;
const CHAT_MOVE_STEP_PX = 24;
const CHAT_FIXED_QUERY = '(max-width: 720px)';
const chatOffsetListeners = new Set();
let chatOffset = { x: 0, y: 0 };
const chatOffsetStore = {
  subscribe(listener) {
    chatOffsetListeners.add(listener);
    return () => chatOffsetListeners.delete(listener);
  },
  get: () => chatOffset,
  set(value) {
    if (value.x === chatOffset.x && value.y === chatOffset.y) return;
    chatOffset = value;
    chatOffsetListeners.forEach((listener) => listener());
  },
};

// The panel is moved by an offset from its place at the bottom right, kept inside the screen (inside the dialog when it is in one)
function useChatMove(panel) {
  const offset = useSyncExternalStore(chatOffsetStore.subscribe, chatOffsetStore.get);
  const drag = useRef(null);
  const fixed = () => window.matchMedia(CHAT_FIXED_QUERY).matches;
  const baseRect = () => {
    const rect = panel.current.getBoundingClientRect();
    const { x, y } = chatOffsetStore.get();
    return { left: rect.left - x, right: rect.right - x, top: rect.top - y, bottom: rect.bottom - y };
  };
  const moveTo = (base, x, y) => {
    const bounds = panel.current.closest('dialog')?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    chatOffsetStore.set({
      x: Math.round(Math.max(Math.min(x, bounds.right - base.right), bounds.left - base.left)),
      y: Math.round(Math.max(Math.min(y, bounds.bottom - base.bottom), bounds.top - base.top)),
    });
  };

  useLayoutEffect(() => {
    const fit = () => {
      const { x, y } = chatOffsetStore.get();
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
        drag.current = { base: baseRect(), from: chatOffsetStore.get(), x: e.clientX, y: e.clientY };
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
        if (onHandle(e)) chatOffsetStore.set({ x: 0, y: 0 });
      },
      onKeyDown: (e) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!step || e.target !== e.currentTarget || fixed()) return;
        e.preventDefault();
        const { x, y } = chatOffsetStore.get();
        moveTo(baseRect(), x + step[0] * CHAT_MOVE_STEP_PX, y + step[1] * CHAT_MOVE_STEP_PX);
      },
    },
  };
}

export function ChatButton() {
  const language = useLanguage();
  const open = useChatOpen();
  if (!language.canSummarize) return null;
  const label = open ? t('chat.close') : t('chat.open');
  return (
    <button className={`open-reader ${open ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={open} onClick={() => chatStore.set(!open)}>
      <ChatIcon />
    </button>
  );
}

export function ChatPanel({ article, me }) {
  const language = useLanguage();
  const open = useChatOpen();
  if (!open || !language.canSummarize) return null;
  return <ChatBox key={article.id} article={article} me={me} />;
}

function ChatMessage({ role, me, status = false, children }) {
  const user = role === 'user';
  return (
    <div className={`chat-row ${user ? 'user' : 'assistant'}`}>
      {user ? me && <AccountPhoto me={me} /> : <span className="chat-avatar"><BrandMark /></span>}
      <p className={status ? 'chat-status' : `chat-message ${user ? 'user' : 'assistant'}`}>{children}</p>
    </div>
  );
}

// Kept outside the panel, because it is mounted anew in the preview, in the dialog and for each article while an answer is being written
const EMPTY_CHAT = { messages: null, pending: null, error: null, draft: '', answers: 0 };
const chats = new Map();
const chatsListeners = new Set();
const chatsStore = {
  subscribe(listener) {
    chatsListeners.add(listener);
    return () => chatsListeners.delete(listener);
  },
  get: (id) => chats.get(id) ?? EMPTY_CHAT,
  update(id, change) {
    const current = chatsStore.get(id);
    chats.set(id, { ...current, ...(typeof change === 'function' ? change(current) : change) });
    chatsListeners.forEach((listener) => listener());
  },
};

async function sendChat(id) {
  const { draft, pending, messages } = chatsStore.get(id);
  const question = draft.trim();
  if (!question || pending || !messages) return;
  chatsStore.update(id, { error: null, draft: '', pending: { question, text: '' } });
  try {
    const saved = await api.askChat(id, question, (delta) =>
      chatsStore.update(id, (chat) => ({ pending: { ...chat.pending, text: chat.pending.text + delta } })),
    );
    chatsStore.update(id, (chat) => ({ messages: saved, pending: null, answers: chat.answers + 1 }));
  } catch (err) {
    chatsStore.update(id, (chat) => ({ error: err.message, pending: null, draft: chat.draft || question }));
  }
}

function ChatBox({ article, me }) {
  const { messages, pending, error, draft } = useSyncExternalStore(chatsStore.subscribe, () => chatsStore.get(article.id));
  const [loadError, setLoadError] = useState(null);
  const log = useRef(null);
  const input = useRef(null);
  const panel = useRef(null);
  const move = useChatMove(panel);

  useEffect(() => {
    let cancelled = false;
    const { answers } = chatsStore.get(article.id);
    api
      .chat(article.id)
      .then((data) => {
        // An answer that arrived meanwhile is newer than this response
        if (chatsStore.get(article.id).answers === answers) chatsStore.update(article.id, { messages: data.messages });
      })
      .catch((err) => {
        if (cancelled) return;
        chatsStore.update(article.id, (chat) => ({ messages: chat.messages ?? [] }));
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

  // The log follows the answer only while its end is in view, so that the start can be read meanwhile
  const follow = useRef(true);
  const onScroll = (e) => {
    const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
    follow.current = scrollHeight - scrollTop - clientHeight < CHAT_FOLLOW_PX;
  };

  useEffect(() => {
    if (follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, pending, error, loadError]);

  const send = () => {
    follow.current = true;
    setLoadError(null);
    sendChat(article.id);
  };

  return (
    <aside className="chat" ref={panel} style={move.style} aria-label={t('chat.title')}>
      <header className="chat-head" {...move.handle}>
        <strong>{t('chat.title')}</strong>
        <button className="reader-close" aria-label={t('chat.close')} onClick={() => chatStore.set(false)}>
          ×
        </button>
      </header>
      <div className="chat-log" ref={log} onScroll={onScroll} aria-live="polite">
        <ChatMessage role="assistant">{t('chat.greeting', { title: article.title })}</ChatMessage>
        {!messages && <p className="chat-status"><Spinner />{t('common.loading')}</p>}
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
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          ref={input}
          rows={2}
          maxLength={CHAT_MAX_QUESTION_CHARS}
          aria-label={t('chat.question')}
          placeholder={t('chat.placeholder')}
          value={draft}
          onChange={(e) => chatsStore.update(article.id, { draft: e.target.value })}
          onKeyDown={(e) => {
            // Enter also confirms a conversion in an input method, and that must not send. Safari marks it with keyCode 229 only
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            send();
          }}
        />
        <button type="submit" className="primary" disabled={!draft.trim() || Boolean(pending) || !messages}>
          {t('chat.send')}
        </button>
      </form>
    </aside>
  );
}

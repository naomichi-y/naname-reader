import { useEffect, useRef, useState } from 'react';
import { createStore, useStore } from './store.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { useLanguage } from './language.js';
import { Spinner } from './icons.jsx';
import { Loading, PageHeader } from './ui.jsx';
import { ChatForm, ChatMessage, useFollowedLog } from './chat.jsx';

const ASK_POLL_MS = 3000;

// Kept outside the screen, so that an answer goes on being written while another screen is open.
// lost: the question that failed last, which the server may have answered all the same. stale: what the server holds is not known since a failure
const askStore = createStore({ messages: null, running: false, pending: null, clearing: false, lost: null, stale: false, busy: false, error: null, draft: '', changes: 0 });
const updateAsk = (change) => {
  const current = askStore.get();
  askStore.set({ ...current, ...(typeof change === 'function' ? change(current) : change) });
};
const blocked = ({ messages, running, pending, clearing, stale }) => !messages || running || Boolean(pending) || clearing || stale;

async function loadAsk() {
  const { changes } = askStore.get();
  const { messages, running } = await api.askMessages();
  const { changes: latest, lost, busy, draft } = askStore.get();
  // An answer that arrived, or a deletion, meanwhile is newer than this response
  if (latest !== changes) return;
  const answered = lost && lost.after !== null && messages.some((m) => m.role === 'user' && m.id > lost.after && m.content === lost.question);
  updateAsk({
    messages,
    running,
    stale: false,
    ...((answered || (busy && !running)) && { error: null, busy: false }),
    // Left in the input, the answered question would be sent and billed again
    ...(answered && { lost: null, draft: draft.trim() === lost.question ? '' : draft }),
  });
}

// The screen asks again until the server can be reached
function failed(err, fields) {
  updateAsk((ask) => ({ error: err.message, busy: err.status === 409, stale: true, changes: ask.changes + 1, ...fields(ask) }));
  loadAsk().catch(() => {});
}

async function sendAsk() {
  const question = askStore.get().draft.trim();
  if (!question || blocked(askStore.get())) return;
  updateAsk({ error: null, busy: false, lost: null, draft: '', pending: { question, text: '', after: null, sources: null, found: 0 } });
  const change = (fields) => updateAsk((ask) => ({ pending: { ...ask.pending, ...fields(ask.pending) } }));
  try {
    const saved = await api.ask(question, {
      onStart: ({ after }) => change(() => ({ after })),
      onSources: ({ sources, found }) => change(() => ({ sources, found })),
      onText: (delta) => change((current) => ({ text: current.text + delta })),
    });
    updateAsk((ask) => ({ messages: saved, running: false, pending: null, changes: ask.changes + 1 }));
  } catch (err) {
    failed(err, ({ pending, draft }) => ({ running: false, pending: null, lost: { question, after: pending.after }, draft: draft || question }));
  }
}

const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
// The end of an answer still being written can be the beginning of a citation
const UNFINISHED_CITATION = /\[[\d,\s]*$/;

// The model cites articles by ID. They are shown numbered from 1, in the order they are cited
function numberCitations(text, sources) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const cited = [];
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(CITATION)) {
    const ids = match[1].split(',').map(Number);
    if (!ids.some((id) => byId.has(id))) continue;
    parts.push(text.slice(end, match.index));
    for (const id of ids) {
      const source = byId.get(id);
      if (!source) {
        parts.push(`[${id}]`);
        continue;
      }
      if (!cited.includes(source)) cited.push(source);
      parts.push({ source, number: cited.indexOf(source) + 1 });
    }
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return { parts, cited };
}

function Answer({ text, sources, writing = false, onOpenArticle }) {
  const { parts, cited } = numberCitations(writing ? text.replace(UNFINISHED_CITATION, '') : text, sources);
  const openable = (source) => source.available !== false;
  return (
    <>
      <ChatMessage role="assistant">
        {parts.map((part, i) =>
          typeof part === 'string' ? (
            part
          ) : openable(part.source) ? (
            <button key={i} type="button" className="ask-cite" title={part.source.title} aria-label={t('ask.open_source', { n: part.number, title: part.source.title })} onClick={() => onOpenArticle(part.source)}>
              {part.number}
            </button>
          ) : (
            <span key={i} className="ask-cite" title={part.source.title}>{part.number}</span>
          ),
        )}
      </ChatMessage>
      {cited.length > 0 && !writing && (
        <ol className="ask-sources" aria-label={t('ask.sources')}>
          {cited.map((source) => (
            <li key={source.id}>
              {openable(source) ? (
                <button type="button" className="link" onClick={() => onOpenArticle(source)}>{source.title}</button>
              ) : (
                <span>{source.title}</span>
              )}
              <small>{openable(source) ? source.feed : t('ask.source_deleted', { feed: source.feed })}</small>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

export function AskView({ me, onOpenArticle, onMenu }) {
  const language = useLanguage();
  const ask = useStore(askStore);
  const { messages, running, pending, stale, error, draft } = ask;
  const [loadError, setLoadError] = useState(null);
  const input = useRef(null);
  const { log, onScroll, followNext } = useFollowedLog([messages, pending, error, loadError, running, language.loaded]);

  useEffect(() => {
    let current = true;
    loadAsk().catch((err) => {
      if (!current) return;
      updateAsk((ask) => ({ messages: ask.messages ?? [] }));
      setLoadError(err.message);
    });
    return () => {
      current = false;
    };
  }, []);

  // A question sent before a reload, or in another tab, is still being answered on the server
  const waiting = running && !pending;
  useEffect(() => {
    if (!waiting && !stale) return;
    const timer = setInterval(() => loadAsk().catch(() => {}), ASK_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, stale]);

  const clear = async () => {
    if (!confirm(t('ask.clear_confirm'))) return;
    // A question answered before this response arrives would be taken off the screen with the rest
    updateAsk({ clearing: true });
    try {
      await api.clearAsk();
      updateAsk((current) => ({ messages: [], clearing: false, error: null, changes: current.changes + 1 }));
      input.current?.focus();
    } catch (err) {
      failed(err, () => ({ clearing: false }));
    }
  };

  const usable = language.canSummarize;
  return (
    <section className="page ask">
      <PageHeader title={t('ask.title')} onMenu={onMenu}>
        {usable && messages?.length > 0 && (
          <button className="link ask-clear" disabled={blocked(ask)} onClick={clear}>
            {t('ask.clear')}
          </button>
        )}
      </PageHeader>
      {!language.loaded ? (
        <Loading />
      ) : !usable ? (
        <div className="page-body">
          <p className="dialog-error settings-note">{t('ask.no_model')}</p>
        </div>
      ) : (
        <>
          <div className="ask-log" ref={log} onScroll={onScroll} aria-live="polite">
            <div className="ask-column">
              <ChatMessage role="assistant">{t('ask.greeting')}</ChatMessage>
              {!messages && !loadError && <p className="chat-status loading"><Spinner />{t('common.loading')}</p>}
              {messages?.map((m) =>
                m.role === 'user' ? (
                  <ChatMessage key={m.id} role="user" me={me}>{m.content}</ChatMessage>
                ) : (
                  <Answer key={m.id} text={m.content} sources={m.sources} onOpenArticle={onOpenArticle} />
                ),
              )}
              {pending && <ChatMessage role="user" me={me}>{pending.question}</ChatMessage>}
              {pending?.text ? (
                <Answer text={pending.text} sources={pending.sources ?? []} writing onOpenArticle={onOpenArticle} />
              ) : (
                (pending || waiting) && (
                  <ChatMessage role="assistant" status>
                    <Spinner />
                    {waiting || (pending.sources && !pending.found) ? t('chat.answering') : pending.sources ? t('ask.reading', { n: pending.found }) : t('ask.searching')}
                  </ChatMessage>
                )
              )}
              {(error || loadError) && <p className="dialog-error" role="alert">{error || loadError}</p>}
            </div>
          </div>
          <ChatForm
            input={input}
            draft={draft}
            disabled={blocked(ask)}
            onDraft={(text) => updateAsk({ draft: text })}
            onSend={() => {
              followNext();
              setLoadError(null);
              sendAsk();
            }}
          />
        </>
      )}
    </section>
  );
}

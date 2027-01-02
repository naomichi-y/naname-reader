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
  const answered = lost && messages.some((m) => m.request_id === lost.requestId);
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
  // crypto.randomUUID is missing on a plain http address
  const requestId = `${Date.now()}-${Math.random()}`;
  updateAsk({ error: null, busy: false, lost: null, draft: '', pending: { question, text: '', sources: null, found: 0 } });
  const change = (fields) => updateAsk((ask) => ({ pending: { ...ask.pending, ...fields(ask.pending) } }));
  try {
    const saved = await api.ask(question, requestId, {
      onSources: ({ sources, found }) => change(() => ({ sources, found })),
      onText: (delta) => change((current) => ({ text: current.text + delta })),
    });
    updateAsk((ask) => ({ messages: saved, running: false, pending: null, changes: ask.changes + 1 }));
  } catch (err) {
    failed(err, ({ draft }) => ({ running: false, pending: null, lost: { question, requestId }, draft: draft || question }));
  }
}

const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
// The end of an answer still being written can be the beginning of a citation
const UNFINISHED_CITATION = /\[[\d,\s]*$/;

// Paragraphs and the items of a list, each shown with its own sources
const BLOCK_BREAK = /(\n\s*\n|\n(?=\s*(?:[•*-]|\d+[.)])\s))/;

// The model cites articles by ID. They are shown numbered from 1, in the order they are cited in the whole answer
function readAnswer(text, sources) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const numbers = new Map();
  const numbered = (source) => {
    if (!numbers.has(source)) numbers.set(source, numbers.size + 1);
    return { source, number: numbers.get(source) };
  };
  const pieces = text.split(BLOCK_BREAK);
  const blocks = [];
  for (let i = 0; i < pieces.length; i += 2) {
    const block = pieces[i];
    const parts = [];
    let end = 0;
    for (const match of block.matchAll(CITATION)) {
      const ids = match[1].split(',').map(Number);
      if (!ids.some((id) => byId.has(id))) continue;
      parts.push(block.slice(end, match.index), ...ids.map((id) => (byId.has(id) ? numbered(byId.get(id)) : `[${id}]`)));
      end = match.index + match[0].length;
    }
    parts.push(block.slice(end));
    const cited = [...new Map(parts.filter((part) => part.source).map((part) => [part.number, part])).values()].sort((a, b) => a.number - b.number);
    blocks.push({ parts, cited, apart: i > 0 && pieces[i - 1] !== '\n' });
  }
  return blocks;
}

const openable = (source) => source.available !== false;

function Citation({ source, number, onOpenArticle }) {
  if (!openable(source)) return <span className="ask-cite" title={source.title}>{number}</span>;
  return (
    <button type="button" className="ask-cite" title={source.title} aria-label={t('ask.open_source', { n: number, title: source.title })} onClick={() => onOpenArticle(source)}>
      {number}
    </button>
  );
}

function Answer({ text, sources, writing = false, onOpenArticle }) {
  const blocks = readAnswer(writing ? text.replace(UNFINISHED_CITATION, '') : text, sources);
  return (
    <ChatMessage role="assistant">
      {blocks.map(({ parts, cited, apart }, i) => (
        <div key={i} className={apart ? 'ask-block apart' : 'ask-block'}>
          {parts.map((part, k) => (typeof part === 'string' ? part : <Citation key={k} {...part} onOpenArticle={onOpenArticle} />))}
          {/* The last block can still get more citations while the answer is written */}
          {cited.length > 0 && !(writing && i === blocks.length - 1) && (
            <ul className="ask-sources" aria-label={t('ask.sources')}>
              {cited.map(({ source, number }) => (
                <li key={number}>
                  <span className="ask-cite" aria-hidden="true">{number}</span>
                  <span>
                    {openable(source) ? <button type="button" className="link ask-source-title" onClick={() => onOpenArticle(source)}>{source.title}</button> : <span className="ask-source-title">{source.title}</span>}
                    <small>{openable(source) ? source.feed : t('ask.source_deleted', { feed: source.feed })}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </ChatMessage>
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

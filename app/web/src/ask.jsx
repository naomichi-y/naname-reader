import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
const askStore = createStore({ messages: null, more: false, running: false, pending: null, clearing: false, lost: null, stale: false, busy: false, error: null, draft: '', changes: 0 });
const updateAsk = (change) => {
  const current = askStore.get();
  askStore.set({ ...current, ...(typeof change === 'function' ? change(current) : change) });
};
const blocked = ({ messages, running, pending, clearing, stale }) => !messages || running || Boolean(pending) || clearing || stale;

const sameMessage = (a, b) => a?.id === b.id && a.at === b.at;

// The server sends the last messages only. The earlier ones already on the screen stay when the two meet: otherwise some are
// missing between them, or the conversation was cleared elsewhere (its IDs are then used again, so the time is compared too)
function withEarlier(ask, { messages, more = false }) {
  const held = ask.messages ?? [];
  const meet = more ? held.findIndex((m) => sameMessage(m, messages[0])) : -1;
  const earlier = held.slice(0, Math.max(meet, 0));
  return { messages: [...earlier, ...messages], more: earlier.length ? ask.more : more };
}

async function loadAsk() {
  const { changes, lost: unanswered } = askStore.get();
  // The lost question can be further back than the page: other tabs may have asked many since
  const page = await api.askMessages({ requestId: unanswered?.requestId });
  const { running } = page;
  const ask = askStore.get();
  const { changes: latest, lost, busy, draft } = ask;
  // An answer that arrived, or a deletion, meanwhile is newer than this response
  if (latest !== changes) return;
  const answered = lost && page.answered;
  updateAsk({
    ...withEarlier(ask, page),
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
    updateAsk((ask) => ({ ...withEarlier(ask, saved), running: false, pending: null, changes: ask.changes + 1 }));
  } catch (err) {
    failed(err, ({ draft }) => ({ running: false, pending: null, lost: { question, requestId }, draft: draft || question }));
  }
}

const IDS = '\\[\\d+(?:\\s*,\\s*\\d+)*\\]';
const SAYS = '\\s+(?:also\\s+)?(?:says?|said|reports?|reported|shows?|showed|describes?|explains?|notes?|states?|argues?|mentions?|adds?|announce[sd]?)\\b';
// Each space can be matched in one way only: otherwise a long group without its end takes exponential time
const CITED = `${IDS}(?:[ \\t]?(?:[,、，;・][ \\t]?)?(?:(?:(?:and|or)(?![ \\t]?${IDS}${SAYS})|と|や|および|または)[ \\t]?)?${IDS})*`;
// One or more citations in a row, with what joins them and the parentheses around them
const CITATIONS = new RegExp(`([ \\t]?)(?:[(（](${CITED})[)）]|(${CITED}))`, 'g');
// A citation used as a word ("According to [12], …", 「詳細は[12]を参照」) leaves a hole in the sentence when it is taken out.
// The model is told not to write one, so only what is surely one counts: a title in the middle of a whole sentence is worse
const LEAD_IN = /\b(?:according to|see|both|(?:reported|described|mentioned|covered|stated|explained|announced|noted|shown) (?:in|by))\s*$/i;
const CONJUNCTION = /\b(?:and|but|while|that)\s*$/i;
const SENTENCE_START = /(?:^|[.!?。！？]\s*)$/;
const SUBJECT = new RegExp(`^(?:${SAYS}|\\s?(?:は|が|では)(?![、，]))`);
const SUBJECT_PAIR = new RegExp(`^ (?:and|or) ${IDS}${SAYS}`);
const SOURCE_PHRASE = /^\s?(?:によ(?:ると|れば)|を(?:参照|ご覧))/;
function usedAsWord(before, after) {
  const line = before.replace(/^\s*(?:[•*-]|\d+[.)])\s*/, '');
  if (LEAD_IN.test(line) || SOURCE_PHRASE.test(after)) return true;
  if (!line.trim() && /^\s*[:：]/.test(after)) return true;
  if (CONJUNCTION.test(line) && /^[\s,]*\p{Ll}/u.test(after)) return true;
  return (SENTENCE_START.test(line) || /[,、，]\s*$/.test(line)) && (SUBJECT.test(after) || SUBJECT_PAIR.test(after));
}
// The end of an answer still being written can be the beginning of a citation
const UNFINISHED_CITATION = /\[[\d,\s]*$/;

// Paragraphs and the items of a list, each shown with its own sources
const BLOCK_BREAK = /(\n\s*\n|\n(?=\s*(?:[•*-]|\d+[.)])\s))/;
const MAX_HEADING_CHARS = 60;
const LIST_ITEM = /^\s*(?:[•*-]|\d+[.)])\s/;

// The model cites articles by ID. The citations are taken out of the text, and each article is shown once, below the first block that cites it
function readAnswer(text, sources) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const pieces = text.split(BLOCK_BREAK);
  const blocks = [];
  const listed = new Set();
  for (let i = 0; i < pieces.length; i += 2) {
    const cited = new Set();
    let trimmed = false;
    const replaced = pieces[i].replace(CITATIONS, (citation, space, inParentheses, bare, at) => {
      const ids = (inParentheses ?? bare).match(/\d+/g).map(Number);
      const known = ids.filter((id) => byId.has(id));
      if (!known.length) return citation;
      known.forEach((id) => cited.add(byId.get(id)));
      const after = pieces[i].slice(at + citation.length);
      const asWord = bare && usedAsWord(pieces[i].slice(0, at), after);
      const titles = asWord ? space + [...new Set(known)].map((id) => t('ask.cited_title', { title: byId.get(id).title })).join(', ') : '';
      const shown = titles + ids.filter((id) => !byId.has(id)).map((id) => `${space}[${id}]`).join('');
      if (at === 0 && !shown) trimmed = true;
      return shown;
    });
    const item = LIST_ITEM.test(pieces[i]);
    // An item that was nothing but citations would be an empty bullet
    const empty = item && cited.size && !/[\p{L}\p{N}]/u.test(replaced.replace(LIST_ITEM, ''));
    const shown = empty ? `${replaced.trimEnd()} ${[...cited].map(({ title }) => title).join(', ')}` : trimmed ? replaced.trimStart() : replaced;
    const heading = !item && !cited.size && shown.length <= MAX_HEADING_CHARS && !/\n|[.。!！?？]\s*$|^\s*[(（「『"“'].*[.。!！?？][)）」』"”']+\s*$/.test(shown) && pieces[i + 1] === '\n';
    const first = [...cited].filter((source) => !listed.has(source));
    first.forEach((source) => listed.add(source));
    blocks.push({ text: shown, cited: first, kind: item ? 'ask-item' : heading ? 'ask-heading' : '' });
  }
  return blocks;
}

function Source({ source, onOpenArticle }) {
  const hint = `${source.title}\n${source.feed}`;
  const title = <span className="ask-source-title">{source.title}</span>;
  // The mark is outside the title, which is cut when it is long
  if (source.available === false) return <span className="ask-source" title={hint}>{title}<span className="ask-source-deleted">{t('ask.source_deleted')}</span></span>;
  return (
    <button type="button" className="ask-source" title={hint} onClick={() => onOpenArticle(source)}>
      {source.image_url && <img className="ask-source-thumb" src={source.image_url} alt="" loading="lazy" onError={(e) => e.currentTarget.remove()} />}
      {title}
    </button>
  );
}

function Answer({ text, sources, writing = false, onOpenArticle }) {
  const blocks = readAnswer(writing ? text.replace(UNFINISHED_CITATION, '') : text, sources);
  return (
    <ChatMessage role="assistant">
      {blocks.map(({ text: shown, cited, kind }, i) => (
        <div key={i} className={`ask-block ${kind}`.trim()}>
          {shown}
          {/* The last block can still get more citations while the answer is written */}
          {cited.length > 0 && !(writing && i === blocks.length - 1) && (
            <ul className="ask-sources" aria-label={t('ask.sources')}>
              {cited.map((source) => (
                <li key={source.id}>
                  <Source source={source} onOpenArticle={onOpenArticle} />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </ChatMessage>
  );
}

// Where the reader was, counted from the end, while messages are added above
let readFromEnd = null;

export function AskView({ me, onOpenArticle, onMenu }) {
  const language = useLanguage();
  const ask = useStore(askStore);
  const { messages, more, running, pending, stale, error, draft } = ask;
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

  const [earlier, setEarlier] = useState({ loading: false, error: null });
  const showEarlier = async () => {
    setEarlier({ loading: true, error: null });
    const first = messages[0];
    try {
      const page = await api.askMessages({ before: first.id });
      // Cleared in another tab, where the IDs are then used again from 1
      if (!page.messages.length || page.messages.some((m) => m.at > first.at)) await loadAsk();
      else if (sameMessage(askStore.get().messages?.[0], first)) {
        // The screen may have been left and opened again since the button was pressed
        const shown = document.querySelector('.ask-log');
        if (shown) readFromEnd = shown.scrollHeight - shown.scrollTop;
        updateAsk((current) => ({ messages: [...page.messages, ...current.messages], more: page.more }));
      }
      setEarlier({ loading: false, error: null });
    } catch (err) {
      setEarlier({ loading: false, error: err.message });
    }
  };
  // What was being read stays in place when messages are added above it
  useLayoutEffect(() => {
    if (readFromEnd !== null && log.current) log.current.scrollTop = log.current.scrollHeight - readFromEnd;
    readFromEnd = null;
  }, [messages]);

  const clear = async () => {
    if (!confirm(t('ask.clear_confirm'))) return;
    // A question answered before this response arrives would be taken off the screen with the rest
    updateAsk({ clearing: true });
    try {
      await api.clearAsk();
      updateAsk((current) => ({ messages: [], more: false, clearing: false, error: null, changes: current.changes + 1 }));
      setEarlier({ loading: false, error: null });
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
              {more ? (
                <button type="button" className="link ask-earlier" disabled={earlier.loading} onClick={showEarlier}>{t('ask.earlier')}</button>
              ) : (
                messages && <ChatMessage role="assistant">{t('ask.greeting')}</ChatMessage>
              )}
              {more && earlier.error && <p className="dialog-error" role="alert">{earlier.error}</p>}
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

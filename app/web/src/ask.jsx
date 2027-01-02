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
// Each space can be matched in one way only: otherwise a long group without its end takes exponential time
const CITED = `${IDS}(?:[ \\t]?(?:[,、，;・][ \\t]?)?(?:(?:and|or|と|や|および|または)[ \\t]?)?${IDS})*`;
// One or more citations in a row, with what joins them and the parentheses around them
const CITATIONS = new RegExp(`([ \\t]?)([(（]${CITED}[)）]|${CITED})`, 'g');
// Only a citation at the end of a statement is taken out. Any other may be a word of its sentence ("According to [12], …"),
// which cannot be told for sure: it becomes a small link, which reads well either way
const STATEMENT_END = /^(?:"|[ \t]*(?:$|[\n.,;:!?。、，．；：！？)）」』”]))/;
const LINE_END = /^[ \t]*(?:$|[\n)）」』])/;
const ALONE = /(?:^|\n)[ \t]*(?:(?:[•*-]|\d+[.)])[ \t]*)?$/;
// After these a citation begins something, or completes it
const OPENED = /(?:^|[\n(（「『“[,;:、，；：]|(?:^|[\s(（「『“])["']|\b(?:e\.g\.|i\.e\.|according to|see|via|in|on|at|for|from|by|per|of|to|with|than|as|both|and|or|but|while|that|is|are|was|were|be|includes?|see also|cf\.)|(?:^|[\n(（]|\b(?:see|in|from|by|per|to) (?:the )?)(?:article|report|source)s?|[はがを]|記事|出典)[ \t]*$/i;
const SENTENCE_END = /(?:^\s*(?:[•*-]|\d+[.)])|[.!?。．！？][)）」』”"']*)\s*$/;
function endsStatement(before, after) {
  if (/["']$/.test(before) && after[0] === before.at(-1)) return false;
  // が after a verb or an adjective is "but", and ends a clause
  if (/[ただるいすん]が$/.test(before) && /^[、，]/.test(after)) return true;
  if (ALONE.test(before) && /^[ \t]*(?:$|\n)/.test(after)) return true;
  return STATEMENT_END.test(after) && !OPENED.test(before) && (LINE_END.test(after) || !SENTENCE_END.test(before));
}
// The end of an answer still being written can be the beginning of a citation, and what a whole one is shows only with the text after it.
// Read from the end, as a regular expression tries a long row of spaces or citations again from each of its places
function withoutUnfinished(text) {
  const back = (from, chars) => {
    let i = from;
    while (i > 0 && chars.test(text[i - 1])) i--;
    return i;
  };
  let end = text.length;
  for (;;) {
    // What joins it to the citation before it is hidden too
    const joint = text.slice(Math.max(0, end - 12), end).match(/\]([ \t]?(?:[,、，;・][ \t]?)?(?:(?:and|or|と|や|および|または)[ \t]?)?)$/);
    let i = joint ? end - joint[1].length : back(end, /[ \t]/);
    const closed = text[i - 1] === ']';
    // Only the last one may lack its bracket
    if (!closed && end < text.length) break;
    i = back(closed ? i - 1 : i, /[\d,\s]/);
    if (text[i - 1] !== '[') break;
    end = i - 1;
  }
  if (end === text.length) return text;
  end = back(end, /[ \t]/);
  return text.slice(0, /[(（]/.test(text[end - 1]) ? back(end - 1, /[ \t]/) : end);
}

// Paragraphs and the items of a list, each shown with its own sources
const BLOCK_BREAK = /(\n\s*\n|\n(?=\s*(?:[•*-]|\d+[.)])\s))/;
const MAX_HEADING_CHARS = 60;
const LIST_ITEM = /^\s*(?:[•*-]|\d+[.)])\s/;

// The model cites articles by ID. The text is shown without them where they end a statement, and each article is shown once, below the first block that cites it
function readAnswer(text, sources) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const pieces = text.split(BLOCK_BREAK);
  const blocks = [];
  const listed = new Set();
  for (let i = 0; i < pieces.length; i += 2) {
    const cited = new Set();
    const parts = [];
    let end = 0;
    let leads = false;
    for (const { 0: citation, 1: space, 2: group, index } of pieces[i].matchAll(CITATIONS)) {
      const ids = group.match(/\d+/g).map(Number);
      const known = ids.filter((id) => byId.has(id));
      if (!known.length) continue;
      known.forEach((id) => cited.add(byId.get(id)));
      parts.push(pieces[i].slice(end, index));
      end = index + citation.length;
      if (endsStatement(pieces[i].slice(0, index), pieces[i].slice(end))) {
        const unknown = ids.filter((id) => !byId.has(id));
        parts.push(...unknown.map((id) => `${space}[${id}]`));
        if (unknown.length) continue;
        const before = pieces[i].slice(0, index);
        if (!before.trim()) leads = true;
        // A line that held nothing else goes with its line break
        const lineBreak = ALONE.test(before) && pieces[i].slice(end).match(/^[ \t]*\n[ \t]*/);
        if (lineBreak) {
          end += lineBreak[0].length;
          if (/\S$/.test(before)) parts.push(' ');
        }
        continue;
      }
      parts.push(space);
      for (const part of group.split(/(\[[^\]]*\])/)) parts.push(...(part.startsWith('[') ? part.match(/\d+/g).map((id) => byId.get(Number(id)) ?? `[${id}]`) : [part]));
    }
    parts.push(pieces[i].slice(end));
    for (let j = 0; leads && typeof parts[j] === 'string'; j++) {
      parts[j] = parts[j].trimStart();
      if (parts[j]) break;
    }
    const shown = parts.map((part) => (typeof part === 'string' ? part : part.title)).join('');
    const item = LIST_ITEM.test(pieces[i]);
    // An item that was nothing but citations would be an empty bullet
    if (item && cited.size && !/[\p{L}\p{N}]/u.test(shown.replace(/^\s*(?:[•*-]|\d+[.)])(?:\s|$)/, ''))) parts.push(` ${[...cited].map(({ title }) => title).join(', ')}`);
    const heading = !item && !cited.size && shown.length <= MAX_HEADING_CHARS && !/\n|[.。!！?？][」』"”']*\s*$|^\s*[(（].*[.。!！?？][)）]\s*$/.test(shown) && pieces[i + 1] === '\n';
    const first = [...cited].filter((source) => !listed.has(source));
    if (cited.size && !first.length && !shown.trim()) continue;
    first.forEach((source) => listed.add(source));
    blocks.push({ parts, cited: first, kind: item ? 'ask-item' : heading ? 'ask-heading' : '' });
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

function Citation({ source, onOpenArticle }) {
  if (source.available === false) return <span className="ask-cite" title={source.title}>{t('ask.cite')}{t('ask.source_deleted')}</span>;
  return <button type="button" className="ask-cite" title={source.title} aria-label={`${t('ask.cite')} ${source.title}`} onClick={() => onOpenArticle(source)}>{t('ask.cite')}</button>;
}

function Answer({ text, sources, writing = false, onOpenArticle }) {
  const blocks = readAnswer(writing ? withoutUnfinished(text) : text, sources);
  return (
    <ChatMessage role="assistant">
      {blocks.map(({ parts, cited, kind }, i) => (
        <div key={i} className={`ask-block ${kind}`.trim()}>
          {parts.map((part, j) => (typeof part === 'string' ? part : <Citation key={j} source={part} onOpenArticle={onOpenArticle} />))}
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

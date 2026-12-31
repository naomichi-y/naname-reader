import { Worker } from 'node:worker_threads';
import { HttpError } from './net.js';
import { t } from './i18n.js';

export const PARSE_TIMEOUT_MS = 10_000;
export const PARSE_MEMORY_MB = 512;
const MAX_WORKERS = 2;
const IDLE_MS = 60_000;

const idle = new Set();
const waiting = [];
let running = 0;

export class ParseLimitError extends HttpError {
  constructor() {
    super(422, t('fetch.parse_limit'));
  }
}

const start = () =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./parse-worker.js', import.meta.url), { execArgv: [], resourceLimits: { maxOldGenerationSizeMb: PARSE_MEMORY_MB } });
    // Without a listener, an error in an idle worker would end the server
    worker.on('error', reject);
    worker.on('exit', () => idle.delete(worker));
    worker.on('message', ({ type }) => type === 'ready' && resolve(worker));
  });

const isMemoryLimit = (err) => err.code === 'ERR_WORKER_OUT_OF_MEMORY';

function takeIdle() {
  const [worker] = idle;
  if (!worker) return null;
  idle.delete(worker);
  clearTimeout(worker.retire);
  worker.ref();
  return worker;
}

function release(worker) {
  worker.unref();
  worker.retire = setTimeout(() => {
    idle.delete(worker);
    worker.terminate();
  }, IDLE_MS);
  worker.retire.unref();
  idle.add(worker);
}

async function run(task, args, timeoutMs) {
  const worker = takeIdle() ?? (await start());
  return new Promise((resolve, reject) => {
    const finish = (reusable, settle, value) => {
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
      if (reusable) release(worker);
      else worker.terminate();
      settle(value);
    };
    const onMessage = ({ type, result, error, limit }) => {
      // node --watch sends messages of its own from the worker
      if (type !== 'done') return;
      if (error === undefined) finish(true, resolve, result);
      else finish(true, reject, limit ? new ParseLimitError() : new Error(error));
    };
    const onError = (err) => finish(false, reject, isMemoryLimit(err) ? new ParseLimitError() : err);
    const onExit = () => finish(false, reject, new ParseLimitError());
    const timer = setTimeout(() => finish(false, reject, new ParseLimitError()), timeoutMs);
    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
    worker.postMessage({ task, args });
  });
}

// Markup from outside is parsed here, never on the main thread: a crafted document can keep a parser busy for minutes or use up the memory
export async function parse(task, args, { timeoutMs = PARSE_TIMEOUT_MS } = {}) {
  if (running >= MAX_WORKERS) await new Promise((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await run(task, args, timeoutMs);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

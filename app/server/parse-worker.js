import { parentPort } from 'node:worker_threads';
import * as tasks from './parse-tasks.js';

parentPort.on('message', async ({ task, args }) => {
  try {
    parentPort.postMessage({ type: 'done', result: await tasks[task](...args) });
  } catch (err) {
    // A document nested too deep overflows the stack, which is a limit like the time and the memory
    parentPort.postMessage({ type: 'done', error: String(err?.message || err), limit: err instanceof RangeError });
  }
});
parentPort.postMessage({ type: 'ready' });

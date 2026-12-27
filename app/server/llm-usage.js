import { db } from './db.js';

const insertCall = db.prepare('INSERT INTO summary_calls (at, kind, label, model, input_tokens, output_tokens, error) VALUES (?, ?, ?, ?, ?, ?, ?)');

// Called whether the call succeeds or fails (the input is billed even when the model refuses)
export function recordCall({ kind, label = '', model, usage, error = null }) {
  try {
    const reason = error && String(error.message || error).slice(0, 300);
    insertCall.run(Date.now(), kind, String(label || '').slice(0, 200), model, usage?.input_tokens ?? 0, usage?.output_tokens ?? 0, reason);
  } catch (err) {
    console.error(err);
  }
}

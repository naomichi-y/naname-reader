import { db } from '../../server/db.js';

export const MODEL = 'global.anthropic.claude-sonnet-5-6';

const save = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');

// Nothing is chosen at first, so tests that call the LLM choose the model and the engine here
export function chooseLlm() {
  save.run('llm_model', MODEL);
  save.run('translate_engine', 'llm');
}

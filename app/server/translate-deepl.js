import { engineKey } from './settings.js';
import { TranslateError } from './translate-error.js';

// Keys of the free plan (DeepL API Free) end with ":fx" and use a different endpoint
const endpoint = (key) => `https://${key.endsWith(':fx') ? 'api-free' : 'api'}.deepl.com/v2/translate`;
const TIMEOUT_MS = 30_000;
const TARGETS = { ja: 'JA', en: 'EN-US' };

async function send(text, html, target, use) {
  const key = engineKey('deepl');
  use({ chars: [...text].length });
  const res = await fetch(endpoint(key), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `DeepL-Auth-Key ${key}` },
    body: JSON.stringify({ text: [text], target_lang: TARGETS[target], ...(html ? { tag_handling: 'html' } : {}) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    console.error('deepl translate failed:', res.status, (await res.text().catch(() => '')).slice(0, 300));
    // 456 means the contracted character limit has been reached
    throw new TranslateError(`DeepL ${res.status}`);
  }
  const translation = (await res.json())?.translations?.[0];
  if (typeof translation?.text !== 'string') throw new TranslateError('DeepL: empty response');
  return translation;
}

export const deepl = {
  maxChunkBytes: 30 * 1024,

  async title(text, target, use) {
    const translation = await send(text, false, target, use);
    return { text: translation.text, source: translation.detected_source_language?.toLowerCase() || null };
  },

  async html(chunks, target, use, model, onChunk) {
    const out = [];
    for (const chunk of chunks) {
      out.push((await send(chunk, true, target, use)).text);
      onChunk(out.length - 1, out.at(-1));
    }
    return out;
  },
};

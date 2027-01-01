import { engineKey } from './settings.js';
import { TranslateError } from './translate-error.js';

const ENDPOINT = 'https://translation.googleapis.com/language/translate/v2';
const TIMEOUT_MS = 30_000;

async function send(text, format, target, use) {
  use({ chars: [...text].length });
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    // Send the key in a header, not in the URL (URLs tend to end up in logs)
    headers: { 'content-type': 'application/json', 'x-goog-api-key': engineKey('google') },
    body: JSON.stringify({ q: [text], target, format }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    console.error('google translate failed:', res.status, (await res.text().catch(() => '')).slice(0, 300));
    throw new TranslateError(`Google Cloud Translation ${res.status}`);
  }
  const translation = (await res.json())?.data?.translations?.[0];
  if (typeof translation?.translatedText !== 'string') throw new TranslateError('Google Cloud Translation: empty response');
  return translation;
}

export const google = {
  maxChunkBytes: 20 * 1024,

  async title(text, target, use) {
    const translation = await send(text, 'text', target, use);
    return { text: translation.translatedText, source: translation.detectedSourceLanguage?.toLowerCase() || null };
  },

  async html(chunks, target, use, model, onChunk) {
    const out = [];
    for (const chunk of chunks) {
      out.push((await send(chunk, 'html', target, use)).translatedText);
      onChunk(out.length - 1, out.at(-1));
    }
    return out;
  },
};

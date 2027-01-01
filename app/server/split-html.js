import { parseHTML } from 'linkedom';

const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const KEEP_WHOLE = new Set(['PRE', 'CODE', 'TABLE', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'FIGURE']);
const SPLIT_WHEN_OVERSIZED = new Set(['TABLE', 'LI', 'BLOCKQUOTE', 'FIGURE']);
// Split elements containing a pre of this size or larger and do not send the pre to the engine (splitting for small pre elements only adds requests)
const LITERAL_PRE_MIN_BYTES = 1024;

// Parts that cannot be split yet exceed the limit are returned untranslated as the original (sending them cuts the response short and leaves the whole article untranslatable)
// cut is true when the body went on past maxChars of text or maxRequests pieces to send
// chunkBytes is the size aimed at, and maxBytes the most one paragraph may take
export function splitHtml(html, maxBytes, maxChars = Infinity, maxRequests = Infinity, chunkBytes = maxBytes) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="root">${html}</div></body></html>`);
  const root = document.getElementById('root');
  for (const el of root.querySelectorAll('pre, code')) el.setAttribute('translate', 'no');

  // Small pieces must not use up the requests of a long body
  const aim = Math.min(maxBytes, Math.max(chunkBytes, Buffer.byteLength(html) / (maxRequests / 4)));
  const pieces = [];
  let openBytes = 0;
  let sent = 0;
  let requests = 0;
  let cut = false;
  let outOfRequests = false;
  const add = (part, hasText, limit) => {
    const bytes = Buffer.byteLength(part);
    const last = pieces.at(-1);
    const fits = sent + part.length <= maxChars;
    const joins = last && 'html' in last && openBytes + bytes <= limit;
    // Whitespace, a line break or an image on its own is not sent (sending it only costs money), so it does not count either
    if (!hasText && !(fits && joins)) {
      pieces.push({ literal: part });
      return;
    }
    if (!fits || (!joins && requests >= maxRequests)) {
      cut = true;
      outOfRequests = fits;
      return;
    }
    sent += part.length;
    if (joins) {
      last.html += part;
      openBytes += bytes;
    } else {
      pieces.push({ html: part });
      requests++;
      openBytes = bytes;
    }
  };
  const hasLargePre = (el) => [...el.querySelectorAll('pre')].some((pre) => Buffer.byteLength(pre.outerHTML) >= LITERAL_PRE_MIN_BYTES);
  const hasOwnText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  const walk = (parent) => {
    // Text beside inline elements is one sentence after another, so it is not split before it has to be
    const limit = hasOwnText(parent) ? maxBytes : aim;
    for (const node of parent.childNodes) {
      if (cut) return;
      const part = node.nodeType === 1 ? node.outerHTML : node.nodeType === 3 ? escapeText(node.textContent || '') : '';
      if (!part) continue;
      if (node.nodeType === 1 && node.tagName === 'PRE') {
        pieces.push({ literal: part });
        continue;
      }
      const bytes = Buffer.byteLength(part);
      const oversized = bytes > maxBytes;
      const hasChildren = node.nodeType === 1 && node.children.length > 0;
      const divisible = hasChildren && (!KEEP_WHOLE.has(node.tagName) || (oversized && SPLIT_WHEN_OVERSIZED.has(node.tagName)));
      const large = divisible && !KEEP_WHOLE.has(node.tagName) && bytes > aim && !hasOwnText(node);
      if (divisible && (oversized || large || hasLargePre(node))) {
        const tag = node.tagName.toLowerCase();
        const shell = node.cloneNode(false).outerHTML;
        pieces.push({ literal: shell.slice(0, shell.length - `</${tag}>`.length) });
        walk(node);
        pieces.push({ literal: `</${tag}>` });
      } else if (oversized) {
        pieces.push({ literal: part });
      } else {
        add(part, Boolean(node.textContent?.trim()), limit);
      }
    }
  };
  walk(root);
  // Code blocks that are not sent also start new requests, so small pieces can still run out where large ones do not
  if (outOfRequests && aim < maxBytes) return splitHtml(html, maxBytes, maxChars, maxRequests);
  return { pieces, cut };
}

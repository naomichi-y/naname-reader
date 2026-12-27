import sanitizeHtml from 'sanitize-html';

const resolve = (value, base) => {
  if (!value) return undefined;
  try {
    return new URL(value, base || undefined).href;
  } catch {
    return undefined;
  }
};

const isHttp = (url) => /^https?:/i.test(url || '');

function resolveSrcset(value, base) {
  const candidates = [];
  let rest = String(value || '');
  for (;;) {
    rest = rest.replace(/^[\s,]+/, '');
    if (!rest) break;
    let url = /^\S+/.exec(rest)[0];
    rest = rest.slice(url.length);
    let descriptor = '';
    if (url.endsWith(',')) {
      // /,+$/ takes quadratic time on a long run of commas that is not at the end
      let end = url.length;
      while (url[end - 1] === ',') end--;
      url = url.slice(0, end);
    } else {
      descriptor = /^[^,]*/.exec(rest)[0];
      rest = rest.slice(descriptor.length);
    }
    const absolute = resolve(url, base);
    if (isHttp(absolute)) candidates.push([absolute, descriptor.trim()].filter(Boolean).join(' '));
  }
  return candidates.join(', ');
}

export function cleanHtml(html, baseUrl) {
  return sanitizeHtml(html || '', {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'figure', 'figcaption', 'picture', 'source', 'del', 'ins'],
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
      source: ['srcset', 'type', 'media'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = resolve(attribs.href, baseUrl);
        return {
          tagName,
          attribs: href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {},
        };
      },
      img: (tagName, attribs) => {
        // Some sites put the real URL in a lazy-loading attribute
        const src = resolve(attribs['data-src'] || attribs['data-original'] || attribs.src, baseUrl);
        const out = { loading: 'lazy' };
        if (src) out.src = src;
        if (attribs.alt) out.alt = attribs.alt;
        return { tagName, attribs: out };
      },
      source: (tagName, attribs) => {
        const srcset = resolveSrcset(attribs['data-srcset'] || attribs.srcset, baseUrl);
        const out = {};
        if (srcset) out.srcset = srcset;
        if (attribs.type) out.type = attribs.type;
        if (attribs.media) out.media = attribs.media;
        return { tagName, attribs: out };
      },
    },
    exclusiveFilter: (frame) => (frame.tag === 'img' && !frame.attribs.src) || (frame.tag === 'source' && !frame.attribs.srcset),
  });
}

const BLOCK_TAG = /<\/?(?:p|div|br|hr|li|ul|ol|dl|dt|dd|h[1-6]|tr|td|th|table|blockquote|pre|section|article|aside|header|footer|figure|figcaption)\b/gi;

export function toText(html) {
  return sanitizeHtml(String(html || '').replace(BLOCK_TAG, ' $&'), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const TITLE_MAX_CHARS = 1000;
const FORMATTING_PAIR = /<(b|i|em|strong|code|span|small|sub|sup|u|s|mark|cite)(?:\s[^<>]*)?>([^]*?)<\/\1\s*>/gi;

// A title is text, so <T> or <div> written in it stays. Only a pair of formatting tags, which some feeds put in a title, is taken off
export function toTitle(value) {
  let text = toText(String(value || '').slice(0, TITLE_MAX_CHARS).replace(/</g, '&lt;'));
  for (let i = 0; i < 5; i++) {
    const next = text.replace(FORMATTING_PAIR, '$2');
    if (next === text) break;
    text = next;
  }
  return text.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
}

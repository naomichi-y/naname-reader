import sanitizeHtml from 'sanitize-html';
import { MAX_URL_CHARS, TITLE_MAX_CHARS, HTML_MAX_CHARS } from './limits.js';
import { withoutHidden } from './html-tags.js';

const resolve = (value, base) => {
  if (!value || value.length > MAX_URL_CHARS) return undefined;
  try {
    const { href } = new URL(value, base && base.length <= MAX_URL_CHARS ? base : undefined);
    return href.length <= MAX_URL_CHARS ? href : undefined;
  } catch {
    return undefined;
  }
};

const LINK_SCHEMES = ['http', 'https', 'mailto'];
const isLink = (url) => LINK_SCHEMES.some((scheme) => url?.startsWith(`${scheme}:`));
const isHttp = (url) => /^https?:/i.test(url || '');

export const httpLink = (value, base) => {
  if (typeof value !== 'string') return null;
  const link = resolve(value.trim(), base);
  return isHttp(link) ? link : null;
};

// sanitize-html writes the whole srcset to the log for each descriptor it cannot read. It knows only these five spaces, not all of \s
const SRCSET_DESCRIPTOR = /^(?:[1-9]\d{0,8}w(?:[ \t\n\f\r]+[1-9]\d{0,8}h)?|\d{1,4}(?:\.\d{1,8})?x)?$/;

function resolveSrcset(value, base, keep) {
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
    descriptor = descriptor.trim();
    if (isHttp(absolute) && SRCSET_DESCRIPTOR.test(descriptor)) candidates.push([keep(absolute), descriptor].filter(Boolean).join(' '));
  }
  return candidates.join(', ');
}

// Dropped as a tag that is not allowed. exclusiveFilter copies the whole output for each tag it drops
const DROP = { tagName: 'dropped', attribs: {} };

// Throws a RangeError when the result would be longer than maxChars
export function cleanHtml(html, baseUrl, maxChars = HTML_MAX_CHARS) {
  const tooLong = () => new RangeError('The cleaned HTML is too long');
  let urlChars = 0;
  // Counted while the links are made absolute: each one gets a copy of the base, so a small document can grow until the memory runs out
  const keep = (url) => {
    urlChars += url.length;
    if (urlChars > maxChars) throw tooLong();
    return url;
  };
  const cleaned = sanitizeHtml(withoutHidden(String(html || '')), {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'figure', 'figcaption', 'picture', 'source', 'del', 'ins'],
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
      source: ['srcset', 'type', 'media'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    // The default list and iframe, whose content would otherwise be sanitized again for each one
    nonTextTags: ['script', 'style', 'textarea', 'option', 'xmp', 'iframe'],
    allowedSchemes: LINK_SCHEMES,
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = resolve(attribs.href, baseUrl);
        return {
          tagName,
          attribs: isLink(href) ? { href: keep(href), target: '_blank', rel: 'noopener noreferrer' } : {},
        };
      },
      img: (tagName, attribs) => {
        // Some sites put the real URL in a lazy-loading attribute
        const src = resolve(attribs['data-src'] || attribs['data-original'] || attribs.src, baseUrl);
        if (!isHttp(src)) return DROP;
        const out = { loading: 'lazy', src: keep(src) };
        if (attribs.alt) out.alt = attribs.alt;
        return { tagName, attribs: out };
      },
      source: (tagName, attribs) => {
        const srcset = resolveSrcset(attribs['data-srcset'] || attribs.srcset, baseUrl, keep);
        if (!srcset) return DROP;
        const out = { srcset };
        if (attribs.type) out.type = attribs.type;
        if (attribs.media) out.media = attribs.media;
        return { tagName, attribs: out };
      },
    },
  });
  if (cleaned.length > maxChars) throw tooLong();
  return cleaned;
}

export const BLOCK_NAME = '(?:p|div|br|hr|li|ul|ol|dl|dt|dd|h[1-6]|tr|td|th|table|blockquote|pre|section|article|aside|header|footer|figure|figcaption)\\b';
const BLOCK_TAG = new RegExp(`</?${BLOCK_NAME}`, 'gi');

// For HTML whose tags are already taken off
export const decodeText = (html) =>
  html
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

export const toText = (html) => decodeText(sanitizeHtml(String(html || '').replace(BLOCK_TAG, ' $&'), { allowedTags: [], allowedAttributes: {} }));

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

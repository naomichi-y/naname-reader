import sanitizeHtml from 'sanitize-html';

const resolve = (value, base) => {
  if (!value) return undefined;
  try {
    return new URL(value, base || undefined).href;
  } catch {
    return undefined;
  }
};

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
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  });
}

export function toText(html) {
  return sanitizeHtml(html || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

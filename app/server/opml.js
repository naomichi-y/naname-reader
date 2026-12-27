import { XMLParser } from 'fast-xml-parser';
import { HttpError } from './net.js';
import { t } from './i18n.js';

export function parseOpml(xml) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    htmlEntities: true,
    isArray: (name) => name === 'outline',
  });
  let doc;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new HttpError(400, t('fetch.opml.parse_error'));
  }
  const feeds = [];
  const walk = (outlines, category) => {
    for (const o of outlines || []) {
      if (o.xmlUrl) {
        feeds.push({
          url: String(o.xmlUrl),
          title: String(o.title || o.text || ''),
          siteUrl: o.htmlUrl ? String(o.htmlUrl) : null,
          category,
        });
      } else {
        walk(o.outline, String(o.title || o.text || category));
      }
    }
  };
  walk(doc?.opml?.body?.outline, '');
  if (!feeds.length) throw new HttpError(400, t('fetch.opml.empty'));
  return feeds;
}

const attr = (value) =>
  String(value ?? '')
    // Characters XML 1.0 does not allow make the whole file unreadable
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\t\n\r]/g, ' ');

export function buildOpml({ categories, feeds, title, now = new Date() }) {
  const feedLine = (feed, indent) => {
    const name = attr(feed.title || feed.url);
    const site = feed.site_url ? ` htmlUrl="${attr(feed.site_url)}"` : '';
    return `${indent}<outline type="rss" text="${name}" title="${name}" xmlUrl="${attr(feed.url)}"${site}/>`;
  };
  const lines = [];
  for (const category of categories) {
    const inside = feeds.filter((feed) => feed.category_id === category.id);
    if (!inside.length) continue;
    const name = attr(category.name);
    lines.push(`    <outline text="${name}" title="${name}">`, ...inside.map((feed) => feedLine(feed, '      ')), '    </outline>');
  }
  lines.push(...feeds.filter((feed) => feed.category_id == null).map((feed) => feedLine(feed, '    ')));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${attr(title)}</title>`,
    `    <dateCreated>${now.toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
    ...lines,
    '  </body>',
    '</opml>',
    '',
  ].join('\n');
}

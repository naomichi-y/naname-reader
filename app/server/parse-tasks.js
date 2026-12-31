// Runs in the worker of parse.js, so nothing here may import db.js (each worker would open the database and run its migrations)
import Parser from 'rss-parser';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { XMLParser } from 'fast-xml-parser';
import { cleanHtml, toText, toTitle, httpLink } from './sanitize.js';
import { splitHtml } from './split-html.js';
import { MAX_URL_CHARS, GUID_MAX_CHARS, TITLE_MAX_CHARS, AUTHOR_MAX_CHARS, CATEGORY_NAME_MAX_CHARS, HTML_MAX_CHARS } from './limits.js';

const FEED_OPTIONS = {
  customFields: {
    item: [
      ['media:thumbnail', 'mediaThumbnail'],
      ['media:content', 'mediaContent', { keepArray: true }],
      ['hatena:imageurl', 'hatenaImage'],
      ['link', 'links', { keepArray: true }],
    ],
  },
};
const MAX_ITEMS_PER_FETCH = 100;
// CDATA and comments are matched too, to be kept as they are
const EMPTY_ENTRY = /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<!--[\s\S]*?(?:-->|$)|<entry\s*(?:\/>|>(?:[^<]|<!--(?:(?!-->)[\s\S])*-->|<!\[CDATA\[(?:(?!\]\]>)[\s\S])*\]\]>|<\?(?:(?!\?>)[\s\S])*\?>)*<\/entry\s*>)/g;
const SNIPPET_CHARS = 300;

const isImageFile = (url) => /\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(url || '');

function pickImage(item, content, base) {
  const media = (item.mediaContent || []).find(
    (m) => m?.$?.medium === 'image' || /^image\//.test(m?.$?.type || '') || isImageFile(m?.$?.url),
  );
  const atomImage = (item.links || []).find((l) => l?.$?.rel === 'enclosure' && /^image\//.test(l.$.type || ''));
  const candidates = [
    item.hatenaImage,
    atomImage?.$?.href,
    item.mediaThumbnail?.$?.url,
    media?.$?.url,
    // Some feeds (Zenn) give the enclosure of an image a type that is not a media type
    /^image\//.test(item.enclosure?.type || '') || isImageFile(item.enclosure?.url) ? item.enclosure.url : null,
    /<img[^>]+src="([^"]+)"/.exec(content)?.[1]?.replace(/&amp;/g, '&'),
  ];
  for (const candidate of candidates) {
    const url = typeof candidate === 'string' ? httpLink(candidate, base) : null;
    if (url) return url;
  }
  return null;
}

// The parser passes on an element that has attributes as an object, which cannot be made a string
const firstText = (...values) => values.map((value) => (typeof value === 'string' ? value : value?._)).find((value) => typeof value === 'string' && value) ?? '';

const authorOf = (item) => {
  const author = item.creator || item.author;
  return typeof author === 'string' ? author.slice(0, AUTHOR_MAX_CHARS) : null;
};

// skip: the guids that need no work, so that their bodies are not sanitized again on every fetch. Returns null when the text is not a feed, and guidTooLong when it must not be stored
export async function feed(text, { feedUrl, siteUrl = null, skip = [] }) {
  // A new parser for each document: after some broken documents, a reused one never answers for the next
  const read = (xml) => new Parser(FEED_OPTIONS).parseString(xml);
  // The parser fails on an entry of an Atom feed that has no element in it
  const parsed = await read(text).catch(() => read(text.replace(EMPTY_ENTRY, (match) => (match.startsWith('<!') ? match : '')))).catch(() => null);
  if (!parsed) return null;
  const link = httpLink(parsed.link, feedUrl);
  const base = link || siteUrl || feedUrl;
  const skipped = new Set(skip);
  const items = [];
  let htmlChars = 0;
  for (const item of (parsed.items || []).slice(0, MAX_ITEMS_PER_FETCH)) {
    const url = httpLink(item.link, base);
    const ownId = firstText(item.guid, item.id);
    if (ownId.length > GUID_MAX_CHARS) return { guidTooLong: true };
    // A long title is no sign of a broken feed (posts without a title of their own), so it is only cut
    const fullTitle = firstText(item.title).trim();
    const titleAsGuid = fullTitle.slice(0, GUID_MAX_CHARS).trim();
    const guid = firstText(ownId, url, titleAsGuid).trim();
    // Nothing can be saved without a guid, and an empty item ("") would read methods of String as its fields
    if (!guid || skipped.has(guid)) continue;
    const content = cleanHtml(firstText(item['content:encoded'], item.content, item.summary), url || base, HTML_MAX_CHARS - htmlChars);
    htmlChars += content.length;
    const published = Date.parse(firstText(item.isoDate, item.pubDate));
    items.push({
      guid,
      // What the article can have been saved under before: its title when its URL could not be resolved, and the whole title when titles were not cut
      formerGuids: ownId ? [] : [...new Set([titleAsGuid, fullTitle])].filter((former) => former && former !== guid),
      url,
      title: toTitle(firstText(item.title)),
      author: authorOf(item),
      snippet: toText(content).slice(0, SNIPPET_CHARS),
      content,
      image: pickImage(item, content, url || base),
      published: Number.isFinite(published) ? published : null,
    });
  }
  return { title: toTitle(firstText(parsed.title)), link, items };
}

export function fullText(html, url) {
  const { document } = parseHTML(html);
  // Readability copies the base into every link, and compares the title with every heading
  for (const base of document.querySelectorAll('base')) if ((base.getAttribute('href') || '').length > MAX_URL_CHARS) base.remove();
  for (const title of document.querySelectorAll('title')) title.textContent = title.textContent.slice(0, TITLE_MAX_CHARS);
  for (const meta of document.querySelectorAll('meta[content]')) meta.setAttribute('content', meta.getAttribute('content').slice(0, TITLE_MAX_CHARS));
  const result = new Readability(document, { disableJSONLD: true }).parse();
  return result?.content ? cleanHtml(result.content, url) : '';
}

export const split = splitHtml;
export const clean = cleanHtml;
export const text = (html, maxChars) => toText(html).slice(0, maxChars);

// Returns null when the text cannot be read as XML. Entries whose URL is not http or https are left out
export function opml(xml) {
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
    return null;
  }
  const feeds = [];
  const walk = (outlines, category) => {
    for (const o of outlines || []) {
      if (o.xmlUrl) {
        const url = httpLink(o.xmlUrl);
        if (url) feeds.push({ url, title: String(o.title || o.text || '').slice(0, TITLE_MAX_CHARS), siteUrl: httpLink(o.htmlUrl), category });
      } else {
        // Copied to every feed inside
        walk(o.outline, String(o.title || o.text || category).trim().slice(0, CATEGORY_NAME_MAX_CHARS));
      }
    }
  };
  walk(doc?.opml?.body?.outline, '');
  return feeds;
}

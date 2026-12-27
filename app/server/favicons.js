import { db } from './db.js';
import { safeFetch } from './net.js';
import { tagsOf } from './html-tags.js';

const attr = (tag, name) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);

// Some sites put a data: placeholder first and the real icon after it
function httpUrl(href, baseUrl) {
  try {
    const url = new URL(String(href || '').replace(/&amp;/g, '&'), baseUrl);
    return href && /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function findIcon(html, baseUrl) {
  const links = [...tagsOf(html, 'link')]
    .map((tag) => ({ rel: (attr(tag, 'rel') || '').toLowerCase().split(/\s+/), href: httpUrl(attr(tag, 'href'), baseUrl) }))
    .filter((l) => l.href);
  const link = links.find((l) => l.rel.includes('icon')) || links.find((l) => l.rel.includes('apple-touch-icon'));
  return link ? link.href : new URL('/favicon.ico', baseUrl).href;
}

export async function iconFor(feed) {
  let page;
  try {
    page = feed.site_url || new URL(feed.url).origin;
    const res = await safeFetch(page, {
      accept: 'text/html,application/xhtml+xml',
      maxBytes: 512 * 1024,
      truncate: true,
      timeout: 10000,
    });
    return findIcon(res.text, res.url);
  } catch {
    try {
      return new URL('/favicon.ico', page).href;
    } catch {
      return null;
    }
  }
}

export async function fillMissingIcons() {
  const feeds = db.prepare('SELECT id, url, site_url FROM feeds WHERE icon_url IS NULL').all();
  const save = db.prepare('UPDATE feeds SET icon_url = ? WHERE id = ?');
  const worker = async () => {
    for (let feed = feeds.shift(); feed; feed = feeds.shift()) {
      const icon = await iconFor(feed);
      if (icon) save.run(icon, feed.id);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

import { db } from './db.js';
import { safeFetch } from './net.js';
import { tagsOf, attrOf as attr } from './html-tags.js';
import { httpLink } from './sanitize.js';

export function findIcon(html, baseUrl) {
  let touchIcon = null;
  for (const tag of tagsOf(html, 'link')) {
    const rel = (attr(tag, 'rel') || '').toLowerCase().split(/\s+/);
    const isIcon = rel.includes('icon');
    if (!isIcon && (touchIcon || !rel.includes('apple-touch-icon'))) continue;
    // Some sites put a data: placeholder first and the real icon after it
    const href = httpLink((attr(tag, 'href') || '').replace(/&amp;/g, '&'), baseUrl);
    if (href && isIcon) return href;
    touchIcon ??= href;
  }
  return touchIcon ?? new URL('/favicon.ico', baseUrl).href;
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

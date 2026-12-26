import { db } from './db.js';
import { safeFetch } from './net.js';

const attr = (tag, name) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);

export function findIcon(html, baseUrl) {
  const links = [...html.matchAll(/<link\s[^>]*>/gi)]
    .map(([tag]) => ({ rel: (attr(tag, 'rel') || '').toLowerCase().split(/\s+/), href: attr(tag, 'href') }))
    .filter((l) => l.href);
  const link = links.find((l) => l.rel.includes('icon')) || links.find((l) => l.rel.includes('apple-touch-icon'));
  return new URL(link ? link.href.replace(/&amp;/g, '&') : '/favicon.ico', baseUrl).href;
}

export async function fillMissingIcons() {
  const feeds = db.prepare('SELECT id, url, site_url FROM feeds WHERE icon_url IS NULL').all();
  const save = db.prepare('UPDATE feeds SET icon_url = ? WHERE id = ?');
  const worker = async () => {
    for (let feed = feeds.shift(); feed; feed = feeds.shift()) {
      let page;
      try {
        page = feed.site_url || new URL(feed.url).origin;
        const res = await safeFetch(page, {
          accept: 'text/html,application/xhtml+xml',
          maxBytes: 512 * 1024,
          truncate: true,
          timeout: 10000,
        });
        save.run(findIcon(res.text, res.url), feed.id);
      } catch {
        try {
          save.run(new URL('/favicon.ico', page).href, feed.id);
        } catch {}
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

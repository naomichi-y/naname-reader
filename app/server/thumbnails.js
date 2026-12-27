import { db } from './db.js';
import { safeFetch } from './net.js';
import { tagsOf } from './html-tags.js';

const MAX_PER_RUN = 500;

const attr = (tag, name) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);

export function findOgImage(html, baseUrl) {
  const found = {};
  for (const tag of tagsOf(html, 'meta')) {
    const key = (attr(tag, 'property') || attr(tag, 'name') || '').toLowerCase();
    const content = attr(tag, 'content');
    if (content && !found[key]) found[key] = content;
  }
  const value = found['og:image'] || found['og:image:url'] || found['twitter:image'] || found['twitter:image:src'];
  if (!value) return null;
  try {
    const url = new URL(value.replace(/&amp;/g, '&').trim(), baseUrl);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const save = db.prepare('UPDATE articles SET image_url = ?, image_checked_at = ? WHERE id = ?');

export async function ogImageOf(url) {
  try {
    // OGP is in <head>, so reading only the beginning is enough
    const res = await safeFetch(url, {
      accept: 'text/html,application/xhtml+xml',
      maxBytes: 512 * 1024,
      truncate: true,
      timeout: 10000,
    });
    return findOgImage(res.text, res.url);
  } catch {
    return null;
  }
}

async function fill(article) {
  const image = await ogImageOf(article.url);
  // Mark it as checked even when nothing is found, so the same article is not fetched over and over
  save.run(image, Date.now(), article.id);
}

export async function fillMissingThumbnails() {
  const queue = db
    .prepare(`
      SELECT id, url FROM articles
      WHERE image_url IS NULL AND image_checked_at IS NULL AND url IS NOT NULL
      ORDER BY published_at DESC
      LIMIT ?
    `)
    .all(MAX_PER_RUN);
  const worker = async () => {
    for (let a = queue.shift(); a; a = queue.shift()) await fill(a);
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

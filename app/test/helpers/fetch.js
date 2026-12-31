export function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof URL ? input.href : String(input);
    calls.push({ url, init });
    return (await handler(url, init)) ?? new Response('not found', { status: 404 });
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

// A test address (TEST-NET-3) that is not refused as internal network. Written as an IP, so no name resolution happens either
export const HOST = 'http://203.0.113.10';

export const rss = (title, items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${title}</title><link>${HOST}/</link>
${items
  .map(
    (item) => `<item>
  <title>${item.title}</title>
  ${item.link ? `<link>${item.link}</link>` : ''}
  ${item.guid ? `<guid>${item.guid}</guid>` : ''}
  ${item.date ? `<pubDate>${new Date(item.date).toUTCString()}</pubDate>` : ''}
  <description><![CDATA[${item.html ?? ''}]]></description>
</item>`,
  )
  .join('\n')}
</channel></rss>`;

export const atom = (title, entries) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title><link href="${HOST}/"/>
${entries
  .map(
    (entry) => `<entry>
  <title>${entry.title}</title>
  <link href="${entry.link}"/>
  <id>${entry.link}</id>
  <updated>2026-01-01T00:00:00Z</updated>
  <summary type="html">${entry.summary ?? ''}</summary>
  ${entry.enclosure ? `<link rel="enclosure" href="${entry.enclosure}" type="${entry.type ?? 'image/png'}" length="0" />` : ''}
</entry>`,
  )
  .join('\n')}
</feed>`;

export const xmlResponse = (body) => new Response(body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
export const htmlResponse = (body) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });

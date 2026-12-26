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

export const xmlResponse = (body) => new Response(body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
export const htmlResponse = (body) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });

import { lookup as dnsLookup } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Agent } from 'undici';
import { t } from './i18n.js';
import { MAX_URL_CHARS } from './limits.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 3],
]) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2001::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) blocked.addSubnet(net, prefix, 'ipv6');

const isBlocked = (address, family) => blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');

async function assertPublic(url) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, t('fetch.url.scheme_error'));
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  const addresses = family
    ? [{ address: host, family }]
    : await lookup(host, { all: true }).catch(() => {
        throw new HttpError(400, t('fetch.host_unresolved', { host }));
      });
  if (addresses.some((a) => isBlocked(a.address, a.family))) {
    throw new HttpError(400, t('fetch.address_blocked'));
  }
}

// Check the address again here at connect time, so that the DNS answer cannot be swapped for an internal address after the earlier check (assertPublic) (DNS rebinding)
export function guardedLookup(hostname, options, callback) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => isBlocked(a.address, a.family))) {
      return callback(new HttpError(400, t('fetch.address_blocked')));
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

const dispatcher = new Agent({ connect: { lookup: guardedLookup } });

// When the connect-time check refuses, fetch throws a different error with the reason in cause. Extract the original HttpError
const blockedCause = (err) => {
  for (let cause = err?.cause; cause; cause = cause.cause) {
    if (cause instanceof HttpError) return cause;
  }
  return null;
};

const USER_AGENT = 'Mozilla/5.0 (compatible; NanameReader/0.1; feed reader)';

export async function safeFetch(input, { accept = '*/*', maxBytes = 5 * 1024 * 1024, timeout = 15000, truncate = false, headers = {}, httpsOnly = false } = {}) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new HttpError(400, t('fetch.url.invalid'));
  }
  const signal = AbortSignal.timeout(timeout);

  for (let hop = 0; hop < 6; hop++) {
    if (httpsOnly && url.protocol !== 'https:') throw new HttpError(400, t('fetch.url.https_only'));
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal,
      dispatcher,
      headers: { ...headers, 'user-agent': USER_AGENT, accept },
    }).catch((err) => {
      throw blockedCause(err) ?? err;
    });

    if (res.status === 304) {
      await res.body?.cancel();
      return { url: url.href, notModified: true };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      url = new URL(res.headers.get('location'), url);
      // Relative redirects can add to the URL at every hop, and it becomes the base of every link of the page
      if (url.href.length > MAX_URL_CHARS) throw new HttpError(400, t('fetch.url.too_long'));
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw Object.assign(new Error(`HTTP ${res.status}`), { httpStatus: res.status, retryAfter: res.headers.get('retry-after') });
    }

    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > maxBytes && !truncate) throw new Error(t('fetch.response_too_large'));
      chunks.push(chunk);
      if (size > maxBytes) break;
    }
    return {
      url: url.href,
      text: decode(Buffer.concat(chunks), res.headers.get('content-type') || ''),
      contentType: res.headers.get('content-type') || '',
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
    };
  }
  throw new Error(t('fetch.too_many_redirects'));
}

function decode(buffer, contentType) {
  const head = buffer.subarray(0, 2048).toString('latin1');
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ||
    /<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1] ||
    /<meta[^>]*charset=["']?([\w-]+)/i.exec(head)?.[1] ||
    'utf-8';
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

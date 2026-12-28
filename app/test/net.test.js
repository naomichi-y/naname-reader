import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { safeFetch, guardedLookup, HttpError } from '../server/net.js';
import { stubFetch, HOST } from './helpers/fetch.js';

let stub;
afterEach(() => stub?.restore());

const rejects400 = (promise) => assert.rejects(promise, (err) => err instanceof HttpError && err.status === 400);

test('URLs other than http and https are rejected', async () => {
  stub = stubFetch(() => new Response('x'));
  await rejects400(safeFetch('ftp://example.com/file'));
  await rejects400(safeFetch('file:///etc/passwd'));
  await rejects400(safeFetch('not a URL'));
  assert.equal(stub.calls.length, 0);
});

for (const url of [
  'http://127.0.0.1/',
  'http://10.0.0.5/',
  'http://172.16.0.1/',
  'http://192.168.1.1/',
  'http://169.254.169.254/latest/meta-data/', // EC2 metadata
  'http://100.64.0.1/',
  'http://0.0.0.0/',
  'http://[::1]/',
  'http://[fd00::1]/',
  'http://[fe80::1]/',
]) {
  test(`access to the internal network is refused: ${url}`, async () => {
    stub = stubFetch(() => new Response('secret'));
    await rejects400(safeFetch(url));
    assert.equal(stub.calls.length, 0, 'no request is made at all');
  });
}

test('internal network addresses are also refused at name resolution on connect', async () => {
  // localhost resolves through the hosts file without going out to the network
  for (const options of [{ all: true }, {}]) {
    const err = await new Promise((resolve) => guardedLookup('localhost', options, resolve));
    assert.ok(err instanceof HttpError && err.status === 400);
  }
});

test('requests go through the dispatcher that checks the address on connect', async () => {
  stub = stubFetch(() => new Response('x'));
  await safeFetch(`${HOST}/page`);
  assert.equal(typeof stub.calls[0].init.dispatcher?.dispatch, 'function');
});

test('a refusal on connect is reported as a 400 error', async () => {
  stub = stubFetch(() => {
    throw new TypeError('fetch failed', { cause: new HttpError(400, 'This address cannot be accessed') });
  });
  await rejects400(safeFetch(`${HOST}/rebind`));
});

test('an external address can be fetched, returning the final URL and the body', async () => {
  stub = stubFetch(() => new Response('hello', { headers: { 'content-type': 'text/plain; charset=utf-8' } }));
  const res = await safeFetch(`${HOST}/page`);
  assert.equal(res.url, `${HOST}/page`);
  assert.equal(res.text, 'hello');
  assert.match(res.contentType, /text\/plain/);
});

test('redirects are followed manually and relative targets are resolved', async () => {
  stub = stubFetch((url) =>
    url === `${HOST}/old` ? new Response(null, { status: 301, headers: { location: '/new' } }) : new Response('moved'),
  );
  const res = await safeFetch(`${HOST}/old`);
  assert.equal(res.url, `${HOST}/new`);
  assert.equal(stub.calls[0].init.redirect, 'manual');
});

test('a redirect to the internal network is refused', async () => {
  stub = stubFetch(() => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/' } }));
  await rejects400(safeFetch(`${HOST}/redirect`));
  assert.equal(stub.calls.length, 1, 'no request is made to the redirect target');
});

test('a redirect chain is cut off after 6 requests', async () => {
  stub = stubFetch((url) => new Response(null, { status: 302, headers: { location: `${url}x` } }));
  await assert.rejects(safeFetch(`${HOST}/loop`), /Too many redirects/);
  assert.equal(stub.calls.length, 6);
});

test('an error response fails with its HTTP status code', async () => {
  stub = stubFetch(() => new Response('nope', { status: 503 }));
  await assert.rejects(safeFetch(`${HOST}/down`), /HTTP 503/);
});

test('a response over the size limit fails, or only the head is read when truncate is set', async () => {
  stub = stubFetch(() => new Response('a'.repeat(100)));
  await assert.rejects(safeFetch(`${HOST}/big`, { maxBytes: 10 }), /too large/);
  const res = await safeFetch(`${HOST}/big`, { maxBytes: 10, truncate: true });
  assert.ok(res.text.length >= 10);
});

test('charset is looked up in Content-Type, then the XML declaration, then the meta tag', async () => {
  const sjis = Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]); // the katakana word "tesuto"
  stub = stubFetch(() => new Response(sjis, { headers: { 'content-type': 'text/html; charset=Shift_JIS' } }));
  assert.equal((await safeFetch(`${HOST}/a`)).text, '\u30c6\u30b9\u30c8');
  stub.restore();

  const xml = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><t>'), sjis, Buffer.from('</t>')]);
  stub = stubFetch(() => new Response(xml));
  assert.match((await safeFetch(`${HOST}/b`)).text, /\u30c6\u30b9\u30c8/);
  stub.restore();

  const html = Buffer.concat([Buffer.from('<html><head><meta charset="shift_jis"></head><body>'), sjis]);
  stub = stubFetch(() => new Response(html, { headers: { 'content-type': 'text/html' } }));
  assert.match((await safeFetch(`${HOST}/c`)).text, /\u30c6\u30b9\u30c8/);
});

test('IPv6 ranges that carry an IPv4 address inside are refused', async () => {
  for (const host of ['64:ff9b:1::a9fe:a9fe', '2002:a9fe:a9fe::1', '2001:0:a9fe:a9fe::1']) {
    await assert.rejects(safeFetch(`http://[${host}]/`), (err) => err instanceof HttpError && err.status === 400, host);
  }
});

test('a redirect to a URL over 2,048 characters is refused', async () => {
  stub = stubFetch((url) => (url === `${HOST}/a` ? new Response(null, { status: 302, headers: { location: `/${'x'.repeat(3000)}` } }) : new Response('x')));
  await rejects400(safeFetch(`${HOST}/a`));
  assert.equal(stub.calls.length, 1, 'no request is made to the redirect target');
});

test('with httpsOnly, an http URL is refused, also as the target of a redirect', async () => {
  const https = HOST.replace('http:', 'https:');
  stub = stubFetch(() => new Response(null, { status: 302, headers: { location: `${HOST}/plain` } }));
  await rejects400(safeFetch(`${HOST}/`, { httpsOnly: true }));
  assert.equal(stub.calls.length, 0);
  await rejects400(safeFetch(`${https}/`, { httpsOnly: true }));
  assert.equal(stub.calls.length, 1);
});

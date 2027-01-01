import './helpers/env.js';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { sessionCookie } from './helpers/session.js';

delete process.env.SESSION_SECRET;

const { db } = await import('../server/db.js');
const { installAuth, currentSetupCode, resetAttempts, PASSWORD_MIN_CHARS, ICON_MAX_BYTES } = await import('../server/auth.js');

const app = new Hono();
installAuth(app);
app.get('/api/ping', (c) => c.json({ ok: true }));
app.all('*', (c) => c.text('page'));

const PASSWORD = 'correct horse battery';
const form = (fields) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://localhost' }, body: new URLSearchParams(fields) });
const cookieFrom = (res) => res.headers.getSetCookie().find((value) => value.startsWith('naname_session='))?.split(';')[0] ?? null;
const setup = (fields = {}) => app.request('/auth/setup', form({ code: currentSetupCode(), login: 'reader', password: PASSWORD, confirm: PASSWORD, ...fields }));
const login = (fields = {}, headers = {}) => {
  const init = form({ login: 'reader', password: PASSWORD, ...fields });
  return app.request('/auth/login', { ...init, headers: { ...init.headers, ...headers } });
};

beforeEach(() => resetAttempts());

const savedSecret = () => db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").get().value;

test('cookie signing secret is generated and persisted when SESSION_SECRET is not set', () => {
  const saved = db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").get().value;
  assert.ok(saved.length >= 32);
});

test('API returns 401 when not logged in, for non-GET requests as well', async () => {
  const res = await app.request('/api/ping');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'Login required');
  assert.equal((await app.request('/somewhere', { method: 'POST' })).status, 401);
});

test('opening a page when not logged in redirects to login and remembers the original location', async () => {
  const res = await app.request('/feeds/3?x=1');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), `/auth/login?next=${encodeURIComponent('/feeds/3?x=1')}`);
});

test('undefined paths under /auth/ return 404 (they pass without login, so no page HTML is served either)', async () => {
  for (const path of ['/auth/unknown', '/auth/callback']) assert.equal((await app.request(path)).status, 404, path);
});

test('every page redirects to setup while no account exists, and the API returns 401', async () => {
  const res = await app.request('/feeds/3');
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /^\/auth\/login\?next=/);
  assert.equal((await app.request('/auth/login')).headers.get('location'), '/auth/setup');
  assert.equal((await app.request('/api/ping')).status, 401);
  const page = await app.request('/auth/setup');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name="code"/);
});

test('the setup page says where the code is for both ways of starting the app', async () => {
  const html = await (await app.request('/auth/setup')).text();
  assert.match(html, /docker logs naname-reader/);
  assert.match(html, /docker compose logs app/);
});

test('setup does not register when the code printed to the log does not match, and repeated failures are throttled', async () => {
  assert.match(currentSetupCode(), /^\d{4}-\d{4}-\d{4}$/);
  const wrong = await setup({ code: '0000-0000-0000x' });
  assert.equal(wrong.status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  for (let i = 0; i < 4; i++) await setup({ code: 'x' });
  assert.equal((await setup()).status, 429);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('setup rejects a short password, a mismatched confirmation and an empty ID', async () => {
  assert.equal((await setup({ password: 'short', confirm: 'short' })).status, 400);
  assert.equal((await setup({ confirm: `${PASSWORD}x` })).status, 400);
  assert.equal((await setup({ login: '  ' })).status, 400);
  assert.equal(PASSWORD_MIN_CHARS, 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('forms posted from another site are rejected; same-site forms are accepted even when Origin is null', async () => {
  const fields = { code: 'x', login: 'reader', password: PASSWORD, confirm: PASSWORD };
  const send = (headers) => {
    const init = form(fields);
    return app.request('/auth/setup', { ...init, headers: { 'content-type': init.headers['content-type'], ...headers } });
  };
  assert.equal((await send({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })).status, 403);
  assert.equal((await send({ 'sec-fetch-site': 'same-site', origin: 'https://other.naname.test' })).status, 403);
  assert.equal((await send({ origin: 'https://evil.example' })).status, 403);
  // Referrer-Policy is no-referrer, so the browser sends Origin as null even for same-site forms
  const own = await send({ 'sec-fetch-site': 'same-origin', origin: 'null' });
  assert.equal(own.status, 403);
  assert.match(await own.text(), /The setup code is wrong/);
  resetAttempts();
});

let session;
test('registering with the correct code logs in, stores the password as a hash and closes setup', async () => {
  const res = await setup();
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/');
  session = cookieFrom(res);
  assert.ok(session);
  const user = db.prepare('SELECT login, password_hash FROM users').get();
  assert.equal(user.login, 'reader');
  assert.match(user.password_hash, /^scrypt\$32768\$8\$1\$/);
  assert.ok(!user.password_hash.includes(PASSWORD));

  assert.equal(currentSetupCode(), null);
  assert.equal((await app.request('/auth/setup')).headers.get('location'), '/auth/login');
  assert.equal((await setup({ code: 'anything', login: 'other' })).status, 303);
  assert.equal(db.prepare('SELECT login FROM users').get().login, 'reader');

  assert.equal((await app.request('/api/ping', { headers: { cookie: session } })).status, 200);
  const me = await (await app.request('/api/me', { headers: { cookie: session } })).json();
  assert.deepEqual(me, { login: 'reader', icon: null, login_required: true });
});

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WEBP = Uint8Array.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), 1, 2]);
const icon = (init = {}) => app.request('/api/account/icon', { ...init, headers: { cookie: session, ...init.headers } });
const meIcon = async () => (await (await app.request('/api/me', { headers: { cookie: session } })).json()).icon;

test('a profile icon can be saved, replaced and removed; it is served with the type found in its content, and its version changes on every save', async () => {
  assert.equal((await icon()).status, 404);

  const saved = await icon({ method: 'PUT', body: PNG, headers: { 'content-type': 'text/html' } });
  assert.equal(saved.status, 200);
  const first = (await saved.json()).icon;
  assert.equal(await meIcon(), first);
  const served = await icon();
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), PNG);

  const second = (await (await icon({ method: 'PUT', body: JPEG })).json()).icon;
  assert.ok(second > first);
  assert.equal((await icon()).headers.get('content-type'), 'image/jpeg');
  assert.equal((await icon({ method: 'PUT', body: WEBP })).status, 200);
  assert.equal((await icon()).headers.get('content-type'), 'image/webp');

  assert.deepEqual(await (await icon({ method: 'DELETE' })).json(), { icon: null });
  assert.equal(await meIcon(), null);
  assert.equal((await icon()).status, 404);
});

test('a profile icon that is not a PNG, JPEG or WebP image (such as SVG or HTML) or that is over the size limit is refused, and needs a login', async () => {
  for (const body of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '<html></html>', 'GIF89a', '']) {
    const res = await icon({ method: 'PUT', body, headers: { 'content-type': 'image/png' } });
    assert.deepEqual([res.status, (await res.json()).error], [400, 'Choose a PNG, JPEG, or WebP image.'], body);
  }
  const large = new Uint8Array(ICON_MAX_BYTES + 1);
  large.set(PNG);
  const res = await icon({ method: 'PUT', body: large });
  assert.deepEqual([res.status, (await res.json()).error], [413, 'The image is too large (up to 512 KB).']);
  assert.equal(await meIcon(), null);

  for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await app.request('/api/account/icon', { method, body: method === 'PUT' ? PNG : undefined })).status, 401, method);
});

test('login succeeds when ID and password match and returns to the original location, which must be within this site', async () => {
  const page = await app.request('/auth/login?next=%2Ffeeds%2F3');
  assert.match(await page.text(), /name="next" value="&#47;feeds&#47;3"|name="next" value="\/feeds\/3"/);
  const res = await login({ next: '/feeds/3?x=1' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/feeds/3?x=1');
  assert.ok(cookieFrom(res));
  for (const next of [
    '//evil.example/',
    'https://evil.example/',
    '/\\evil.example',
    '/auth/logout',
    // Browsers strip tabs and newlines, so each of these is interpreted as "//evil.example/"
    '/\t/evil.example/',
    '/\n/evil.example/',
    '/\r\\evil.example/',
    '/feeds/../auth/logout',
    // The host used for parsing is known from the source, and leaves "//evil.example" behind when it is written in the path
    '/.//evil.example/',
    '//next.invalid//evil.example/',
    '//next.invalid//next.invalid//evil.example/',
  ]) {
    assert.equal((await login({ next })).headers.get('location'), '/', next);
  }
});

test('a cookie with a bad signature, a tampered payload or an expired date is rejected', async () => {
  const { token_version: v } = db.prepare('SELECT token_version FROM users').get();
  const valid = sessionCookie(savedSecret(), { login: 'reader', v });
  assert.equal((await app.request('/api/ping', { headers: { cookie: valid } })).status, 200);

  const forged = sessionCookie('wrong-secret-wrong-secret-wrong-secret', { login: 'reader', v });
  assert.equal((await app.request('/api/ping', { headers: { cookie: forged } })).status, 401);

  const signature = valid.split('.')[1];
  const tampered = `naname_session=${Buffer.from(JSON.stringify({ login: 'reader', v, exp: Date.now() + 9e9 })).toString('base64url')}.${signature}`;
  assert.equal((await app.request('/api/ping', { headers: { cookie: tampered } })).status, 401);

  const expired = sessionCookie(savedSecret(), { login: 'reader', v, exp: Date.now() - 1000 });
  assert.equal((await app.request('/api/ping', { headers: { cookie: expired } })).status, 401);
});

test('logout clears the cookie and invalidates every cookie issued so far; without a valid session it invalidates nothing, and a cross-site request is refused', async () => {
  const mine = cookieFrom(await login());
  const other = cookieFrom(await login());
  const ping = async (cookie) => (await app.request('/api/ping', { headers: { cookie } })).status;
  assert.deepEqual([await ping(mine), await ping(other)], [200, 200]);

  assert.equal((await app.request('/auth/logout', { method: 'POST' })).status, 200);
  assert.equal((await app.request('/auth/logout', { method: 'POST', headers: { cookie: 'naname_session=forged.value' } })).status, 200);
  assert.equal(await ping(mine), 200);

  const crossSite = await app.request('/auth/logout', { method: 'POST', headers: { cookie: mine, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' } });
  assert.equal(crossSite.status, 403);
  assert.equal(await ping(mine), 200);

  const res = await app.request('/auth/logout', { method: 'POST', headers: { cookie: mine, 'sec-fetch-site': 'same-origin' } });
  assert.equal(res.status, 200);
  assert.match(res.headers.getSetCookie().join('\n'), /naname_session=;.*Max-Age=0/i);
  assert.deepEqual([await ping(mine), await ping(other)], [401, 401]);
  session = cookieFrom(await login());
  assert.equal(await ping(session), 200);
});

test('login fails on a wrong ID or password without saying which; after repeated failures even the correct password is throttled', async () => {
  const wrongPassword = await login({ password: 'wrong password!' });
  const wrongLogin = await login({ login: 'someone' });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongLogin.status, 401);
  assert.equal(cookieFrom(wrongPassword), null);
  const text = await wrongPassword.text();
  assert.match(text, /Wrong ID or password/);

  for (let i = 0; i < 3; i++) await login({ password: 'wrong password!' });
  assert.equal((await login()).status, 429);
  assert.equal((await login({}, { 'x-forwarded-for': '203.0.113.9' })).status, 303);
});

test('changing the password invalidates earlier cookies and gives the changing session a new cookie', async () => {
  const change = (body, cookie = session) =>
    app.request('/api/account/password', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  assert.equal((await change({ current: 'wrong password!', next: 'another long password' })).status, 403);
  assert.equal((await change({ current: PASSWORD, next: 'short' })).status, 400);

  const res = await change({ current: PASSWORD, next: 'another long password' });
  assert.equal(res.status, 200);
  const renewed = cookieFrom(res);
  assert.equal((await app.request('/api/ping', { headers: { cookie: session } })).status, 401);
  assert.equal((await app.request('/api/ping', { headers: { cookie: renewed } })).status, 200);
  assert.equal((await login()).status, 401);
  assert.equal((await login({ password: 'another long password' }, { 'x-forwarded-for': '203.0.113.10' })).status, 303);
  session = renewed;
});

test('changing the ID requires the current password; it invalidates earlier cookies and login then uses the new ID', async () => {
  const change = (body, cookie = session) =>
    app.request('/api/account/login', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  assert.equal((await change({ current: 'wrong password!', login: 'me@example.com' })).status, 403);
  assert.equal((await change({ current: 'another long password', login: '  ' })).status, 400);
  assert.equal((await change({ current: 'another long password', login: 'x'.repeat(65) })).status, 400);

  const res = await change({ current: 'another long password', login: ' me@example.com ' });
  assert.equal(res.status, 200);
  const renewed = cookieFrom(res);
  assert.equal((await app.request('/api/ping', { headers: { cookie: session } })).status, 401);
  const me = await (await app.request('/api/me', { headers: { cookie: renewed } })).json();
  assert.equal(me.login, 'me@example.com');
  resetAttempts();
  assert.equal((await login({ password: 'another long password' })).status, 401, 'the old ID no longer works');
  assert.equal((await login({ login: 'me@example.com', password: 'another long password' }, { 'x-forwarded-for': '203.0.113.11' })).status, 303);
  session = renewed;
});

test('deleting the account invalidates the cookie and allows registering again with a new setup code', async () => {
  db.exec('DELETE FROM users');
  assert.equal((await app.request('/api/ping', { headers: { cookie: session } })).status, 401);
  assert.equal(currentSetupCode(), null);
  assert.equal((await app.request('/auth/setup')).status, 200);
  assert.match(currentSetupCode(), /^\d{4}-\d{4}-\d{4}$/);
  assert.equal((await setup()).status, 303);
});

const from = (client, init) => ({ ...init, headers: { ...init.headers, 'x-forwarded-for': client } });
const resetAccount = async () => {
  db.exec('DELETE FROM users');
  await app.request('/auth/setup'); // Have a new setup code generated
};

test('an earlier cookie is rejected after deleting the account and registering again with the same ID', async () => {
  await resetAccount();
  const before = cookieFrom(await setup());
  assert.equal((await app.request('/api/ping', { headers: { cookie: before } })).status, 200);

  await resetAccount();
  const after = cookieFrom(await setup({ password: 'another long password', confirm: 'another long password' }));
  assert.equal((await app.request('/api/ping', { headers: { cookie: after } })).status, 200);
  assert.equal((await app.request('/api/ping', { headers: { cookie: before } })).status, 401);
});

test('at most 5 concurrent attempts reach verification; the rest are throttled', async () => {
  await resetAccount();
  await setup();
  resetAttempts();
  const results = await Promise.all(Array.from({ length: 20 }, () => login({ password: 'wrong password!' })));
  const count = (status) => results.filter((res) => res.status === status).length;
  assert.deepEqual([count(401), count(429)], [5, 15]);
});

test('input errors after a correct password (such as a short new password) are not counted as failures', async () => {
  await resetAccount();
  const session = cookieFrom(await setup());
  resetAttempts();
  const change = () => app.request('/api/account/password', { method: 'POST', headers: { cookie: session, 'content-type': 'application/json' }, body: JSON.stringify({ current: PASSWORD, next: 'short' }) });
  for (let i = 0; i < 7; i++) assert.equal((await change()).status, 400);
});

test('a throttled client stays throttled even when the failure records exceed the limit', async () => {
  await resetAccount();
  resetAttempts();
  const wrongCode = (client) => app.request('/auth/setup', from(client, form({ code: 'x', login: 'reader', password: PASSWORD, confirm: PASSWORD })));
  for (let i = 0; i < 5; i++) await wrongCode('203.0.113.1');
  assert.equal((await wrongCode('203.0.113.1')).status, 429);
  for (let i = 0; i < 10_001; i++) await wrongCode(`198.51.${Math.floor(i / 250)}.${i % 250}`);
  assert.equal((await wrongCode('203.0.113.1')).status, 429);
  resetAttempts();
});

test('every page, including login, is stopped with 503 when SESSION_SECRET is too short', async () => {
  process.env.SESSION_SECRET = 'too-short';
  try {
    // Environment variables are read at load time, so reload it as a separate module
    const { installAuth: installWithoutConfig } = await import('../server/auth.js?missing-config');
    const blocked = new Hono();
    installWithoutConfig(blocked);
    blocked.all('*', (c) => c.text('page'));
    for (const path of ['/', '/api/ping', '/auth/login', '/auth/setup']) {
      const res = await blocked.request(path);
      assert.equal(res.status, 503, path);
      assert.match(await res.text(), /SESSION_SECRET/);
    }
  } finally {
    delete process.env.SESSION_SECRET;
  }
});

test('the text "null" is not accepted as the setup code when another registration finishes while the body is sent', async () => {
  await resetAccount();
  let send;
  const { headers, body } = form({ code: 'null', login: 'intruder', password: PASSWORD, confirm: PASSWORD });
  const stream = new ReadableStream({
    start(controller) {
      send = () => {
        controller.enqueue(new TextEncoder().encode(String(body)));
        controller.close();
      };
    },
  });
  const request = app.request('/auth/setup', { method: 'POST', headers, body: stream, duplex: 'half' });
  assert.equal((await setup()).status, 303);
  db.exec('DELETE FROM users');
  send();
  assert.equal((await request).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('clients of one IPv6 /64 share the count of failures, and another /64 does not', async () => {
  await resetAccount();
  await setup();
  resetAttempts();
  const wrong = (address) => login({ password: 'wrong password!' }, { 'x-forwarded-for': address });
  for (let i = 1; i <= 5; i++) assert.equal((await wrong(`2001:db8:1:2::${i}`)).status, 401);
  assert.equal((await wrong('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')).status, 429);
  assert.equal((await wrong('2001:db8:1:3::1')).status, 401);
  assert.equal((await wrong('::ffff:203.0.113.1')).status, 401);
  assert.equal((await wrong('::ffff:203.0.113.2')).status, 401);
});

test('failures are forgotten 1 hour after the last wait ended', async (t) => {
  await resetAccount();
  await setup();
  resetAttempts();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const wrong = () => login({ password: 'wrong password!' });
  for (let i = 0; i < 5; i++) await wrong();
  t.mock.timers.tick(31_000);
  assert.equal((await wrong()).status, 401);
  assert.equal((await wrong()).status, 429);
  t.mock.timers.tick(62 * 60_000);
  for (let i = 0; i < 5; i++) assert.equal((await wrong()).status, 401);
  assert.equal((await wrong()).status, 429);
});

test('an old copy of the database does not tell which sessions are valid after a password change', async () => {
  await resetAccount();
  const cookie = cookieFrom(await setup());
  const version = () => db.prepare('SELECT token_version FROM users').get().token_version;
  const before = version();
  await app.request('/api/account/password', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ current: PASSWORD, next: 'another long password' }) });
  assert.ok(Math.abs(version() - before) > 1000);
});

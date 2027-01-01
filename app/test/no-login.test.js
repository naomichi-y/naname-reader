import './helpers/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { sessionCookie, TEST_USER } from './helpers/session.js';

process.env.SESSION_SECRET = 'no-login-test-session-secret-0123456789';
process.env.NO_LOGIN_HOSTS = ' localhost, Reader.Example.ts.net:3100 ,, bad host';

const { db } = await import('../server/db.js');
const { installAuth } = await import('../server/auth.js');

const app = new Hono();
installAuth(app);
app.all('/api/ping', (c) => c.json({ ok: true }));
app.all('*', (c) => c.text('page'));

const OPEN = 'http://localhost:3100';
const NAMED = 'http://reader.example.ts.net';
const CLOSED = 'http://rebound.example:3100';
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };

test('the page and the API open without login on a listed host, whatever its case and port, and before an account exists', async () => {
  for (const host of [OPEN, NAMED]) {
    assert.equal(await (await app.request(`${host}/feeds/3`)).text(), 'page', host);
    assert.equal((await app.request(`${host}/api/ping`, { method: 'POST', headers: SAME_ORIGIN })).status, 200, host);
  }
  assert.deepEqual(await (await app.request(`${OPEN}/api/me`)).json(), { login: 'Naname Reader', icon: null, login_required: false });
});

test('a host that is not listed still requires login', async () => {
  assert.equal((await app.request(`${CLOSED}/api/ping`)).status, 401);
  assert.equal((await app.request(`${CLOSED}/`)).status, 302);
  assert.equal((await app.request('http://sub.localhost/api/ping')).status, 401);
});

test('a request from another site is refused on a listed host too', async () => {
  const res = await app.request(`${OPEN}/api/ping`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(res.status, 403);
});

test('a listed localhost requires login when the request came through a proxy, and another listed name does not', async () => {
  for (const name of ['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto', 'X-Real-IP', 'Via']) {
    const headers = { [name]: 'for=203.0.113.9' };
    assert.equal((await app.request(`${OPEN}/api/ping`, { headers })).status, 401, name);
    assert.equal((await app.request(`${OPEN}/`, { headers })).status, 302, name);
    assert.equal((await app.request(`${NAMED}/api/ping`, { headers })).status, 200, name);
  }
});

test('a request that changes something without login has to say that it comes from this site', async () => {
  for (const host of [OPEN, NAMED]) {
    assert.equal((await app.request(`${host}/api/ping`, { method: 'POST' })).status, 403, host);
    assert.equal((await app.request(`${host}/api/ping`, { method: 'POST', headers: { origin: host } })).status, 200, host);
    assert.equal((await app.request(`${host}/api/ping`, { method: 'POST', headers: { origin: 'null' } })).status, 403, host);
    assert.equal((await app.request(`${host}/api/ping`)).status, 200, host);
  }
});

test('the account cannot be read or changed without login on a listed host, except for showing the icon', async () => {
  const columns = Object.keys(TEST_USER);
  db.prepare(`INSERT INTO users (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(TEST_USER));
  for (const [method, path] of [['GET', 'passkeys'], ['POST', 'passkeys/options'], ['PATCH', 'passkeys/1'], ['DELETE', 'passkeys/1'], ['POST', 'password'], ['POST', 'login'], ['PUT', 'icon'], ['DELETE', 'icon']]) {
    assert.equal((await app.request(`${OPEN}/api/account/${path}`, { method, headers: SAME_ORIGIN })).status, 401, `${method} ${path}`);
  }
  assert.equal((await app.request(`${OPEN}/api/account/icon`)).status, 404);
  assert.equal((await (await app.request(`${OPEN}/api/me`)).json()).login, TEST_USER.login);
});

test('with a session, a host that is not listed reports that login is required', async () => {
  const headers = { cookie: sessionCookie(process.env.SESSION_SECRET) };
  assert.equal((await (await app.request(`${CLOSED}/api/me`, { headers })).json()).login_required, true);
});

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
const CLOSED = 'http://rebound.example:3100';

test('the page and the API open without login on a listed host, whatever its case and port, and before an account exists', async () => {
  for (const host of [OPEN, 'http://reader.example.ts.net']) {
    assert.equal(await (await app.request(`${host}/feeds/3`)).text(), 'page', host);
    assert.equal((await app.request(`${host}/api/ping`, { method: 'POST' })).status, 200, host);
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

test('the account cannot be read or changed without login on a listed host, except for showing the icon', async () => {
  const columns = Object.keys(TEST_USER);
  db.prepare(`INSERT INTO users (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(TEST_USER));
  for (const [method, path] of [['GET', 'passkeys'], ['POST', 'passkeys/options'], ['PATCH', 'passkeys/1'], ['DELETE', 'passkeys/1'], ['POST', 'password'], ['POST', 'login'], ['PUT', 'icon'], ['DELETE', 'icon']]) {
    assert.equal((await app.request(`${OPEN}/api/account/${path}`, { method })).status, 401, `${method} ${path}`);
  }
  assert.equal((await app.request(`${OPEN}/api/account/icon`)).status, 404);
  assert.equal((await (await app.request(`${OPEN}/api/me`)).json()).login, TEST_USER.login);
});

test('with a session, a host that is not listed reports that login is required', async () => {
  const headers = { cookie: sessionCookie(process.env.SESSION_SECRET) };
  assert.equal((await (await app.request(`${CLOSED}/api/me`, { headers })).json()).login_required, true);
});

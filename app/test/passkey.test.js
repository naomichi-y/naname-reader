// In place of a device (authenticator), use a simple authenticator that creates keys and signs here
import './helpers/env.js';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { Hono } from 'hono';

delete process.env.SESSION_SECRET;
// The app does not hold its own domain as configuration; it reads it from the request host. Tests send to this host
const HOST = 'naname.test';
const ORIGIN = `https://${HOST}`;

const { db } = await import('../server/db.js');
const { installAuth, currentSetupCode, resetAttempts, MAX_PASSKEYS, PASSKEY_NAME_MAX_CHARS } = await import('../server/auth.js');

const hono = new Hono();
installAuth(hono);
hono.get('/api/ping', (c) => c.json({ ok: true }));
hono.all('*', (c) => c.text('page'));
// The proxy in front terminates HTTPS, so the app receives http requests
const app = { request: (path, init, host = HOST) => hono.request(`http://${host}${path}`, init) };

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (data) => createHash('sha256').update(data).digest();
const head = (major, n) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
const cbor = (value) => {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (value instanceof Map) return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  throw new Error('unsupported');
};
const UP = 0x01;
const UV = 0x04;
const AT = 0x40;

function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16);
  let counter = 0;
  const authData = (flags, extra = Buffer.alloc(0)) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++counter);
    return Buffer.concat([sha256('naname.test'), Buffer.from([flags]), count, extra]);
  };
  const clientData = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id: b64u(id),
    create(options, { origin = ORIGIN } = {}) {
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const length = Buffer.alloc(2);
      length.writeUInt16BE(id.length);
      const data = authData(UP | UV | AT, Buffer.concat([Buffer.alloc(16), length, id, cose]));
      return {
        id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
        response: {
          clientDataJSON: b64u(clientData('webauthn.create', options.challenge, origin)),
          attestationObject: b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))),
          transports: ['internal'],
        },
      };
    },
    get(options, { origin = ORIGIN, flags = UP | UV } = {}) {
      const data = authData(flags);
      const client = clientData('webauthn.get', options.challenge, origin);
      return {
        id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(client),
          authenticatorData: b64u(data),
          signature: b64u(sign('sha256', Buffer.concat([data, sha256(client)]), privateKey)),
        },
      };
    },
  };
}

const PASSWORD = 'correct horse battery';
const cookieOf = (res, name) => res.headers.getSetCookie().find((value) => value.startsWith(`${name}=`))?.split(';')[0] ?? null;
const json = (body, cookies = [], headers = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', cookie: cookies.filter(Boolean).join('; '), ...headers },
  body: JSON.stringify(body),
});
let session;
async function setupAccount() {
  db.exec('DELETE FROM users');
  await app.request('/auth/setup');
  const res = await app.request('/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin' },
    body: new URLSearchParams({ code: currentSetupCode(), login: 'reader', password: PASSWORD, confirm: PASSWORD }),
  });
  session = cookieOf(res, 'naname_session');
}
async function registerOptions(current = PASSWORD) {
  const res = await app.request('/api/account/passkeys/options', json({ current }, [session]));
  return { res, challenge: cookieOf(res, 'naname_webauthn'), options: res.ok ? await res.json() : null };
}
async function register(device, name = 'Test device') {
  const { options, challenge } = await registerOptions();
  return app.request('/api/account/passkeys', json({ name, response: device.create(options) }, [session, challenge]));
}
async function loginOptions() {
  const res = await app.request('/auth/passkey/options', json({}));
  return { res, challenge: cookieOf(res, 'naname_webauthn'), options: res.ok ? await res.json() : null };
}
const finishLogin = (response, challenge, body = {}) => app.request('/auth/passkey', json({ response, ...body }, [challenge]));

await setupAccount();
beforeEach(() => resetAttempts());

test('while no passkey exists, the login page shows no button and passkey login cannot be started', async () => {
  const page = await (await app.request('/auth/login')).text();
  assert.doesNotMatch(page, /passkey/);
  assert.equal((await loginOptions()).res.status, 400);
  assert.deepEqual(await (await app.request('/api/account/passkeys', { headers: { cookie: session } })).json(), { passkeys: [], max: MAX_PASSKEYS });
});

test('passkey registration and management require login', async () => {
  assert.equal((await app.request('/api/account/passkeys')).status, 401);
  assert.equal((await app.request('/api/account/passkeys/options', json({ current: PASSWORD }))).status, 401);
  assert.equal((await app.request('/api/account/passkeys/1', { method: 'DELETE' })).status, 401);
});

const device = authenticator();

test('registration requires the current password; no challenge is issued when it is wrong', async () => {
  const { res, challenge } = await registerOptions('wrong password');
  assert.equal(res.status, 403);
  assert.equal(challenge, null);
});

test('registration options are bound to the domain of this site and require on-device storage and user verification', async () => {
  const { res, options } = await registerOptions();
  assert.equal(res.status, 200);
  assert.equal(options.rp.id, 'naname.test');
  assert.equal(options.user.name, 'reader');
  assert.equal(options.authenticatorSelection.residentKey, 'required');
  assert.equal(options.authenticatorSelection.userVerification, 'required');
});

test('verifies the device response and stores the public key; sending the same response again does not register', async () => {
  const { options, challenge } = await registerOptions();
  const response = device.create(options);
  const res = await app.request('/api/account/passkeys', json({ name: '  Work PC  ', response }, [session, challenge]));
  assert.equal(res.status, 201);
  const { passkeys } = await res.json();
  assert.equal(passkeys.length, 1);
  assert.equal(passkeys[0].name, 'Work PC');
  assert.equal(passkeys[0].last_used_at, null);
  assert.equal(passkeys[0].credential_id, undefined, 'key IDs and public keys are not returned to the UI');
  assert.equal(db.prepare('SELECT credential_id FROM passkeys').get().credential_id, device.id);

  const replay = await app.request('/api/account/passkeys', json({ name: 'x', response }, [session, challenge]));
  assert.equal(replay.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 1);
});

test('a response created on another site or with a mismatched challenge is not registered', async () => {
  const other = authenticator();
  const first = await registerOptions();
  const wrongOrigin = await app.request('/api/account/passkeys', json({ name: 'x', response: other.create(first.options, { origin: 'https://evil.example' }) }, [session, first.challenge]));
  assert.equal(wrongOrigin.status, 400);

  const second = await registerOptions();
  const wrongChallenge = await app.request('/api/account/passkeys', json({ name: 'x', response: other.create({ challenge: 'AAAA' }) }, [session, second.challenge]));
  assert.equal(wrongChallenge.status, 400);
  const login = await loginOptions();
  const reused = await app.request('/api/account/passkeys', json({ name: 'x', response: other.create(login.options) }, [session, login.challenge]));
  assert.equal(reused.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 1);
});

test('the same device is not registered twice; registered keys are passed to the device in the options', async () => {
  const { options, challenge } = await registerOptions();
  assert.deepEqual(options.excludeCredentials.map((c) => c.id), [device.id]);
  const res = await app.request('/api/account/passkeys', json({ name: 'x', response: device.create(options) }, [session, challenge]));
  assert.equal(res.status, 409);
});

test('the login page shows the button and script once a passkey is registered', async () => {
  const page = await (await app.request('/auth/login?next=/feeds/3')).text();
  assert.match(page, /id="passkey" data-next="\/feeds\/3"/);
  assert.match(page, /<script src="\/auth\/passkey\.js" defer>/);
  const script = await app.request('/auth/passkey.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /^text\/javascript/);
});

test('login succeeds when the passkey signature matches and returns to the original location, recording the time used and the signature count', async () => {
  const { res, options, challenge } = await loginOptions();
  assert.equal(res.status, 200);
  assert.equal(options.rpId, 'naname.test');
  assert.equal(options.userVerification, 'required');
  const done = await finishLogin(device.get(options), challenge, { next: '/feeds/3' });
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), { ok: true, next: '/feeds/3' });
  const cookie = cookieOf(done, 'naname_session');
  assert.equal((await app.request('/api/ping', { headers: { cookie } })).status, 200);
  const row = db.prepare('SELECT counter, last_used_at FROM passkeys').get();
  assert.ok(row.counter > 0);
  assert.ok(row.last_used_at > 0);

  const outside = await loginOptions();
  const elsewhere = await finishLogin(device.get(outside.options), outside.challenge, { next: 'https://evil.example/' });
  assert.equal((await elsewhere.json()).next, '/');
});

test('sending the same signature again does not log in', async () => {
  const { options, challenge } = await loginOptions();
  const response = device.get(options);
  assert.equal((await finishLogin(response, challenge)).status, 200);
  const replay = await finishLogin(response, challenge);
  assert.equal(replay.status, 401);
  assert.equal(cookieOf(replay, 'naname_session'), null);
});

test('login fails for a signature without user verification, one made on another site, an unregistered key, or no challenge', async () => {
  const attempt = async (make, withChallenge = true) => {
    resetAttempts();
    const { options, challenge } = await loginOptions();
    const res = await finishLogin(make(options), withChallenge ? challenge : null);
    assert.equal(cookieOf(res, 'naname_session'), null);
    return res.status;
  };
  assert.equal(await attempt((options) => device.get(options, { flags: UP })), 401);
  assert.equal(await attempt((options) => device.get(options, { origin: 'https://evil.example' })), 401);
  assert.equal(await attempt((options) => authenticator().get(options)), 401);
  assert.equal(await attempt((options) => device.get(options), false), 401);
  assert.equal(await attempt(() => ({})), 401);
});

test('a login with an unknown key does not use up the challenge, so such attempts leave nothing in memory', async () => {
  const { options, challenge } = await loginOptions();
  assert.equal((await finishLogin(authenticator().get(options), challenge)).status, 401);
  assert.equal((await finishLogin(device.get(options), challenge)).status, 200);
});

test('submissions from another site are rejected', async () => {
  const cross = { 'sec-fetch-site': 'cross-site' };
  assert.equal((await app.request('/auth/passkey/options', json({}, [], cross))).status, 403);
  const { options, challenge } = await loginOptions();
  assert.equal((await app.request('/auth/passkey', json({ response: device.get(options) }, [challenge], cross))).status, 403);
});

test('a passkey logs in also while the client has to wait after failures, and neither a failed nor a successful passkey login changes the wait for the password', async () => {
  for (let i = 0; i < 6; i++) {
    const { options, challenge } = await loginOptions();
    assert.equal((await finishLogin(authenticator().get(options), challenge)).status, 401);
  }
  assert.equal((await registerOptions('wrong password!')).res.status, 403);
  for (let i = 0; i < 4; i++) await registerOptions('wrong password!');
  assert.equal((await registerOptions()).res.status, 429);
  const { options, challenge } = await loginOptions();
  assert.equal((await finishLogin(device.get(options), challenge)).status, 200);
  assert.equal((await registerOptions()).res.status, 429);
});

test(`at most ${MAX_PASSKEYS} passkeys; registration cannot be started once the limit is reached`, async () => {
  const insert = db.prepare("INSERT INTO passkeys (credential_id, public_key, name, created_at) VALUES (?, x'00', 'x', 0)");
  for (let i = 1; i < MAX_PASSKEYS; i++) insert.run(`filler-${i}`);
  const { res, challenge } = await registerOptions();
  assert.equal(res.status, 400);
  assert.equal(challenge, null);
  db.exec("DELETE FROM passkeys WHERE credential_id LIKE 'filler-%'");
});

test('renaming a passkey changes only its name; an empty name is refused and a long one is cut at the limit', async () => {
  const before = db.prepare('SELECT * FROM passkeys').get();
  const rename = (id, body) =>
    app.request(`/api/account/passkeys/${id}`, { method: 'PATCH', headers: { cookie: session, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await app.request(`/api/account/passkeys/${before.id}`, { method: 'PATCH' })).status, 401);
  assert.equal((await rename(9999, { name: 'Phone' })).status, 404);
  assert.equal((await rename(before.id, { name: '   ' })).status, 400);
  assert.equal((await rename(before.id, {})).status, 400);
  assert.equal(db.prepare('SELECT name FROM passkeys WHERE id = ?').get(before.id).name, before.name);

  const res = await rename(before.id, { name: '  Phone  ' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).passkeys[0].name, 'Phone');
  await rename(before.id, { name: 'x'.repeat(PASSKEY_NAME_MAX_CHARS + 10) });
  const after = db.prepare('SELECT * FROM passkeys WHERE id = ?').get(before.id);
  assert.equal(after.name, 'x'.repeat(PASSKEY_NAME_MAX_CHARS));
  assert.deepEqual({ ...after, name: before.name }, { ...before });
});

const removePasskey = (id, current = PASSWORD) => app.request(`/api/account/passkeys/${id}`, { ...json({ current }, [session]), method: 'DELETE' });

test('deleting a passkey requires the current password; without it the key stays and no session ends', async () => {
  const { id } = db.prepare('SELECT id FROM passkeys').get();
  assert.equal((await removePasskey(id, 'wrong password')).status, 403);
  assert.equal((await app.request(`/api/account/passkeys/${id}`, { method: 'DELETE', headers: { cookie: session } })).status, 403);
  resetAttempts();
  const { passkeys } = await (await app.request('/api/account/passkeys', { headers: { cookie: session } })).json();
  assert.deepEqual(passkeys.map((passkey) => passkey.id), [id]);
});

test('changing the password reports how many passkeys still work', async () => {
  const change = (current, next) => app.request('/api/account/password', json({ current, next }, [session]));
  const res = await change(PASSWORD, 'the new long password');
  assert.deepEqual(await res.json(), { ok: true, passkeys: 1 });
  session = cookieOf(res, 'naname_session');
  session = cookieOf(await change('the new long password', PASSWORD), 'naname_session');
});

test('when the other sessions cannot be ended, the password, the ID and the passkey stay as they were', async () => {
  const state = () => ({ ...db.prepare('SELECT login, password_hash, token_version, (SELECT COUNT(*) FROM passkeys) AS passkeys FROM users').get() });
  const before = state();
  const { id } = db.prepare('SELECT id FROM passkeys').get();
  db.exec("CREATE TEMP TRIGGER disk_full BEFORE UPDATE OF token_version ON users BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try {
    assert.equal((await app.request('/api/account/password', json({ current: PASSWORD, next: 'the new long password' }, [session]))).status, 500);
    assert.equal((await app.request('/api/account/login', json({ current: PASSWORD, login: 'other' }, [session]))).status, 500);
    assert.equal((await removePasskey(id)).status, 500);
  } finally {
    db.exec('DROP TRIGGER disk_full');
  }
  assert.deepEqual(state(), before);
});

test('deleting a passkey stops login with that key and ends every session except the one that deleted it', async () => {
  const { id } = db.prepare('SELECT id FROM passkeys').get();
  assert.equal((await removePasskey(9999)).status, 404);
  const res = await removePasskey(id);
  assert.deepEqual((await res.json()).passkeys, []);
  const renewed = cookieOf(res, 'naname_session');
  const list = (cookie) => app.request('/api/account/passkeys', { headers: { cookie } });
  assert.equal((await list(session)).status, 401);
  assert.equal((await list(renewed)).status, 200);
  session = renewed;
  assert.equal((await loginOptions()).res.status, 400);
});

test('passkeys of the previous account are not carried over when the account is registered again', async () => {
  assert.equal((await register(device)).status, 201);
  await setupAccount();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 0);
  assert.doesNotMatch(await (await app.request('/auth/login')).text(), /passkey/);
});

test('when the passkeys of the previous account cannot be deleted, the new account is not created', async () => {
  db.exec("INSERT INTO passkeys (credential_id, public_key, name, created_at) VALUES ('left-over', x'00', 'Left over', 0)");
  db.exec("CREATE TEMP TRIGGER disk_full BEFORE DELETE ON passkeys BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try {
    await setupAccount();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  } finally {
    db.exec('DROP TRIGGER disk_full');
  }
  await setupAccount();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 0);
});

test('a passkey works only on the domain where it was registered; on another host no button is shown and login cannot be started', async () => {
  assert.equal((await register(device)).status, 201);
  assert.equal(db.prepare('SELECT origin FROM passkeys').get().origin, ORIGIN);
  assert.match(await (await app.request('/auth/login')).text(), /id="passkey"/);
  assert.doesNotMatch(await (await app.request('/auth/login', undefined, 'other.example')).text(), /passkey/);
  assert.equal((await app.request('/auth/passkey/options', json({}), 'other.example')).status, 400);
});

test('a request with a spoofed host does not pass with a signature for the registered domain, nor with one for another domain', async () => {
  const { options, challenge } = await loginOptions();
  const elsewhere = authenticator();
  const forged = device.get(options, { origin: 'https://other.example' });
  assert.equal((await finishLogin(forged, challenge)).status, 401);
  assert.equal((await finishLogin(elsewhere.get(options), challenge)).status, 401);
});

test('a signature from an http origin is accepted only on localhost', async () => {
  resetAttempts();
  const { options, challenge } = await loginOptions();
  assert.equal((await finishLogin(device.get(options, { origin: `http://${HOST}` }), challenge)).status, 401);
});

test('a key registered before origins were remembered remembers the origin of its first successful login', async () => {
  resetAttempts();
  db.exec('UPDATE passkeys SET origin = NULL');
  const { options, challenge } = await loginOptions();
  assert.equal((await finishLogin(device.get(options), challenge)).status, 200);
  assert.equal(db.prepare('SELECT origin FROM passkeys').get().origin, ORIGIN);
});

// A request whose body is sent only when send() is called
function held(path, body, cookies, method = 'POST') {
  let send;
  const stream = new ReadableStream({
    start(controller) {
      send = () => {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
        controller.close();
      };
    },
  });
  const init = json({}, cookies);
  return { response: app.request(path, { ...init, method, body: stream, duplex: 'half' }), send };
}

test('a registration held open while the account is reset does not add its key to the new account', async () => {
  await setupAccount();
  const { options, challenge } = await registerOptions();
  const request = held('/api/account/passkeys', { name: 'Old', response: authenticator().create(options) }, [session, challenge]);
  await setupAccount();
  request.send();
  assert.equal((await request.response).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 0);
});

test('a password change held open while the password is changed elsewhere is refused', async () => {
  await setupAccount();
  const request = held('/api/account/password', { current: PASSWORD, next: 'password of the intruder' }, [session]);
  const changed = await app.request('/api/account/password', json({ current: PASSWORD, next: 'the new long password' }, [session]));
  assert.equal(changed.status, 200);
  const hash = db.prepare('SELECT password_hash FROM users').get().password_hash;
  request.send();
  assert.equal((await request.response).status, 401);
  assert.equal(db.prepare('SELECT password_hash FROM users').get().password_hash, hash);
});

test('a body of null is refused as a failed passkey login', async () => {
  await setupAccount();
  assert.equal((await app.request('/auth/passkey', json(null))).status, 401);
});

test('any API request held open while the session ends is refused before it does anything', async () => {
  let ran = 0;
  const other = new Hono();
  installAuth(other);
  other.post('/api/act', async (c) => {
    ran++;
    return c.json(await c.req.json());
  });
  await setupAccount();
  let release;
  const stream = new ReadableStream({
    start: (controller) => (release = () => { controller.enqueue(new TextEncoder().encode('{"a":1}')); controller.close(); }),
  });
  const send = (body) => other.request(`http://${HOST}/api/act`, { ...json({}, [session]), body, duplex: 'half' });
  assert.deepEqual(await (await send('{"a":1}')).json(), { a: 1 });
  const open = send(stream);
  await app.request('/api/account/password', json({ current: PASSWORD, next: 'the new long password' }, [session]));
  release();
  assert.equal((await open).status, 401);
  assert.equal(ran, 1);
});

test('an icon or a passkey name held open while the password is changed is refused', async () => {
  for (const [method, path] of [['PUT', '/api/account/icon'], ['PATCH', '/api/account/passkeys/1']]) {
    await setupAccount();
    const request = held(path, { name: 'x' }, [session], method);
    await app.request('/api/account/password', json({ current: PASSWORD, next: 'the new long password' }, [session]));
    request.send();
    assert.equal((await request.response).status, 401, path);
  }
});

test('a login whose key is deleted during the check is refused, even when a new key has taken over its row number', async () => {
  await setupAccount();
  const old = authenticator();
  await register(old);
  const { id } = db.prepare('SELECT id FROM passkeys').get();
  const { options, challenge } = await loginOptions();
  const { subtle } = globalThis.crypto;
  const verify = subtle.verify;
  let replaced = false;
  subtle.verify = function (...args) {
    db.exec('DELETE FROM passkeys');
    db.prepare("INSERT INTO passkeys (id, credential_id, public_key, name, created_at) VALUES (?, 'new', x'00', 'New', 1)").run(id);
    replaced = true;
    return verify.apply(this, args);
  };
  try {
    const res = await finishLogin(old.get(options), challenge);
    assert.ok(replaced);
    assert.equal(res.status, 401);
    assert.equal(cookieOf(res, 'naname_session'), null);
    assert.equal(db.prepare('SELECT last_used_at FROM passkeys').get().last_used_at, null);
  } finally {
    delete subtle.verify;
    db.exec('DELETE FROM passkeys');
  }
});

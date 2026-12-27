// The public domain is not kept in the settings. Anything that needs the domain (passkeys, origin checks) reads it from the destination (Host) of the incoming request
import { createHmac, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { db } from './db.js';
import { t } from './i18n.js';
import { getDisplayLanguage, getTheme } from './settings.js';

const env = (name) => (process.env[name] || '').trim();

const secret = (() => {
  if (env('SESSION_SECRET')) return env('SESSION_SECRET');
  const saved = db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").get()?.value;
  if (saved) return saved;
  const created = randomBytes(48).toString('base64url');
  db.prepare("INSERT INTO settings (key, value) VALUES ('session_secret', ?)").run(created);
  return created;
})();

const missing = [secret.length < 32 && t('auth.env.session_secret')].filter(Boolean);

const SESSION_COOKIE = 'naname_session';
const SESSION_DAYS = 30;
const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' };

const sign = (value) => createHmac('sha256', secret).update(value).digest('base64url');
const pack = (data) => {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${sign(body)}`;
};
const unpack = (token) => {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
};

// To avoid redirecting to an external site, parse with the same rules as browsers (strip tabs and newlines, treat \ as /) and check the destination
const NEXT_BASE = 'https://next.invalid';
const safeNext = (value) => {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/';
  let url;
  try {
    url = new URL(value, NEXT_BASE);
  } catch {
    return '/';
  }
  if (url.origin !== NEXT_BASE || url.pathname.startsWith('//') || url.pathname.startsWith('/auth/')) return '/';
  return url.pathname + url.search + url.hash;
};

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

const COLOR_SCHEMES = { system: 'light dark', light: 'light', dark: 'dark', violet: 'light', sky: 'light', midnight: 'dark' };

// The app's CSS cannot be read without logging in, so only what is needed is written here (when changing colors, update both web/src/styles.css and here)
const DARK_COLORS = '--bg:#17191c;--panel:#1e2125;--border:#2e3238;--text:#e6e8eb;--muted:#98a1ad;--accent:#6cc48d;--error:#f2b8b5';
const PAGE_STYLE = `:root{--bg:#fff;--panel:#f6f7f8;--border:#e3e5e8;--text:#1d2125;--muted:#6b7480;--accent:#2b7a4b;--error:#b3261e;color-scheme:light dark}
:root[data-theme="light"]{color-scheme:light}
:root[data-theme="dark"]{color-scheme:dark;${DARK_COLORS}}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK_COLORS}}}
:root[data-theme="violet"]{color-scheme:light;--bg:#fff;--panel:#f6f5fa;--border:#e2dfec;--text:#1f1d2b;--muted:#6a6680;--accent:#6a3fc0;--error:#b3261e}
:root[data-theme="sky"]{color-scheme:light;--bg:#fff;--panel:#f3f6fa;--border:#dde3ec;--text:#1a2230;--muted:#64708a;--accent:#2563b8;--error:#b3261e}
:root[data-theme="midnight"]{color-scheme:dark;--bg:#131a26;--panel:#19212f;--border:#2a3547;--text:#e3e8f0;--muted:#93a0b5;--accent:#7aa7f0;--error:#f2b8b5}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:10vh 16px 32px;background:var(--panel);color:var(--text);font:14px/1.6 system-ui,-apple-system,'Hiragino Sans','Noto Sans JP',sans-serif}
.brand{display:flex;align-items:center;gap:8px;margin-bottom:20px}
.brand svg{width:30px;height:30px;fill:var(--accent)}
.brand span{font-size:22px;letter-spacing:-0.01em}
.brand strong{font-weight:700;color:var(--accent)}
main{width:100%;max-width:380px;padding:24px 28px 28px;background:var(--bg);border:1px solid var(--border);border-radius:10px}
h1{margin:0 0 12px;font-size:17px;font-weight:600}
p{margin:0 0 12px}
form{display:flex;flex-direction:column}
label{margin:12px 0 4px;font-size:13px;color:var(--muted)}
input{width:100%;padding:7px 10px;font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:6px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
button{width:100%;margin-top:20px;padding:8px 12px;font:inherit;font-weight:600;cursor:pointer;color:var(--bg);background:var(--accent);border:1px solid var(--accent);border-radius:6px}
button.secondary{margin-top:0;color:var(--text);background:none;border-color:var(--border)}
button:disabled{cursor:default;opacity:.5}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
.error{color:var(--error);font-size:13px}
.note{margin:4px 0 0;font-size:12px;color:var(--muted)}
.or{display:flex;align-items:center;gap:12px;margin:20px 0 16px;font-size:12px;color:var(--muted)}
.or::before,.or::after{content:"";flex:1;border-top:1px solid var(--border)}
main>:last-child{margin-bottom:0}`;
const BRAND = `<div class="brand"><svg viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(8 0) skewX(-14)"><rect x="8" y="8" width="6" height="48" rx="3"/><rect x="20" y="10" width="36" height="11" rx="4"/><rect x="20" y="26.5" width="28" height="11" rx="4" opacity="0.5"/><rect x="20" y="43" width="18" height="11" rx="4" opacity="0.28"/></g></svg><span>Naname <strong>Reader</strong></span></div>`;

const page = (c, status, title, message, link, body = '') =>
  c.html(
    `<!doctype html><html lang="${getDisplayLanguage()}" data-theme="${getTheme()}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${COLOR_SCHEMES[getTheme()]}">
<title>${title} - Naname Reader</title>
<style>${PAGE_STYLE}</style>
<body>${BRAND}<main>
<h1>${title}</h1>${message ? `<p>${message}</p>` : ''}${body}${link ? `<p><a href="${link.href}">${link.text}</a></p>` : ''}</main></body></html>`,
    status,
  );

const SESSION_MS = () => SESSION_DAYS * 86400000;
export const LOGIN_MAX_CHARS = 64;
export const PASSWORD_MIN_CHARS = 10;
// Keep overly long passwords from making the hash computation expensive
const PASSWORD_MAX_CHARS = 200;

export const ICON_MAX_BYTES = 512 * 1024;
const startsWith = (bytes, signature, offset = 0) => signature.every((byte, i) => bytes[offset + i] === byte);
// Decided from the content, never from what the browser says: the file is served back from this site, so an SVG or HTML must not get through
const iconTypeOf = (bytes) => {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
};
const iconVersion = () => db.prepare('SELECT icon_updated_at FROM users WHERE id = 1').get()?.icon_updated_at ?? null;

const getUser = () => db.prepare('SELECT login, password_hash, token_version FROM users WHERE id = 1').get() ?? null;

const scrypt = promisify(scryptCallback);
const SCRYPT = { N: 2 ** 15, r: 8, p: 1 };
const SCRYPT_KEY_BYTES = 64;
const derive = (password, salt, { N, r, p }, length) => scrypt(password.normalize('NFKC'), salt, length, { N, r, p, maxmem: 256 * N * r });
async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SCRYPT, SCRYPT_KEY_BYTES);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}
async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, key] = String(stored).split('$');
  if (scheme !== 'scrypt' || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const given = await derive(String(password).slice(0, PASSWORD_MAX_CHARS), Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) }, expected.length);
  return timingSafeEqual(expected, given);
}
// Compare strings, even of different lengths, in a way that does not reveal their contents through timing
const sameText = (a, b) => {
  const digest = (value) => createHmac('sha256', secret).update(String(value)).digest();
  return timingSafeEqual(digest(a), digest(b));
};

const FREE_ATTEMPTS = 5;
const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 15 * 60_000;
const attempts = new Map();
// The client address added by the reverse proxy in front (use the last value; the proxy drops or shifts forward any values written by the sender)
const clientOf = (c) => (c.req.header('x-forwarded-for') || '').split(',').pop().trim() || 'unknown';
const MAX_TRACKED_CLIENTS = 10_000;
const waitFor = (client) => Math.max(0, (attempts.get(client)?.until ?? 0) - Date.now());
function failed(client) {
  const fails = (attempts.get(client)?.fails ?? 0) + 1;
  const wait = fails < FREE_ATTEMPTS ? 0 : Math.min(FIRST_WAIT_MS * 2 ** (fails - FREE_ATTEMPTS), MAX_WAIT_MS);
  attempts.delete(client); // Re-insert to move it to the end of the oldest-first order
  attempts.set(client, { fails, until: Date.now() + wait });
  // Over the limit, discard the ones not being made to wait, oldest first (clearing everything would also lift the limits on clients being made to wait)
  if (attempts.size > MAX_TRACKED_CLIENTS) {
    const now = Date.now();
    for (const [key, entry] of attempts) {
      if (attempts.size <= MAX_TRACKED_CLIENTS) break;
      if (entry.until <= now && key !== client) attempts.delete(key);
    }
    while (attempts.size > MAX_TRACKED_CLIENTS) attempts.delete(attempts.keys().next().value);
  }
}
// Count one attempt before verifying (counting afterwards would let every concurrent request reach verification). If it matches, the caller clears the record
function beginAttempt(client) {
  const wait = waitFor(client);
  if (!wait) failed(client);
  return wait;
}
export const resetAttempts = () => attempts.clear();

// The code required for the initial setup. It is printed to the log, so only people who can read the server log can register
let setupCode = null;
function ensureSetupCode() {
  if (setupCode || getUser()) return;
  const digits = () => String(randomInt(0, 10_000)).padStart(4, '0');
  setupCode = `${digits()}-${digits()}-${digits()}`;
  console.log(`[setup] ${t('auth.setup.code')}: ${setupCode} (/auth/setup)`);
}
export const currentSetupCode = () => setupCode;

// Origin cannot be relied on (Referrer-Policy is no-referrer, so it is null even for same-site forms), so check Sec-Fetch-Site.
// For old browsers and commands without Sec-Fetch-Site, compare the host of Origin (the proxy in front strips HTTPS, so http vs https is not compared)
const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const sameOrigin = (c) => {
  const site = c.req.header('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = c.req.header('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(c.req.url).host;
  } catch {
    return false;
  }
};

const field = (label, name, attrs = '') => `<label for="${name}">${label}</label><input id="${name}" name="${name}" ${attrs}>`;
const errorLine = (message) => (message ? `<p class="error" role="alert">${escapeHtml(message)}</p>` : '');

function setupPage(c, status, { error, login = '' } = {}) {
  return page(c, status, t('auth.setup.title'), t('auth.setup.hint'), null,
    `${errorLine(error)}<form method="post" action="/auth/setup">
${field(t('auth.setup.code'), 'code', 'required autocomplete="off" inputmode="numeric"')}
<p class="note">${t('auth.setup.code_hint')}</p>
${field(t('auth.id'), 'login', `required maxlength="${LOGIN_MAX_CHARS}" autocomplete="username" value="${escapeHtml(login)}"`)}
${field(t('auth.setup.password', { n: PASSWORD_MIN_CHARS }), 'password', `type="password" required minlength="${PASSWORD_MIN_CHARS}" autocomplete="new-password"`)}
${field(t('auth.setup.password_confirm'), 'confirm', 'type="password" required autocomplete="new-password"')}
<button type="submit">${t('auth.setup.submit')}</button></form>`);
}

function loginPage(c, status, { error, login = '', next = '/' } = {}) {
  return page(c, status, t('auth.login.title'), '', null,
    `${errorLine(error)}<form method="post" action="/auth/login">
<input type="hidden" name="next" value="${escapeHtml(next)}">
${field(t('auth.id'), 'login', `required autocomplete="username" value="${escapeHtml(login)}"`)}
${field(t('auth.login.password'), 'password', 'type="password" required autocomplete="current-password"')}
<button type="submit">${t('auth.login.submit')}</button></form>${countPasskeys(c) ? passkeyLogin(next) : ''}`);
}

// CSP blocks scripts written inline in the page, so the logic is loaded from a separate file (/auth/passkey.js)
const passkeyLogin = (next) => `<p class="or">${t('auth.login.or')}</p>
<button type="button" class="secondary" id="passkey" data-next="${escapeHtml(next)}" data-failed="${escapeHtml(t('auth.passkey.sign_in_error'))}" data-unsupported="${escapeHtml(t('auth.passkey.unsupported'))}">${t('auth.passkey.sign_in')}</button>
<p id="passkey-error" class="error" role="alert" hidden style="margin-top:12px"></p><script src="/auth/passkey.js" defer></script>`;

const PASSKEY_SCRIPT = `const button = document.getElementById('passkey');
const error = document.getElementById('passkey-error');
const show = (message) => { error.textContent = message; error.hidden = false; };
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
if (!window.PublicKeyCredential || !PublicKeyCredential.parseRequestOptionsFromJSON) {
  button.disabled = true;
  show(button.dataset.unsupported);
}
button.addEventListener('click', async () => {
  error.hidden = true;
  button.disabled = true;
  try {
    const options = await post('/auth/passkey/options', {});
    if (!options.ok) throw new Error((await options.json().catch(() => ({}))).error || button.dataset.failed);
    const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(await options.json()) });
    const res = await post('/auth/passkey', { response: credential.toJSON(), next: button.dataset.next });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || button.dataset.failed);
    location.href = data.next || '/';
  } catch (err) {
    // Show nothing when the user cancels the authenticator prompt (NotAllowedError)
    if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') show(err.message || button.dataset.failed);
  } finally {
    button.disabled = false;
  }
});
`;

const waitMessage = (ms) => t('auth.rate_limited', { seconds: Math.ceil(ms / 1000) });
const passwordProblem = (password) =>
  typeof password !== 'string' || password.length < PASSWORD_MIN_CHARS
    ? t('auth.password.too_short', { n: PASSWORD_MIN_CHARS })
    : password.length > PASSWORD_MAX_CHARS
      ? t('auth.password.too_long')
      : null;

// The domain is decided from the destination (Host) of the registration request and remembered with the key as the origin. At login, only signatures made at the remembered origin pass
const rpIdOf = (c) => new URL(c.req.url).hostname;
// Browsers allow passkeys on localhost even over http, so accept http too for running locally
const originsOf = (c) => {
  const { host, hostname } = new URL(c.req.url);
  return hostname === 'localhost' ? [`https://${host}`, `http://${host}`] : [`https://${host}`];
};
const originIn = (response) => {
  try {
    return JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url').toString('utf8')).origin;
  } catch {
    return null;
  }
};
// A body of null is valid JSON too, and reading a property of it would throw before the failure is counted
const jsonBody = async (c) => (await c.req.json().catch(() => null)) ?? {};
const sessionEnded = (c) => c.json({ error: t('auth.login.required') }, 401);
export const MAX_PASSKEYS = 10;
export const PASSKEY_NAME_MAX_CHARS = 50;
const CHALLENGE_COOKIE = 'naname_webauthn';
const CHALLENGE_MS = 5 * 60_000;
// Used challenges. The cookie is on the user's side, so remember them until they expire so the same signature cannot pass if sent again
const usedChallenges = new Map();

const countPasskeys = (c) => {
  const hostname = rpIdOf(c);
  return db.prepare('SELECT origin FROM passkeys').all().filter((row) => !row.origin || new URL(row.origin).hostname === hostname).length;
};
const listPasskeys = () => db.prepare('SELECT id, credential_id, transports, name, created_at, last_used_at FROM passkeys ORDER BY id').all();
const passkeyList = () => ({
  passkeys: listPasskeys().map(({ id, name, created_at, last_used_at }) => ({ id, name, created_at, last_used_at })),
  max: MAX_PASSKEYS,
});
const transportsOf = (row) => {
  try {
    return JSON.parse(row.transports);
  } catch {
    return [];
  }
};
function setChallenge(c, kind, challenge) {
  setCookie(c, CHALLENGE_COOKIE, pack({ kind, challenge, exp: Date.now() + CHALLENGE_MS }), { ...cookieOptions, maxAge: CHALLENGE_MS / 1000 });
}
function takeChallenge(c, kind) {
  const data = unpack(getCookie(c, CHALLENGE_COOKIE));
  deleteCookie(c, CHALLENGE_COOKIE, cookieOptions);
  if (!data || data.kind !== kind || typeof data.challenge !== 'string') return null;
  const now = Date.now();
  for (const [challenge, exp] of usedChallenges) if (exp <= now) usedChallenges.delete(challenge);
  if (usedChallenges.has(data.challenge)) return null;
  usedChallenges.set(data.challenge, data.exp);
  return data.challenge;
}

function installPasskeys(app) {
  app.get('/auth/passkey.js', (c) => c.body(PASSKEY_SCRIPT, 200, { 'content-type': 'text/javascript; charset=utf-8' }));

  app.post('/auth/passkey/options', async (c) => {
    if (!sameOrigin(c)) return c.text('Forbidden', 403);
    if (!getUser() || !countPasskeys(c)) return c.json({ error: t('auth.passkey.sign_in_error') }, 400);
    const options = await generateAuthenticationOptions({ rpID: rpIdOf(c), userVerification: 'required' });
    setChallenge(c, 'login', options.challenge);
    return c.json(options);
  });

  app.post('/auth/passkey', async (c) => {
    if (!sameOrigin(c)) return c.text('Forbidden', 403);
    const client = clientOf(c);
    const refuse = (status = 401) => c.json({ error: t('auth.passkey.sign_in_error') }, status);
    if (!getUser()) return refuse();
    if (waitFor(client)) return c.json({ error: waitMessage(waitFor(client)) }, 429);
    const body = await jsonBody(c);
    const challenge = takeChallenge(c, 'login');
    const row = typeof body.response?.id === 'string' ? db.prepare('SELECT * FROM passkeys WHERE credential_id = ?').get(body.response.id) : null;
    let verified = false;
    let newCounter = 0;
    if (challenge && row) {
      try {
        const result = await verifyAuthenticationResponse({
          response: body.response,
          expectedChallenge: challenge,
          expectedOrigin: row.origin ?? originsOf(c),
          expectedRPID: row.origin ? new URL(row.origin).hostname : rpIdOf(c),
          credential: { id: row.credential_id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: transportsOf(row) },
          requireUserVerification: true,
        });
        verified = result.verified;
        newCounter = result.authenticationInfo?.newCounter ?? 0;
      } catch {
        verified = false;
      }
    }
    if (!verified) {
      failed(client);
      return refuse();
    }
    // The key or the account can have been removed while the signature was checked
    const user = getUser();
    if (!user || !db.prepare('SELECT 1 FROM passkeys WHERE id = ?').get(row.id)) return refuse();
    db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ?, origin = COALESCE(origin, ?) WHERE id = ?').run(newCounter, Date.now(), originIn(body.response), row.id);
    attempts.delete(client);
    startSession(c, user);
    return c.json({ ok: true, next: safeNext(body.next) });
  });

  app.get('/api/account/passkeys', (c) => c.json(passkeyList()));

  // The password is required so that someone who merely gets to use a logged-in screen cannot add another way in
  app.post('/api/account/passkeys/options', async (c) => {
    const client = clientOf(c);
    const body = await jsonBody(c);
    if (!currentSession(c)) return sessionEnded(c);
    const user = getUser();
    const wait = beginAttempt(client);
    if (wait) return c.json({ error: waitMessage(wait) }, 429);
    if (!(await verifyPassword(String(body.current ?? ''), user.password_hash))) {
      return c.json({ error: t('api.account.current_password_wrong') }, 403);
    }
    attempts.delete(client);
    const existing = listPasskeys();
    if (existing.length >= MAX_PASSKEYS) return c.json({ error: t('api.account.passkey_limit', { n: MAX_PASSKEYS }) }, 400);
    const options = await generateRegistrationOptions({
      rpName: 'Naname Reader',
      rpID: rpIdOf(c),
      userName: user.login,
      userID: new TextEncoder().encode('naname-reader-account'),
      attestationType: 'none',
      excludeCredentials: existing.map((row) => ({ id: row.credential_id, transports: transportsOf(row) })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    setChallenge(c, 'register', options.challenge);
    return c.json(options);
  });

  app.post('/api/account/passkeys', async (c) => {
    const body = await jsonBody(c);
    const challenge = takeChallenge(c, 'register');
    if (!challenge) return c.json({ error: t('api.account.passkey_register_error') }, 400);
    let info = null;
    try {
      const result = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challenge,
        expectedOrigin: originsOf(c),
        expectedRPID: rpIdOf(c),
        requireUserVerification: true,
      });
      if (result.verified) info = result.registrationInfo;
    } catch {
      info = null;
    }
    if (!info) return c.json({ error: t('api.account.passkey_register_error') }, 400);
    // The request can have been held open while the account was reset or its password changed
    if (!currentSession(c)) return sessionEnded(c);
    const name = String(body.name ?? '').trim().slice(0, PASSKEY_NAME_MAX_CHARS) || t('api.account.passkey_default_name');
    const { changes } = db
      .prepare('INSERT OR IGNORE INTO passkeys (credential_id, public_key, counter, transports, name, created_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(info.credential.id, Buffer.from(info.credential.publicKey), info.credential.counter, JSON.stringify(info.credential.transports ?? []), name, Date.now(), originIn(body.response));
    if (!changes) return c.json({ error: t('api.account.passkey_exists') }, 409);
    return c.json(passkeyList(), 201);
  });

  app.patch('/api/account/passkeys/:id', async (c) => {
    const body = await jsonBody(c);
    if (!currentSession(c)) return sessionEnded(c);
    const name = String(body.name ?? '').trim().slice(0, PASSKEY_NAME_MAX_CHARS);
    if (!name) return c.json({ error: t('api.account.passkey_name_required') }, 400);
    const { changes } = db.prepare('UPDATE passkeys SET name = ? WHERE id = ?').run(name, Number(c.req.param('id')));
    if (!changes) return c.json({ error: t('api.account.passkey_not_found') }, 404);
    return c.json(passkeyList());
  });

  app.delete('/api/account/passkeys/:id', (c) => {
    const { changes } = db.prepare('DELETE FROM passkeys WHERE id = ?').run(Number(c.req.param('id')));
    if (!changes) return c.json({ error: t('api.account.passkey_not_found') }, 404);
    // A lost device may hold a session started with this key, so end every session except this one
    db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = 1').run();
    startSession(c, getUser());
    return c.json(passkeyList());
  });
}

function startSession(c, user) {
  setCookie(c, SESSION_COOKIE, pack({ login: user.login, v: user.token_version, exp: Date.now() + SESSION_MS() }), {
    ...cookieOptions,
    maxAge: SESSION_DAYS * 86400,
  });
}

function installPassword(app) {
  ensureSetupCode();
  installPasskeys(app);

  app.get('/auth/setup', (c) => {
    if (getUser()) return c.redirect('/auth/login');
    ensureSetupCode();
    return setupPage(c, 200);
  });

  app.post('/auth/setup', async (c) => {
    if (!sameOrigin(c)) return c.text('Forbidden', 403);
    if (getUser()) return c.redirect('/auth/login', 303);
    const client = clientOf(c);
    const form = await c.req.parseBody().catch(() => ({}));
    // After reading the body: another registration can finish while this request sends it
    if (getUser()) return c.redirect('/auth/login', 303);
    ensureSetupCode();
    const login = String(form.login ?? '').trim();
    if (waitFor(client)) return setupPage(c, 429, { error: waitMessage(waitFor(client)), login });
    if (!sameText(String(form.code ?? '').trim(), setupCode)) {
      failed(client);
      return setupPage(c, 403, { error: t('auth.setup.code_wrong'), login });
    }
    const problem =
      !login || login.length > LOGIN_MAX_CHARS
        ? t('auth.id_invalid', { n: LOGIN_MAX_CHARS })
        : (passwordProblem(form.password) ?? (form.password !== form.confirm ? t('auth.password.mismatch') : null));
    if (problem) return setupPage(c, 400, { error: problem, login });
    const hash = await hashPassword(form.password);
    // token_version starts from a different value at each registration (starting from 1 would let an old cookie pass again after deleting the account and registering again with the same ID)
    const now = Date.now();
    const { changes } = db.prepare('INSERT OR IGNORE INTO users (id, login, password_hash, token_version, created_at) VALUES (1, ?, ?, ?, ?)').run(login, hash, now, now);
    if (!changes) return c.redirect('/auth/login', 303);
    // Passkeys left over from the previous account are not carried over to the new account
    db.exec('DELETE FROM passkeys');
    setupCode = null;
    attempts.delete(client);
    console.log(`[setup] ${t('auth.setup.registered')}: ${login}`);
    startSession(c, getUser());
    return c.redirect('/', 303);
  });

  app.get('/auth/login', (c) => {
    if (!getUser()) return c.redirect('/auth/setup');
    return loginPage(c, 200, { next: safeNext(c.req.query('next')) });
  });

  app.post('/auth/login', async (c) => {
    if (!sameOrigin(c)) return c.text('Forbidden', 403);
    const user = getUser();
    if (!user) return c.redirect('/auth/setup', 303);
    const client = clientOf(c);
    const form = await c.req.parseBody().catch(() => ({}));
    const login = String(form.login ?? '').trim();
    const next = safeNext(form.next);
    const wait = beginAttempt(client);
    if (wait) return loginPage(c, 429, { error: waitMessage(wait), login, next });
    // Verify the password even when the ID is wrong (so timing does not reveal whether the ID matches)
    const passwordOk = await verifyPassword(String(form.password ?? ''), user.password_hash);
    if (!sameText(login, user.login) || !passwordOk) {
      return loginPage(c, 401, { error: t('auth.login.wrong'), login, next });
    }
    attempts.delete(client);
    startSession(c, user);
    return c.redirect(next, 303);
  });

  app.post('/api/account/password', async (c) => {
    const client = clientOf(c);
    const body = await jsonBody(c);
    if (!currentSession(c)) return sessionEnded(c);
    const user = getUser();
    const wait = beginAttempt(client);
    if (wait) return c.json({ error: waitMessage(wait) }, 429);
    if (!(await verifyPassword(String(body.current ?? ''), user.password_hash))) {
      return c.json({ error: t('api.account.current_password_wrong') }, 403);
    }
    attempts.delete(client);
    const problem = passwordProblem(body.next);
    if (problem) return c.json({ error: problem }, 400);
    const hash = await hashPassword(body.next);
    if (!currentSession(c)) return sessionEnded(c);
    db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = 1').run(hash);
    attempts.delete(client);
    startSession(c, getUser());
    return c.json({ ok: true });
  });

  app.post('/api/account/login', async (c) => {
    const client = clientOf(c);
    const body = await jsonBody(c);
    if (!currentSession(c)) return sessionEnded(c);
    const user = getUser();
    const wait = beginAttempt(client);
    if (wait) return c.json({ error: waitMessage(wait) }, 429);
    if (!(await verifyPassword(String(body.current ?? ''), user.password_hash))) {
      return c.json({ error: t('api.account.current_password_wrong') }, 403);
    }
    attempts.delete(client);
    const login = String(body.login ?? '').trim();
    if (!login || login.length > LOGIN_MAX_CHARS) return c.json({ error: t('auth.id_invalid', { n: LOGIN_MAX_CHARS }) }, 400);
    if (!currentSession(c)) return sessionEnded(c);
    db.prepare('UPDATE users SET login = ?, token_version = token_version + 1 WHERE id = 1').run(login);
    attempts.delete(client);
    startSession(c, getUser());
    return c.json({ ok: true, login });
  });

  app.get('/api/account/icon', (c) => {
    const row = db.prepare('SELECT icon, icon_type FROM users WHERE id = 1').get();
    if (!row?.icon) return c.json({ error: t('api.account.icon_not_found') }, 404);
    return c.body(row.icon, 200, { 'content-type': row.icon_type });
  });

  app.put('/api/account/icon', async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!currentSession(c)) return sessionEnded(c);
    if (bytes.length > ICON_MAX_BYTES) return c.json({ error: t('api.account.icon_too_large', { n: ICON_MAX_BYTES / 1024 }) }, 413);
    const type = iconTypeOf(bytes);
    if (!type) return c.json({ error: t('api.account.icon_invalid') }, 400);
    // The value is part of the image URL, so it must change even when two uploads land in the same millisecond
    const version = Math.max(Date.now(), (iconVersion() ?? 0) + 1);
    db.prepare('UPDATE users SET icon = ?, icon_type = ?, icon_updated_at = ? WHERE id = 1').run(bytes, type, version);
    return c.json({ icon: version });
  });

  app.delete('/api/account/icon', (c) => {
    db.prepare('UPDATE users SET icon = NULL, icon_type = NULL, icon_updated_at = NULL WHERE id = 1').run();
    return c.json({ icon: null });
  });
}

function currentSession(c) {
  const session = unpack(getCookie(c, SESSION_COOKIE));
  if (!session) return null;
  const user = getUser();
  return user && session.login === user.login && session.v === user.token_version ? session : null;
}

export function installAuth(app) {
  if (missing.length) console.error(`Login settings are incomplete: ${missing.join(', ')}`);

  app.use('*', async (c, next) => {
    if (missing.length) {
      return page(c, 503, t('auth.env.incomplete'), t('auth.env.missing', { items: missing.join(', ') }));
    }
    if (c.req.path.startsWith('/auth/')) return next();
    // SameSite=Lax still sends the cookie from a sibling subdomain or another port of localhost, so every request that changes something is checked
    if (!SAFE_METHODS.includes(c.req.method) && !sameOrigin(c)) return c.json({ error: t('auth.cross_site') }, 403);
    const session = currentSession(c);
    if (session) {
      c.set('session', session);
      return next();
    }
    if (c.req.path.startsWith('/api/')) return c.json({ error: t('auth.login.required') }, 401);
    if (c.req.method !== 'GET') return c.text('Unauthorized', 401);
    const url = new URL(c.req.url);
    return c.redirect(`/auth/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  });

  app.post('/auth/logout', (c) => {
    if (!sameOrigin(c)) return c.text('Forbidden', 403);
    // A copy of the cookie stops working too. Only for a valid session: this path needs no login, so otherwise anyone could log every device out
    if (currentSession(c)) db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = 1').run();
    deleteCookie(c, SESSION_COOKIE, cookieOptions);
    return c.json({ ok: true });
  });

  app.get('/auth/logged-out', (c) =>
    page(c, 200, t('auth.logout.done'), '', { href: '/auth/login', text: t('auth.login.submit') }),
  );

  app.get('/api/me', (c) => c.json({ login: c.get('session').login, icon: iconVersion() }));

  installPassword(app);

  // Everything under /auth/ passes without login, so return nothing except what is defined above (not even the app's HTML)
  app.all('/auth/*', (c) => c.text('Not found', 404));
}

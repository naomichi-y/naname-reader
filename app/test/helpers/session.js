import { createHmac } from 'node:crypto';

export function pack(data, secret) {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

// The password hash is not used for verification, so this is a placeholder value
export const TEST_USER = { id: 1, login: 'me@example.com', password_hash: 'unused', token_version: 1, created_at: 0 };

export const sessionCookie = (secret, { login = TEST_USER.login, v = TEST_USER.token_version, exp = Date.now() + 3600_000 } = {}) =>
  `naname_session=${pack({ login, v, exp }, secret)}`;

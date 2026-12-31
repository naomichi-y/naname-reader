// Some handling depends on headers the browser adds, so drive the actual setup and login pages
import { test as base, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './server.js';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'another long password';

const test = base.extend({
  // Passkeys do not work on an IP address, so true opens the app on localhost
  onLocalhost: [false, { option: true }],
  app: async ({ onLocalhost }, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'naname-reader-e2e-'));
    let server;
    try {
      server = await startServer({ DB_PATH: join(dir, 'test.db') });
      await use({ url: `http://${onLocalhost ? 'localhost' : '127.0.0.1'}:${server.port}`, setupCode: server.log.match(/\[setup\].*?(\d{4}-\d{4}-\d{4})/)?.[1] });
    } finally {
      server?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  baseURL: async ({ app }, use) => {
    await use(app.url);
  },
});

const accountButton = (page) => page.locator('.account-button');

test('registers on the setup page on first run and logs in with ID and password after logging out; ID and password can be changed in the Account tab of settings', async ({ page, app }) => {
  expect(app.setupCode, 'the setup code is printed to the log at startup').toBeTruthy();

  await page.goto('/feeds/1');
  await expect(page).toHaveURL(/\/auth\/setup$/);
  await expect(page.getByRole('heading', { name: 'Setup' })).toBeVisible();
  await expect(page.locator('.brand')).toHaveText('Naname Reader');

  await page.getByLabel('Setup code').fill('0000-0000-0000');
  await page.getByLabel('ID').fill('reader');
  await page.getByLabel('Password (10 characters or more)').fill(PASSWORD);
  await page.getByLabel('Password (confirm)').fill(PASSWORD);
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByRole('alert')).toHaveText('The setup code is wrong.');
  await expect(page.getByLabel('ID')).toHaveValue('reader');

  await page.getByLabel('Setup code').fill(app.setupCode);
  await page.getByLabel('Password (10 characters or more)').fill(PASSWORD);
  await page.getByLabel('Password (confirm)').fill(PASSWORD);
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(accountButton(page)).toContainText('reader');

  await page.goto('/auth/setup');
  await expect(page).toHaveURL(/\/auth\/login$/);

  await page.goto('/');
  await page.route('**/auth/logout', (route) => route.abort());
  await accountButton(page).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page.getByText('Could not log out.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Logged out' })).toHaveCount(0);
  await page.unroute('**/auth/logout');

  await accountButton(page).click();
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await expect(accountButton(page)).toBeFocused();

  await accountButton(page).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page.getByRole('heading', { name: 'Logged out' })).toBeVisible();
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/auth\/login\?next=%2Fsettings$/);

  await page.getByLabel('ID').fill('reader');
  await page.getByLabel('Password').fill('wrong password!');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong ID or password.');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await expect(page.getByLabel('Current password', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Account' }).click();
  await expect(page).toHaveURL(/\/settings\/account$/);

  await page.getByLabel('New ID').fill('me@example.com');
  await page.getByLabel('Current password (to change the ID)').fill(PASSWORD);
  await page.getByRole('button', { name: 'Change' }).first().click();
  await expect(accountButton(page)).toContainText('me@example.com');
  await expect(page).toHaveURL(/\/settings\/account$/);

  await page.getByLabel('Current password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('New password (confirm)').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Change' }).last().click();
  await expect(page.getByText('Password changed.')).toBeVisible();
  await page.reload();
  await expect(accountButton(page)).toContainText('me@example.com');

  await accountButton(page).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await page.getByRole('link', { name: 'Log in' }).click();
  await page.getByLabel('ID').fill('me@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong ID or password.');
  await page.getByLabel('Password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(accountButton(page)).toContainText('me@example.com');
});

test.describe('passkeys', () => {
  test.use({ onLocalhost: true });

  test('registering a passkey in the Account tab allows passkey login from the login page; the button disappears once the passkey is deleted', async ({ page, app }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    const credentials = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;

    await page.goto('/auth/setup');
    await page.getByLabel('Setup code').fill(app.setupCode);
    await page.getByLabel('ID').fill('reader');
    await page.getByLabel('Password (10 characters or more)').fill(PASSWORD);
    await page.getByLabel('Password (confirm)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Register' }).click();
    await expect(accountButton(page)).toContainText('reader');

    await page.goto('/settings/account');
    await expect(page.getByRole('heading', { name: 'Passkeys' })).toBeVisible();
    await expect(page.locator('.passkey-list li')).toHaveCount(0);

    await page.getByLabel('Passkey name').fill('Work PC');
    await page.getByLabel('Current password (add a passkey)').fill('wrong password!');
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('The current password is wrong.')).toBeVisible();
    expect(await credentials()).toHaveLength(0);

    await page.getByLabel('Current password (add a passkey)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('Passkey registered.')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toHaveCount(1);
    await expect(page.locator('.passkey-list li')).toContainText('Work PC');
    await expect(page.locator('.passkey-list li')).toContainText('Never used');
    expect(await credentials()).toHaveLength(1);

    const left = async (locator) => Math.round((await locator.boundingBox()).x);
    const edge = await left(page.getByRole('heading', { name: 'Passkeys' }));
    expect(await left(page.locator('.passkey-list li'))).toBe(edge);
    expect(await left(page.getByLabel('Passkey name'))).toBe(edge);
    expect(await left(page.getByLabel('New ID'))).toBe(edge);

    await page.getByLabel('Passkey name').fill('Same device');
    await page.getByLabel('Current password (add a passkey)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await expect(page.getByText('A passkey for this device is already registered.')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toHaveCount(1);

    await accountButton(page).click();
    await page.getByRole('menuitem', { name: 'Log out' }).click();
    await expect(page.getByRole('heading', { name: 'Logged out' })).toBeVisible();
    await page.goto('/settings/account');
    await expect(page).toHaveURL(/\/auth\/login\?next=/);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(accountButton(page)).toContainText('reader');
    await expect(page.locator('.passkey-list li')).toContainText('Last used');

    await page.getByRole('button', { name: 'Rename the passkey "Work PC"' }).click();
    await page.getByLabel('New name for "Work PC"').fill('Abandoned');
    await page.keyboard.press('Escape');
    await expect(page.locator('.passkey-list li')).toContainText('Work PC');
    await page.getByRole('button', { name: 'Rename the passkey "Work PC"' }).click();
    await page.getByLabel('New name for "Work PC"').fill('Home laptop');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Passkey renamed.')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toContainText('Home laptop');
    await page.reload();
    await expect(page.locator('.passkey-list li')).toContainText('Home laptop');

    await page.evaluate(async () => {
      const { passkeys } = await (await fetch('/api/account/passkeys')).json();
      await fetch(`/api/account/passkeys/${passkeys[0].id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Changed elsewhere' }) });
    });
    for (const answer of [(route) => route.fulfill({ contentType: 'text/html', body: '<p>Proxy</p>' }), (route) => route.abort()]) {
      await page.route('**/api/account/passkeys', answer);
      await page.reload();
      await expect(page.locator('.dialog-error')).toHaveCount(1);
      await page.unroute('**/api/account/passkeys');
    }
    await page.getByLabel('Current password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel('New password (confirm)').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Change' }).last().click();
    await expect(page.getByText('Registered passkeys can still log in (1).')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toContainText('Changed elsewhere');
    await expect(page.locator('.dialog-error')).toHaveCount(0);

    const remove = page.getByRole('button', { name: 'Delete the passkey "Changed elsewhere"' });
    const removePassword = page.getByLabel('Current password (delete the passkey)');
    await remove.click();
    await page.keyboard.press('Escape');
    await expect(removePassword).toHaveCount(0);
    await remove.click();
    await removePassword.fill(PASSWORD);
    await page.keyboard.press('Enter');
    await expect(page.getByText('The current password is wrong.')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toHaveCount(1);
    await page.route('**/api/account/passkeys', (route) => route.abort());
    await removePassword.fill(NEW_PASSWORD);
    await page.locator('.passkey-delete').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Passkey deleted.')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toHaveCount(0);
    await page.unroute('**/api/account/passkeys');
    await accountButton(page).click();
    await page.getByRole('menuitem', { name: 'Log out' }).click();
    await page.getByRole('link', { name: 'Log in' }).click();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
    await page.getByLabel('ID').fill('reader');
    await page.getByLabel('Password').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(accountButton(page)).toContainText('reader');
  });
});

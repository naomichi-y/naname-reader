// Some handling depends on headers the browser adds, so drive the actual setup and login pages
import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'another long password';

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const test = base.extend({
  // Passkeys do not work on an IP address, so true opens the app on localhost
  onLocalhost: [false, { option: true }],
  app: async ({ onLocalhost }, use) => {
    const port = await freePort();
    const dir = mkdtempSync(join(tmpdir(), 'naname-reader-e2e-'));
    const server = spawn(process.execPath, ['server/index.js'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        DB_PATH: join(dir, 'test.db'),
        PRICE_LOOKUP: 'off',
        AWS_REGION: 'ap-northeast-1',
        AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
        AWS_SECRET_ACCESS_KEY: 'test-secret',
        AWS_EC2_METADATA_DISABLED: 'true',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let log = '';
    try {
      await new Promise((resolve, reject) => {
        server.stdout.on('data', (chunk) => {
          log += chunk;
          if (log.includes('listening')) resolve();
        });
        server.on('exit', (code) => reject(new Error(`The server did not start (${code}). Run npm run build first`)));
      });
      await use({ url: `http://${onLocalhost ? 'localhost' : '127.0.0.1'}:${port}`, setupCode: log.match(/\[setup\].*?(\d{4}-\d{4}-\d{4})/)?.[1] });
    } finally {
      server.kill();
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

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Delete the passkey "Home laptop"' }).click();
    await expect(page.getByText('Passkey deleted.')).toBeVisible();
    await expect(page.locator('.passkey-list li')).toHaveCount(0);
    await accountButton(page).click();
    await page.getByRole('menuitem', { name: 'Log out' }).click();
    await page.getByRole('link', { name: 'Log in' }).click();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
    await page.getByLabel('ID').fill('reader');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(accountButton(page)).toContainText('reader');
  });
});

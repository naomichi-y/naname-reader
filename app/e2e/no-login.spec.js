import { test as base, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './server.js';

const test = base.extend({
  port: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'naname-reader-e2e-'));
    let server;
    try {
      server = await startServer({ DB_PATH: join(dir, 'test.db'), NO_LOGIN_HOSTS: 'localhost' });
      await use(server.port);
    } finally {
      server?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

test('a host in NO_LOGIN_HOSTS opens without login or setup and shows neither Log out nor the Account tab; another host asks for login', async ({ page, port }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.locator('.account-button')).toContainText('Naname Reader');
  await page.locator('.account-button').click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Log out' })).toHaveCount(0);

  await page.goto(`http://localhost:${port}/settings/account`);
  await expect(page.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Account' })).toHaveCount(0);

  // Changing something goes through the same-origin check with the headers the browser adds
  const saved = page.waitForResponse((res) => res.request().method() !== 'GET' && res.url().includes('/api/'));
  await page.evaluate(() => fetch('/api/categories', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'News' }) }));
  expect((await saved).ok()).toBe(true);

  await page.goto(`http://127.0.0.1:${port}/`);
  await expect(page).toHaveURL(/\/auth\/setup$/);
});

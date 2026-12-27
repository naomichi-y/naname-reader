// e2e/server.js starts a server for each test, so none is started here
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.js',
  fullyParallel: true,
  // The default is half of the CPU cores, which is only one on a machine with two
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list']],
  outputDir: process.env.E2E_OUTPUT_DIR || './e2e-results',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    ...devices['Desktop Chrome'],
    // A width where the sidebar is always shown (wider than 1100px). Narrow-screen tests change it within the test
    viewport: { width: 1280, height: 720 },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    trace: 'retain-on-failure',
  },
});

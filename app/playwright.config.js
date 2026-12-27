// e2e/server.js starts a server for each test, so none is started here
import { availableParallelism } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.js',
  fullyParallel: true,
  // Half of the CPU cores, as by default, but two on a machine with two cores
  workers: Math.max(2, Math.floor(availableParallelism() / 2)),
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list']],
  outputDir: process.env.E2E_OUTPUT_DIR || './e2e-results',
  timeout: 30_000,
  // Two browsers share the CPU on a small machine, so a page can take longer than the default of 5 seconds
  expect: { timeout: 10_000 },
  use: {
    ...devices['Desktop Chrome'],
    // A width where the sidebar is always shown (wider than 1100px). Narrow-screen tests change it within the test
    viewport: { width: 1280, height: 720 },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    trace: 'retain-on-failure',
  },
});

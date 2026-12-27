import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort, startServer } from './server.js';

test('the test server starts on another port when the chosen one was taken in the meantime', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'naname-reader-e2e-'));
  const taken = createServer();
  await new Promise((resolve) => taken.listen(0, resolve));
  const ports = [taken.address().port];
  let server;
  try {
    server = await startServer({ DB_PATH: join(dir, 'test.db') }, () => ports.shift() ?? freePort());
    expect(server.port).not.toBe(taken.address().port);
    expect((await fetch(`http://127.0.0.1:${server.port}/auth/setup`)).status).toBe(200);
  } finally {
    server?.stop();
    taken.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

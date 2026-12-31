import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const START_ATTEMPTS = 5;

export const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

function launch(port, env) {
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      // Keep the app from fetching unit prices from the AWS price list
      PRICE_LOOKUP: 'off',
      // Even if code that calls AWS is reached, keep it from going out to look for credentials
      AWS_REGION: 'ap-northeast-1',
      AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
      AWS_SECRET_ACCESS_KEY: 'test-secret',
      AWS_EC2_METADATA_DISABLED: 'true',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  let errors = '';
  return new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => {
      log += chunk;
      if (log.includes('listening')) resolve({ port, log, stop: () => server.kill() });
    });
    server.stderr.on('data', (chunk) => {
      errors += chunk;
      process.stderr.write(chunk);
    });
    server.on('close', (code) =>
      reject(Object.assign(new Error(`The server did not start (${code}). Run npm run build first`), { portTaken: errors.includes('EADDRINUSE') })),
    );
  });
}

// Another process can take the free port before the server listens on it, so try again with a new one
export async function startServer(env, findPort = freePort) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await launch(await findPort(), env);
    } catch (err) {
      if (!err.portTaken || attempt === START_ATTEMPTS) throw err;
    }
  }
}

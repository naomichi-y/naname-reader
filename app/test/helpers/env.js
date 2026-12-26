// Server modules read environment variables when loaded, so import this at the top of each test file (before the server modules)
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'naname-reader-test-')), 'test.db');
// API keys for the translation engines and the LLM are set per test (values from the local environment are not carried in)
for (const name of Object.keys(process.env)) if (name.startsWith('ANTHROPIC_')) delete process.env[name];
delete process.env.GOOGLE_TRANSLATE_API_KEY;
delete process.env.DEEPL_API_KEY;

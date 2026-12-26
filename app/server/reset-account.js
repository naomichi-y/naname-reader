// Run this when the password is forgotten: docker compose exec app node server/reset-account.js
import { db } from './db.js';

const { changes } = db.prepare('DELETE FROM users').run();
const passkeys = db.prepare('DELETE FROM passkeys').run().changes;
console.log(changes ? `Account deleted (passkeys: ${passkeys}). Open /auth/setup and check the app log for the setup code.` : 'No account to delete.');

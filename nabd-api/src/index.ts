import { createApp } from './app.js';
import { smsSenderFromEnv } from './auth/sms.js';
import { configFromEnv } from './config.js';
import { createPgDb } from './lib/db.js';
import { loadSecrets, type Secrets } from './secrets.js';

// Neon Functions entry point: the default export's `fetch(request)` serves every request.
// NABD_DATABASE_URL is the least-privilege `nabd_api` role; DATABASE_URL (the owner) is only a fallback.
const connectionString = process.env.NABD_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error('NABD_DATABASE_URL is not set');

const db = createPgDb(connectionString);

let secrets: Promise<Secrets> | null = null;
function getSecrets(): Promise<Secrets> {
  secrets ??= loadSecrets(db).catch((error: unknown) => {
    secrets = null; // retry on the next request
    throw error;
  });
  return secrets;
}

const app = createApp({
  db,
  config: configFromEnv(process.env),
  sms: smsSenderFromEnv(process.env),
  clock: () => Date.now(),
  secrets: getSecrets,
});

export default app;

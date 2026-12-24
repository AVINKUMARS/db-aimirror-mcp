import dotenv from 'dotenv';
import { makeShop } from './demo/shop.js';

// Imported first so that .env is loaded before other modules read it. "quiet"
// matters: dotenv prints to stdout by default, which would corrupt stdio mode.
dotenv.config({ quiet: true });

// No "await" here: other modules read their settings without waiting for it.
// The demo never touches a real database: whatever is set for one is ignored.
export const DEMO = process.env.DEMO === 'true' || process.argv.includes('--demo');
if (DEMO) {
  for (const name of ['SOURCES', 'EXTENSIONS', 'PACKS', 'ALLOW_WRITE', 'ALLOW_WRITES', 'MIRROR_KEY', 'AUDIT_LOG', 'MAX_ROWS', 'RATE_LIMIT_PER_MINUTE', 'ACCESS_EXPIRES_AT', 'STOP_FILE']) delete process.env[name];
  try { process.env.DATABASE_URL = `sqlite://${makeShop()}`; } catch (e) { console.error(e.message); process.exit(1); }
  process.env.MIRROR = 'true';
  process.env.MIRROR_RESULTS = 'true';
}

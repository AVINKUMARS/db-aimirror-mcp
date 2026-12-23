import { existsSync } from 'node:fs';

const STOP_FILE = process.env.STOP_FILE || '';
const PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE || 0);
const EXPIRES = process.env.ACCESS_EXPIRES_AT ? Date.parse(process.env.ACCESS_EXPIRES_AT) : 0;
if (Number.isNaN(EXPIRES) || Number.isNaN(PER_MINUTE)) {
  console.error('ACCESS_EXPIRES_AT must be a date such as 2027-01-31T18:00:00Z, and RATE_LIMIT_PER_MINUTE a number');
  process.exit(1);
}

// Shared by all sessions of this process, so reconnecting does not reset it.
const recent = [];

// Returns the reason a call is refused, or nothing.
export function refusal(now = Date.now()) {
  if (STOP_FILE && existsSync(STOP_FILE)) return 'Database access has been stopped by an administrator.';
  if (EXPIRES && now >= EXPIRES) return 'Database access has expired.';
  if (PER_MINUTE) {
    while (recent.length && recent[0] <= now - 60_000) recent.shift();
    if (recent.length >= PER_MINUTE) return `Rate limit reached (${PER_MINUTE} calls per minute). Wait before trying again.`;
    recent.push(now);
  }
  return undefined;
}

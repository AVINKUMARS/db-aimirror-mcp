import { appendFile } from 'node:fs/promises';
import { registry } from '../core/registry.js';

// "stderr", or the path of a file that receives one JSON object per line.
export const AUDIT_LOG = process.env.AUDIT_LOG || '';

export const auditing = () => Boolean(AUDIT_LOG || registry.auditSinks.length);

export async function audit(details) {
  const entry = { time: new Date().toISOString(), ...details };
  for (const sink of registry.auditSinks) await sink({ ...entry });
  if (!AUDIT_LOG) return;
  const line = `${JSON.stringify(entry)}\n`;
  if (AUDIT_LOG === 'stderr') process.stderr.write(line);
  else await appendFile(AUDIT_LOG, line, { mode: 0o600 });
}

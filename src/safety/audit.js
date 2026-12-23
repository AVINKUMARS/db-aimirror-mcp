import { appendFile } from 'node:fs/promises';

// "stderr", or the path of a file that receives one JSON object per line.
export const AUDIT_LOG = process.env.AUDIT_LOG || '';

export async function audit(entry) {
  if (!AUDIT_LOG) return;
  const line = `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`;
  if (AUDIT_LOG === 'stderr') process.stderr.write(line);
  else await appendFile(AUDIT_LOG, line, { mode: 0o600 });
}

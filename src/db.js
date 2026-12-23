import pg from 'pg';
import { timeQueries } from './clock.js';
const { Pool } = pg;

// false (default)  every statement runs read-only
// "approve"        the only write tool is change_with_approval, which asks a person first
// "true"           all write tools, no questions asked
const mode = String(process.env.ALLOW_WRITE || 'false').toLowerCase();
export const ALLOW_WRITE = mode === 'true';
export const APPROVE_WRITE = mode === 'approve';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  statement_timeout: Number(process.env.STATEMENT_TIMEOUT_MS || 30000),
});

pool.on('connect', timeQueries);

pool.on('error', (err) => {
  console.error('Unexpected error on idle pg client:', err.message);
});

// Runs one statement inside a READ ONLY transaction that is always rolled back.
// queryMode 'extended' makes Postgres reject multi-statement strings, so input
// such as "COMMIT; DROP TABLE x" cannot escape the transaction.
export async function readOnlyQuery(text, params) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN READ ONLY');
    return await client.query({ text, values: params || [], queryMode: 'extended' });
  } finally {
    try {
      await client.query('ROLLBACK');
    } catch (e) {
      broken = e;
    }
    client.release(broken);
  }
}

export const MAX_ROWS = Number(process.env.MAX_ROWS || 0);

// Like readOnlyQuery, but fetches at most `limit` rows through a cursor, so a
// huge result is never loaded into memory. Only for statements that return rows.
export async function readOnlyLimited(text, params, limit) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query({ text: `DECLARE mirror_cursor NO SCROLL CURSOR FOR ${text}`, values: params || [], queryMode: 'extended' });
    const r = await client.query(`FETCH ${limit + 1} FROM mirror_cursor`);
    const truncated = r.rows.length > limit;
    if (truncated) r.rows.length = limit;
    return { command: 'SELECT', rows: r.rows, rowCount: r.rows.length, fields: r.fields, truncated };
  } finally {
    try {
      await client.query('ROLLBACK');
    } catch (e) {
      broken = e;
    }
    client.release(broken);
  }
}

export default {
  query: ALLOW_WRITE ? (text, params) => pool.query(text, params) : readOnlyQuery,
  _pool: pool,
};

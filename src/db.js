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

pool.on('connect', (client) => timeQueries(client));

// A copy of the database that takes the heavy reads. Everything about the
// server itself (statistics, running queries, writes) stays on the main one:
// a replica has its own statistics and its own connections.
export const REPLICA = Boolean(process.env.READ_DATABASE_URL);
const readPool = REPLICA
  ? new Pool({ connectionString: process.env.READ_DATABASE_URL, statement_timeout: Number(process.env.STATEMENT_TIMEOUT_MS || 30000) })
  : pool;
if (REPLICA) {
  // Its process numbers mean nothing on the main server, so they are not kept.
  readPool.on('connect', (client) => timeQueries(client, { keepPid: false }));
  readPool.on('error', (err) => console.error('Unexpected error on idle replica client:', err.message));
}
async function connectToRead() {
  try {
    return await readPool.connect();
  } catch (e) {
    // No silent switch to the main server: that is the load it was kept away from.
    if (REPLICA) throw new Error(`the read replica could not be reached (${e.message || e.code}). Check READ_DATABASE_URL`);
    throw e;
  }
}

pool.on('error', (err) => {
  console.error('Unexpected error on idle pg client:', err.message);
});

// Runs one statement inside a READ ONLY transaction that is always rolled back.
// queryMode 'extended' makes Postgres reject multi-statement strings, so input
// such as "COMMIT; DROP TABLE x" cannot escape the transaction.
export const readOnlyQuery = async (text, params) => readOn(await pool.connect(), text, params);
// The same for questions about the data, which a replica can answer.
export const readQuery = async (text, params) => readOn(await connectToRead(), text, params);

async function readOn(client, text, params) {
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
  const client = await connectToRead();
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

// For the tools that read data. With all writes allowed, "query" can change
// data too, so it stays on the main server.
export const reader = ALLOW_WRITE ? { query: (text, params) => pool.query(text, params) } : { query: readQuery };

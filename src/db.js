import pg from 'pg';
const { Pool } = pg;

// Read-only unless the operator explicitly opts in to writes.
export const ALLOW_WRITE = process.env.ALLOW_WRITE === 'true';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  statement_timeout: Number(process.env.STATEMENT_TIMEOUT_MS || 30000),
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle pg client:', err.message);
});

// Runs one statement inside a READ ONLY transaction that is always rolled back.
// queryMode 'extended' makes Postgres reject multi-statement strings, so input
// such as "COMMIT; DROP TABLE x" cannot escape the transaction.
async function readOnlyQuery(text, params) {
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

export default {
  query: ALLOW_WRITE ? (text, params) => pool.query(text, params) : readOnlyQuery,
  _pool: pool,
};

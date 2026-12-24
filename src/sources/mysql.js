// MySQL 8 and MariaDB: mysql://user:password@host:3306/database
// ?ssl=true encrypts the connection and checks the server's certificate.
// ?allowPublicKeyRetrieval=true accepts MySQL 8 logins without encryption: only
// for a network you trust. On this machine it is not needed.
import { aliases, bare, filtered, stopsEarly } from './plan.js';

const LIMIT_MS = Number(process.env.STATEMENT_TIMEOUT_MS || 30000);
const quote = (name) => `\`${name.replaceAll('`', '``')}\``;
const plain = (v) => (Buffer.isBuffer(v) ? `(${v.length} bytes)` : v);

// Every query runs in a READ ONLY transaction. A few statements could leave it
// or act outside it (COMMIT, CALL, SET, INTO OUTFILE), so those never start.
function readable(sql) {
  const text = bare(sql).trim();
  if (!/^\(*\s*(select|with|values|table|show|describe|desc|explain)\b/i.test(text)) throw new Error('only SELECT, WITH, SHOW, DESCRIBE and EXPLAIN are allowed');
  if (/\/\*!/.test(text)) throw new Error('comments that run as code (/*! */) are not allowed');
  if (/\binto\s+(outfile|dumpfile)\b/i.test(text)) throw new Error('writing a file is not allowed');
  return sql;
}

function settings(id, url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`source ${id}: the address must look like mysql://user:password@host:3306/database`); }
  const database = decodeURIComponent(u.pathname.slice(1));
  if (!database) throw new Error(`source ${id}: add the database name to the address, as in mysql://user@host/shop`);
  // Only these parts are used: options in the address could allow more than reading.
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return {
    host, port: Number(u.port) || 3306, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database,
    allowPublicKeyRetrieval: ['localhost', '127.0.0.1', '::1'].includes(host) || u.searchParams.get('allowPublicKeyRetrieval') === 'true',
    ssl: u.searchParams.get('ssl') === 'true' ? {} : undefined,
  };
}

export async function open({ id, url }) {
  const options = settings(id, url);
  const { default: mysql } = await import('mysql2/promise').catch(() => { throw new Error(`source ${id}: run "npm install mysql2" to read MySQL`); });
  const pool = mysql.createPool({ ...options, connectionLimit: 4, connectTimeout: 10_000, dateStrings: true, supportBigNumbers: true, multipleStatements: false, charset: 'utf8mb4' });
  let maria = false;

  async function read(sql, params = [], maxRows = 100_000) {
    const conn = await pool.getConnection();
    const thread = conn.threadId;
    let usable = false;
    let timer;
    try {
      await conn.query(maria ? `SET SESSION max_statement_time = ${LIMIT_MS / 1000}, sql_select_limit = ${maxRows}` : `SET SESSION max_execution_time = ${LIMIT_MS}, sql_select_limit = ${maxRows}`);
      await conn.query('START TRANSACTION READ ONLY');
      const { rows, complete } = await new Promise((resolve, reject) => {
        const list = [];
        // The database stops most queries itself. This covers the others.
        timer = setTimeout(() => {
          pool.query(`KILL QUERY ${Number(thread)}`).catch(() => {});
          reject(new Error(`stopped after ${LIMIT_MS / 1000} seconds`));
        }, LIMIT_MS + 500);
        const q = params.length ? conn.connection.execute(sql, params) : conn.connection.query(sql);
        q.on('error', reject);
        q.on('result', (row) => {
          if (list.length < maxRows) list.push(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)])));
          else resolve({ rows: list, complete: false }); // the rest is not read
        });
        q.on('end', () => resolve({ rows: list, complete: true }));
      });
      if (complete) await conn.query('ROLLBACK');
      usable = complete;
      return rows;
    } catch (e) {
      if (/max_statement_time|maximum statement execution time/i.test(e.message)) throw new Error(`stopped after ${LIMIT_MS / 1000} seconds`);
      throw e;
    } finally {
      clearTimeout(timer);
      if (usable) conn.release(); else conn.destroy();
    }
  }

  const listTables = () => read("SELECT table_name AS name, IF(table_type = 'VIEW', 'view', 'table') AS type FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY 1");
  const views = () => read('SELECT table_name AS name, view_definition AS `sql` FROM information_schema.views WHERE table_schema = DATABASE()');
  const links = () => read('SELECT table_name AS source, column_name AS col, referenced_table_name AS target FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND referenced_table_schema = DATABASE()');

  const source = {
    id,
    kind: 'mysql',
    listTables,
    async describeTable(table) {
      const columns = await read('SELECT column_name AS name, column_type AS type, is_nullable AS nullable, column_key AS k FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position', [table]);
      if (!columns.length) throw new Error(`there is no table called ${table}`);
      const to = new Map((await links()).filter((l) => l.source === table).map((l) => [l.col, l.target]));
      return columns.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable === 'YES', primaryKey: c.k === 'PRI', references: to.get(c.name) }));
    },
    query: async (sql, params, { maxRows }) => read(readable(sql), params ?? [], maxRows),
    async graph() {
      const [tables, foreign, uses] = await Promise.all([
        read("SELECT table_name AS name, table_type = 'VIEW' AS view, coalesce(table_rows, 0) AS `rows` FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY 1"),
        links(),
        // MariaDB has no such list, so its views show without their tables.
        read('SELECT DISTINCT view_name AS view, table_name AS `table` FROM information_schema.view_table_usage WHERE view_schema = DATABASE() AND table_schema = DATABASE()').catch(() => []),
      ]);
      return { tables: tables.map((t) => ({ ...t, view: Boolean(t.view) })), links: foreign.map((l) => ({ source: l.source, target: l.target })), uses };
    },
    async explain(sql, params) {
      readable(sql);
      if (!/^\(*\s*(select|with)\b/i.test(bare(sql).trim())) return { reads: [] };
      const [steps, all, viewList] = await Promise.all([read(`EXPLAIN ${sql}`, params ?? []), read('SELECT table_name AS name, table_rows AS n FROM information_schema.tables WHERE table_schema = DATABASE()'), views()]);
      const size = new Map(all.map((t) => [t.name, Number(t.n) || 0]));
      const isView = new Set(viewList.map((v) => v.name));
      const names = aliases(sql, all.map((t) => t.name), viewList);
      const reads = new Map();
      for (const step of steps) {
        const table = names.get(String(step.table).toLowerCase());
        if (!table || isView.has(table) || reads.get(table)?.whole) continue;
        if (['ALL', 'index'].includes(step.type)) reads.set(table, { table, [stopsEarly(sql) ? 'start' : 'whole']: true });
        else reads.set(table, { table, index: step.key === 'PRIMARY' ? 'primary key' : step.key ?? 'an index' });
      }
      const ideas = [];
      for (const { table, whole } of reads.values()) {
        if (!whole || size.get(table) < 5000) continue;
        const columns = (await read('SELECT column_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?', [table])).map((c) => c.name);
        for (const column of filtered(sql, table, columns, names, reads.size === 1)) {
          // An index only pays off when a value matches few rows.
          const [{ n }] = await read(`SELECT count(DISTINCT v) AS n FROM (SELECT ${quote(column)} AS v FROM ${quote(table)} LIMIT 1000) AS part`);
          if (n < 20) continue;
          ideas.push({ statement: `CREATE INDEX ${quote(`${table}_${column}`)} ON ${quote(table)} (${quote(column)})` });
          break;
        }
      }
      return { reads: [...reads.values()], ideas };
    },
    async health() {
      const [tables, keyless, [limits]] = await Promise.all([
        read("SELECT table_name AS `table`, coalesce(table_rows, 0) AS `rows`, coalesce(data_length + index_length, 0) AS size, coalesce(data_free, 0) AS unused FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY 3 DESC"),
        read("SELECT t.table_name AS name FROM information_schema.tables t LEFT JOIN information_schema.table_constraints c ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.constraint_type = 'PRIMARY KEY' WHERE t.table_schema = DATABASE() AND t.table_type = 'BASE TABLE' AND c.table_name IS NULL"),
        read('SELECT @@max_connections AS most'),
      ]);
      const open = Number((await read("SHOW GLOBAL STATUS LIKE 'Threads_connected'"))[0]?.Value ?? 0);
      const notes = [];
      if (open >= limits.most * 0.8) notes.push({ urgent: true, title: `${open} of ${limits.most} connections are in use`, text: 'New visitors are refused when it is full. Look for apps that open connections and keep them.' });
      if (keyless.length) notes.push({ title: `${keyless.length} ${keyless.length === 1 ? 'table has' : 'tables have'} no primary key`, text: `${keyless.slice(0, 5).map((t) => t.name).join(', ')}. Single rows are hard to find or change there, and copying to a replica gets slow.` });
      const loose = tables.filter((t) => t.unused > 100 * 2 ** 20 && t.unused > t.size);
      if (loose.length) notes.push({ title: `${loose.length} ${loose.length === 1 ? 'table is' : 'tables are'} mostly empty space`, text: `${loose.slice(0, 5).map((t) => t.table).join(', ')}. OPTIMIZE TABLE gives it back. It rebuilds the table, so pick a quiet moment.` });
      return { size: tables.reduce((n, t) => n + Number(t.size), 0), notes, biggest: tables.slice(0, 6).map((t) => ({ table: t.table, rows: Number(t.rows), size: Number(t.size) })) };
    },
    close: () => pool.end(),
  };

  try {
    const [[{ v }]] = await pool.query('SELECT VERSION() AS v');
    maria = /mariadb/i.test(v);
    if (maria) source.kind = 'mariadb';
    await listTables();
  } catch (e) {
    await pool.end().catch(() => {});
    if (e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') throw new Error(`source ${id}: this login needs an encrypted connection. Add ?ssl=true to the address, or ?allowPublicKeyRetrieval=true on a network you trust`);
    throw new Error(`source ${id}: could not connect (${e.code ?? e.message})`);
  }
  return source;
}

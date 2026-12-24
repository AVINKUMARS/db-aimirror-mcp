import { registry } from '../core/registry.js';
import { readOnlyQuery } from '../db.js';
import { POSTGRES } from '../sources/index.js';
import { indexIdeas, walk } from '../toolkit/sql.js';

const rows = async (sql, params) => (await readOnlyQuery(sql, params)).rows;
const plain = (sql) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");

// About four characters per token. Real counts differ by model and language.
const tokens = (text) => Math.ceil(text.length / 4);

// What went to the AI, and what the same rows would weigh as a plain table.
export function weigh(text, sql) {
  const sent = { tokens: tokens(text) };
  let data;
  try { data = JSON.parse(text); } catch { return sent; }
  if (!Array.isArray(data?.rows) || !data.rows.length) return sent;
  const columns = Object.keys(data.rows[0]);
  const cell = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const weight = Object.fromEntries(columns.map((c) => [c, data.rows.reduce((n, r) => n + cell(r[c]).length + 1, c.length + 1)]));
  const table = Object.values(weight).reduce((a, b) => a + b, 0);
  const [heavy, size] = Object.entries(weight).sort((a, b) => b[1] - a[1])[0];
  sent.columns = columns.length;
  sent.asTable = Math.ceil(table / 4);
  sent.summary = Boolean(sql && /\bgroup\s+by\b|\b(count|sum|avg|min|max)\s*\(/i.test(plain(sql)));
  if (columns.length > 1 && size > table * 0.4 && table > 800) sent.heavy = { column: heavy, share: Math.round((100 * size) / table) };
  return sent;
}

// Asks the planner how a finished query was read. It does not run it again,
// and it returns names and counts only: plan filters can contain values.
export async function explain({ sql, params }) {
  const [r] = await rows(`EXPLAIN (VERBOSE, FORMAT JSON) ${sql}`, params);
  const root = r['QUERY PLAN'][0].Plan;
  const reads = new Map();
  // Under a LIMIT a scan stops early, unless a step in between needs every row.
  const stops = new Set();
  const mark = (node, early) => {
    const type = node['Node Type'];
    const next = type === 'Limit' || (early && !/^(Sort|Aggregate|Hash|WindowAgg|Materialize|SetOp|Bitmap Index Scan)$/.test(type));
    if (next) stops.add(node);
    (node.Plans ?? []).forEach((child) => mark(child, next));
  };
  mark(root, false);
  let parent;
  for (const node of walk(root)) {
    if (node['Node Type'] === 'Bitmap Heap Scan') parent = `${node.Schema}.${node['Relation Name']}`;
    if (node['Node Type'] === 'Bitmap Index Scan' && parent) reads.set(parent, { table: parent, index: node['Index Name'] });
    if (!node['Relation Name']) continue;
    const table = `${node.Schema}.${node['Relation Name']}`;
    if (node['Index Name']) reads.set(table, { table, index: node['Index Name'] });
    else if (/Seq Scan/.test(node['Node Type'])) reads.set(table, { table, [stops.has(node) ? 'start' : 'whole']: true });
    else if (!reads.has(table)) reads.set(table, { table });
  }
  const names = [...plain(sql).matchAll(/(?:\bwith\s+(?:recursive\s+)?|\)\s*,\s*)(\w+)\s*(?:\([^)]*\)\s*)?as\s*(?:not\s+)?(?:materialized\s*)?\(/gi)].map((m) => m[1]);
  const { suggestions } = await indexIdeas(sql, params).catch(() => ({ suggestions: [] }));
  return {
    reads: [...reads.values()],
    temporary: names,
    ideas: suggestions.filter((s) => !/^(pg_|information_schema\.)/.test(s.table) && Number(s.table_rows) >= 5000 && s.expected_matches < Number(s.table_rows) * 0.2)
      .map(({ table, statement, tested }) => ({ table, statement, tested: tested && tested.useful })),
  };
}

// Is a slow call waiting for a lock that somebody else holds?
export async function waiting(pid) {
  const [r] = await rows('SELECT cardinality(pg_blocking_pids($1::int)) > 0 AS blocked', [pid]);
  return r.blocked;
}

async function statements() {
  const [e] = await rows(`SELECT quote_ident(n.nspname) AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE extname = 'pg_stat_statements'`);
  return e && `${e.schema}.pg_stat_statements`;
}

// Other queries on the same tables, from pg_stat_statements. Values in them
// have already been replaced with $1, $2 by PostgreSQL.
export async function others(tables) {
  const source = await statements();
  if (!source) return { missing: true };
  const names = tables.map((t) => t.split('.').pop().replace(/[^\w]/g, '.'));
  if (!names.length) return { queries: [], hidden: 0 };
  const here = 's.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())';
  const queries = await rows(`SELECT left(query, 300) AS query, calls::float8 AS calls, round(mean_exec_time::numeric, 2)::float8 AS ms, round(s.rows::numeric / greatest(calls, 1), 1)::float8 AS rows
    FROM ${source} s WHERE ${here} AND query ~* $1 AND query ~* '^\\s*(select|with|insert|update|delete)' AND query !~* 'pg_catalog|pg_class' ORDER BY calls DESC LIMIT 5`, [`\\m(${names.join('|')})\\M`]);
  const [{ hidden }] = await rows(`SELECT count(*)::int AS hidden FROM ${source} s WHERE ${here} AND query = '<insufficient privilege>'`);
  // The middle run, so one heavy report does not hide a thousand quick reads.
  let half = queries.reduce((n, q) => n + q.calls, 0) / 2;
  const typical = [...queries].sort((a, b) => a.ms - b.ms).find((q) => (half -= q.calls) <= 0)?.ms;
  return { queries, hidden, typical };
}

// The columns of one table, for opening its block. No rows, no values.
export async function describe({ schema, name, view, source: id, rows: size }) {
  if (id) {
    const columns = await registry.sources.get(id).describeTable(name);
    return { view, rows: size, size: null, columns: columns.map((c) => ({ name: c.name, type: c.type, key: Boolean(c.primaryKey), link: c.references ? `${id}:${c.references}` : null })) };
  }
  const [table] = await rows(`SELECT c.oid::int8::text AS oid, left(obj_description(c.oid, 'pg_class'), 300) AS comment, greatest(c.reltuples, 0)::float8 AS rows,
      CASE WHEN c.relkind IN ('r','p','m') THEN pg_total_relation_size(c.oid)::float8 END AS size,
      (SELECT count(*) FROM pg_index i WHERE i.indrelid = c.oid)::int AS indexes
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2`, [schema, name]);
  if (!table) return undefined;
  const { oid, ...facts } = table;
  const columns = await rows(`SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
      EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY (i.indkey)) AS key,
      (SELECT n.nspname || '.' || r.relname FROM pg_constraint k JOIN pg_class r ON r.oid = k.confrelid JOIN pg_namespace n ON n.oid = r.relnamespace
        WHERE k.contype = 'f' AND k.conrelid = a.attrelid AND a.attnum = ANY (k.conkey) ORDER BY cardinality(k.conkey), k.conname LIMIT 1) AS link
    FROM pg_attribute a WHERE a.attrelid = $1::oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [oid]);
  return { ...facts, view, columns };
}

let cached;
export function health() {
  if (!cached || Date.now() - cached.at > 20_000) {
    cached = { at: Date.now(), value: checkAll() };
    cached.value.catch(() => { cached = undefined; });
  }
  return cached.value;
}

async function checkAll() {
  const others = await Promise.all([...registry.sources.values()].map(async (s) => {
    try { return { id: s.id, kind: s.kind, ...(s.health ? await s.health() : { none: true }) }; } catch (e) { return { id: s.id, kind: s.kind, error: e.message }; }
  }));
  return { ...(POSTGRES ? await checkHealth() : {}), postgres: POSTGRES, sources: others };
}

const OURS = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'`;

// Without extra rights PostgreSQL hides what other logins do, even the type.
const CLIENTS = "datid IS NOT NULL AND usename IS NOT NULL AND coalesce(backend_type, 'client backend') = 'client backend'";

async function checkHealth() {
  const [db] = await rows(`SELECT pg_database_size(current_database())::float8 AS size,
      round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 1)::float8 AS memory,
      (SELECT count(*) FROM pg_stat_activity WHERE ${CLIENTS})::int AS connections,
      current_setting('max_connections')::int AS most_connections,
      (SELECT round(100.0 * age(datfrozenxid) / 2000000000, 1)::float8 FROM pg_database WHERE datname = current_database()) AS age
    FROM pg_stat_database WHERE datname = current_database()`);
  const [now] = await rows(`SELECT count(*) FILTER (WHERE state = 'active' AND now() - query_start > interval '10 seconds')::int AS slow,
      count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS blocked,
      count(*) FILTER (WHERE state LIKE 'idle in transaction%' AND now() - state_change > interval '1 minute')::int AS forgotten,
      count(*) FILTER (WHERE state IS NULL)::int AS hidden
    FROM pg_stat_activity WHERE datname = current_database() AND ${CLIENTS} AND pid <> pg_backend_pid()`);
  const biggest = await rows(`SELECT n.nspname || '.' || c.relname AS table, pg_total_relation_size(c.oid)::float8 AS size, greatest(c.reltuples, 0)::float8 AS rows
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND ${OURS} ORDER BY size DESC LIMIT 6`);
  const cleanup = await rows(`SELECT schemaname || '.' || relname AS table, round(100.0 * n_dead_tup / (n_live_tup + n_dead_tup))::int AS percent
    FROM pg_stat_user_tables WHERE n_dead_tup > 10000 AND n_dead_tup > 0.2 * n_live_tup ORDER BY n_dead_tup DESC LIMIT 5`);
  const scanned = await rows(`SELECT schemaname || '.' || relname AS table, seq_scan::float8 AS times, n_live_tup::float8 AS rows
    FROM pg_stat_user_tables WHERE n_live_tup > 10000 AND seq_scan > 100 AND seq_scan > coalesce(idx_scan, 0) ORDER BY seq_tup_read DESC LIMIT 5`);
  const unused = await rows(`SELECT s.schemaname || '.' || s.indexrelname AS index, pg_relation_size(s.indexrelid)::float8 AS size
    FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid
    JOIN pg_class c ON c.oid = s.indexrelid WHERE s.idx_scan = 0 AND NOT i.indisunique AND c.relpages > 128 ORDER BY c.relpages DESC LIMIT 5`);
  return { ...db, ...now, biggest, cleanup, scanned, unused };
}

import { z } from 'zod';
import { guarded, ident, ok, rows, USER_SCHEMAS } from './common.js';

// Compares the size on disk with the size the rows should need, worked out from
// the planner's statistics: 24 bytes of header and a 4 byte pointer per row,
// rounded up to 8. It reads no table, so it is fast, and it is an estimate.
const TABLES = `
  WITH width AS (
    SELECT s.schemaname, s.tablename, sum((1 - s.null_frac) * s.avg_width) AS bytes, count(*) AS columns FROM pg_stats s WHERE NOT s.inherited GROUP BY 1, 2)
  SELECT n.nspname AS schema, c.relname AS table, pg_relation_size(c.oid)::float8 AS size, c.reltuples::float8 AS rows,
    ceil(c.reltuples * (28 + 8 * ceil((w.bytes + 1) / 8)) / (8168 * coalesce(substring(array_to_string(c.reloptions, ',') FROM 'fillfactor=([0-9]+)')::float8, 100) / 100)) * 8192 AS needed,
    s.n_dead_tup::float8 AS dead_rows, greatest(s.last_vacuum, s.last_autovacuum) AS last_vacuum
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN width w ON w.schemaname = n.nspname AND w.tablename = c.relname
  LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
  WHERE c.relkind = 'r' AND ${USER_SCHEMAS} AND c.reltuples > 0 AND pg_relation_size(c.oid) >= $1
    AND w.columns = (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)`;
// Only B-tree indexes on plain columns: the width of an expression is not known.
// Equal keys are stored once since PostgreSQL 13, so this can only be too kind.
const INDEXES = `
  SELECT n.nspname AS schema, t.relname AS table, c.relname AS index, pg_relation_size(c.oid)::float8 AS size, t.reltuples::float8 AS rows, i.indisprimary OR i.indisunique AS unique,
    ceil(t.reltuples * (12 + 8 * ceil(k.bytes / 8)) / (8152 * 0.9)) * 8192 AS needed
  FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_am m ON m.oid = c.relam
  JOIN LATERAL (
    SELECT sum(s.avg_width)::float8 AS bytes, count(s.avg_width) AS known FROM unnest(i.indkey::int2[]) AS x(num)
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = x.num LEFT JOIN pg_stats s ON s.schemaname = n.nspname AND s.tablename = t.relname AND s.attname = a.attname AND NOT s.inherited) k ON true
  WHERE m.amname = 'btree' AND c.relkind = 'i' AND i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL AND k.known = i.indnatts AND ${USER_SCHEMAS} AND t.reltuples > 0 AND pg_relation_size(c.oid) >= $1`;

const size = (bytes) => (bytes < 2 ** 20 ? `${Math.round(bytes / 1024)} kB` : bytes < 2 ** 30 ? `${(bytes / 2 ** 20).toFixed(1)} MB` : `${(bytes / 2 ** 30).toFixed(1)} GB`);

export function register(mcp) {
  mcp.tool(
    'wasted_space',
    'Estimate how much disk space tables and indexes hold without using it (bloat), and how to get it back. Use it when the disk fills up or a table is larger than its rows explain. For a general health check, use database_doctor. '
    + 'Returns a summary, up to 25 tables and 25 indexes that are more than 30% unused, each with size, waste and percent, and advice with the SQL to run. It runs none of that SQL. '
    + 'It reads statistics, not the tables, so it is fast, but old statistics make it wrong. Tables that the role cannot read are missing.',
    { min_size_mb: z.number().min(0).optional().default(10).describe('Leave out tables and indexes smaller than this many megabytes. Use 0 to see all.') },
    guarded('wasted_space', async ({ min_size_mb }) => {
      const least = Math.round(min_size_mb * 2 ** 20);
      const wasted = (list) => list.map((r) => ({ ...r, waste: Math.max(0, r.size - r.needed) })).filter((r) => r.waste > r.size * 0.3).sort((a, b) => b.waste - a.waste).slice(0, 25);
      const tables = wasted(await rows(TABLES, [least]));
      const indexes = wasted(await rows(INDEXES, [least]));
      const show = (r) => ({ size: size(r.size), wasted: size(r.waste), percent: Math.round((100 * r.waste) / r.size) });
      return ok({
        summary: tables.length + indexes.length ? `About ${size([...tables, ...indexes].reduce((n, r) => n + r.waste, 0))} could be freed.` : 'Nothing stands out: less than 30% is unused everywhere.',
        tables: tables.map((r) => ({ schema: r.schema, table: r.table, ...show(r), dead_rows: r.dead_rows, last_vacuum: r.last_vacuum })),
        indexes: indexes.map((r) => ({ schema: r.schema, table: r.table, index: r.index, ...show(r), rebuild: `REINDEX INDEX CONCURRENTLY ${ident(r.schema)}.${ident(r.index)};` })),
        advice: [
          'These are estimates from statistics. Run ANALYZE first if they are old, and check with the pgstattuple extension before a big step.',
          'Free space inside a table is used again by new rows. Give it back to the disk only if the table will stay smaller.',
          tables.length ? 'VACUUM FULL gives it back but blocks all reads and writes meanwhile. pg_repack does it while people work.' : undefined,
          indexes.length ? 'REINDEX CONCURRENTLY lets reads and writes go on (PostgreSQL 12 and later), and needs room for the new index.' : undefined,
        ].filter(Boolean),
      });
    }),
  );
}

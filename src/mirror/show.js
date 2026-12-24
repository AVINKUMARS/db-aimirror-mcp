import { z } from 'zod';
import { timed } from '../clock.js';
import { registry } from '../core/registry.js';
import { readOnlyLimited } from '../db.js';
import { checkCost } from '../safety/cost.js';
import { err, ok, trimSql } from '../toolkit/common.js';
import { POSTGRES } from '../sources/index.js';
import { putTable, watchers } from './events.js';

const LIMIT = 200;

// Rows from any database, in one shape.
async function fetchRows(id, sql) {
  if (!id) {
    const text = trimSql(sql);
    await checkCost(text);
    const r = await readOnlyLimited(text, [], LIMIT);
    const numeric = r.fields.filter((f) => [20, 21, 23, 700, 701, 1700].includes(f.dataTypeID)).map((f) => f.name);
    return { rows: r.rows, columns: r.fields.map((f) => f.name), numeric, truncated: r.truncated };
  }
  const list = await timed(() => registry.sources.get(id).query(sql, [], { maxRows: LIMIT + 1 }), { source: id, sql, params: [] });
  const rows = list.slice(0, LIMIT);
  const columns = Object.keys(rows[0] ?? {});
  const isNumber = (v) => typeof v === 'number' || typeof v === 'bigint';
  return { rows, columns, truncated: list.length > LIMIT, numeric: columns.filter((c) => rows.some((r) => isNumber(r[c])) && rows.every((r) => r[c] === null || isNumber(r[c]))) };
}

// The rows go to the person. The AI gets the shape of the answer, not the data.
export function register(mcp) {
  const ids = [...registry.sources.keys()];
  const names = ids.length ? z.enum(ids) : undefined;
  const which = !ids.length ? {} : { source: POSTGRES ? names.optional().describe('Leave out for PostgreSQL, or name another source.') : ids.length === 1 ? names.default(ids[0]) : names };
  mcp.tool(
    'show_table',
    'Show the rows of a SELECT, as a table and optionally a chart, to the person on their mirror page WITHOUT sending the rows to you. You get only the row count, column names and totals of number columns. '
    + 'Prefer this when the person wants to see a list and you do not need to read it: it saves tokens and keeps the data private.',
    { ...which, sql: z.string().describe('A single SELECT.'), title: z.string().max(80).describe('A short, friendly title for the table.'),
      chart: z.enum(['bar', 'line']).optional().describe('Also draw a chart: "line" for changes over time, "bar" to compare things. Select the label first and the number second, in the order to draw them.') },
    async ({ source, sql, title, chart }) => {
      try {
        const { rows, columns, numeric, truncated } = await fetchRows(source, sql);
        putTable({ title, columns, rows: rows.map((row) => columns.map((c) => row[c])), more: truncated, chart });
        const numbers = {};
        for (const name of numeric) {
          if (/(^|_)id$/i.test(name)) continue;
          const values = rows.map((row) => row[name]).filter((v) => v !== null).map(Number);
          if (values.length) numbers[name] = { min: Math.min(...values), max: Math.max(...values), total: Number(values.reduce((a, b) => a + b, 0).toFixed(2)) };
        }
        return ok({
          shown: rows.length, more_rows_exist: truncated || undefined, columns, numbers_of_shown_rows: numbers,
          note: watchers() ? 'The person can see the table on the mirror page.' : 'Nobody has the mirror page open right now. Tell the person to open it to see the table.',
        });
      } catch (e) {
        return err(`show_table failed: ${e.message}`);
      }
    },
  );
}

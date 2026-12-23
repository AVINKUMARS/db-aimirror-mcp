import { z } from 'zod';
import { readOnlyLimited } from '../db.js';
import { checkCost } from '../safety/cost.js';
import { err, ok, trimSql } from '../toolkit/common.js';
import { putTable, watchers } from './events.js';

const LIMIT = 200;

// The rows go to the person. The AI gets the shape of the answer, not the data.
export function register(mcp) {
  mcp.tool(
    'show_table',
    'Show the rows of a SELECT to the person on their mirror page WITHOUT sending the rows to you. You get only the row count, column names and totals of number columns. '
    + 'Prefer this when the person wants to see a list and you do not need to read it: it saves tokens and keeps the data private.',
    { sql: z.string().describe('A single SELECT.'), title: z.string().max(80).describe('A short, friendly title for the table.') },
    async ({ sql, title }) => {
      try {
        const text = trimSql(sql);
        await checkCost(text);
        const r = await readOnlyLimited(text, [], LIMIT);
        const columns = r.fields.map((f) => f.name);
        putTable({ title, columns, rows: r.rows.map((row) => columns.map((c) => row[c])), more: r.truncated });
        const numbers = {};
        for (const { name, dataTypeID } of r.fields) {
          if (![20, 21, 23, 700, 701, 1700].includes(dataTypeID) || /(^|_)id$/i.test(name)) continue;
          const values = r.rows.map((row) => row[name]).filter((v) => v !== null).map(Number);
          if (values.length) numbers[name] = { min: Math.min(...values), max: Math.max(...values), total: Number(values.reduce((a, b) => a + b, 0).toFixed(2)) };
        }
        return ok({
          shown: r.rowCount, more_rows_exist: r.truncated || undefined, columns, numbers_of_shown_rows: numbers,
          note: watchers() ? 'The person can see the table on the mirror page.' : 'Nobody has the mirror page open right now. Tell the person to open it to see the table.',
        });
      } catch (e) {
        return err(`show_table failed: ${e.message}`);
      }
    },
  );
}

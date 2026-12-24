import { z } from 'zod';
import { ALLOW_WRITE, APPROVE_WRITE, MAX_ROWS } from '../db.js';
import { timed } from '../clock.js';
import { askPerson, canAsk } from '../safety/ask.js';
import { err, guarded, ok } from '../toolkit/common.js';
import { registry } from './registry.js';

const DEFAULT_SOURCE_ROWS = 1000;

// Registers what extensions and packs have added, for one session.
export function register(mcp) {
  for (const t of registry.tools) {
    if (t.changes && !ALLOW_WRITE && !APPROVE_WRITE) continue;
    mcp.tool(t.name, t.description, t.input, guarded(t.name, async (args, extra) => {
      if (t.changes && APPROVE_WRITE) {
        if (!canAsk(mcp)) return err(`${t.name}: there is no way to ask a person for approval, so nothing was done.`);
        const message = `An AI agent wants to use ${t.name}.\n\n${t.description}\n\nInput: ${JSON.stringify(args)}`;
        if (!await askPerson(mcp, extra, message, 'Allow this')) return err(`${t.name}: the person did not approve, so nothing was done.`);
      }
      return ok(await t.handler(args));
    }));
  }

  if (!registry.sources.size) return;
  const ids = [...registry.sources.keys()];
  const choice = z.enum(ids).describe('Which source to read.');
  const source = ids.length === 1 ? choice.default(ids[0]) : choice;
  const kinds = [...registry.sources.values()].map((s) => `${s.id} (${s.kind})`).join(', ');

  mcp.tool('source_tables', `List the tables of a connected source: ${kinds}.`, { source },
    guarded('source_tables', async (a) => ok({ source: a.source, tables: await timed(() => registry.sources.get(a.source).listTables()) })));

  mcp.tool('source_describe', 'Describe the columns of a table in a connected source.', { source, table: z.string() },
    guarded('source_describe', async (a) => ok({ source: a.source, table: a.table, columns: await timed(() => registry.sources.get(a.source).describeTable(a.table)) })));

  mcp.tool('source_query', `Run one read-only query on a connected source: ${kinds}. Use the query language of that source.`,
    { source, query: z.string(), params: z.array(z.any()).optional() },
    guarded('source_query', async (a) => {
      const limit = MAX_ROWS || DEFAULT_SOURCE_ROWS;
      const list = await timed(() => registry.sources.get(a.source).query(a.query, a.params ?? [], { maxRows: limit + 1 }), { source: a.source, sql: a.query, params: a.params ?? [] });
      return ok({ source: a.source, rowCount: Math.min(list.length, limit), truncated: list.length > limit || undefined, rows: list.slice(0, limit) });
    }));
}

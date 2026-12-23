import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { readOnlyQuery } from '../db.js';
import { checkCost } from '../safety/cost.js';
import { guarded, ok, trimSql } from './common.js';

export const KNOWLEDGE_FILE = process.env.KNOWLEDGE_FILE || '';

const named = z.object({ name: z.string(), description: z.string().optional(), sql: z.string() }).strict();
const Knowledge = z.object({
  glossary: z.array(z.object({ term: z.string(), meaning: z.string() }).strict()).default([]),
  metrics: z.array(named).default([]),
  queries: z.array(named).default([]),
  rules: z.array(named).default([]),
}).strict();

const load = () => Knowledge.parse(JSON.parse(readFileSync(KNOWLEDGE_FILE, 'utf8')));

export function register(mcp) {
  if (!KNOWLEDGE_FILE) return;
  load(); // a broken file should stop the server, not surprise someone later

  mcp.tool(
    'business_knowledge',
    'Look up what business words mean here, and the metric definitions and queries a person has already checked. Use it before writing your own SQL for a business question.',
    { search: z.string().optional().describe('Leave empty to list everything.') },
    guarded('business_knowledge', async ({ search }) => {
      const k = load();
      const terms = (search || '').toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (x) => !terms.length || terms.some((t) => JSON.stringify(x).toLowerCase().includes(t));
      return ok({ glossary: k.glossary.filter(hit), metrics: k.metrics.filter(hit), queries: k.queries.filter(hit) });
    }),
  );

  mcp.tool(
    'run_saved_query',
    'Run a metric or query from business_knowledge by name. Prefer this to rewriting it.',
    { name: z.string(), params: z.array(z.any()).optional() },
    guarded('run_saved_query', async ({ name, params }) => {
      const k = load();
      const q = [...k.metrics, ...k.queries].find((x) => x.name === name);
      if (!q) throw new Error(`there is no saved query called ${name}`);
      await checkCost(q.sql, params);
      const r = await readOnlyQuery(q.sql, params);
      return ok({ name, rowCount: r.rowCount, rows: r.rows });
    }),
  );

  mcp.tool(
    'run_quality_rules',
    'Run the data quality rules a person has defined. Each rule selects rows that should not exist, so zero means it passed.',
    {},
    guarded('run_quality_rules', async () => {
      const results = [];
      for (const rule of load().rules) {
        try {
          const r = await readOnlyQuery(`SELECT count(*) AS n FROM (${trimSql(rule.sql)}\n) x`);
          results.push({ name: rule.name, description: rule.description, passed: r.rows[0].n === '0', bad_rows: r.rows[0].n });
        } catch (e) {
          results.push({ name: rule.name, description: rule.description, passed: false, error: e.message });
        }
      }
      return ok({ passed: results.filter((r) => r.passed).length, total: results.length, results });
    }),
  );
}

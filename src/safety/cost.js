import { readOnlyQuery } from '../db.js';

export const MAX_QUERY_COST = Number(process.env.MAX_QUERY_COST || 0);

export const stripComments = (sql) => sql.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '');

// Asks the planner for its estimate without running the statement, and throws
// if it is above MAX_QUERY_COST. With strict, a statement that cannot be
// estimated is refused, except SHOW and plain EXPLAIN.
export async function checkCost(sql, params, { strict = true, limit = MAX_QUERY_COST } = {}) {
  if (!limit) return;
  const body = stripComments(sql);
  if (/^show\b/i.test(body)) return;
  if (/^explain\b/i.test(body) && !/\banaly[sz]e\b/i.test(body)) return;
  let plan;
  try {
    const r = await readOnlyQuery(`EXPLAIN (FORMAT JSON) ${sql}`, params);
    plan = r.rows[0]['QUERY PLAN'][0].Plan;
  } catch (e) {
    if (!strict) return;
    throw new Error(`the cost of this statement could not be estimated: ${e.message}`);
  }
  if (plan['Total Cost'] > limit) {
    throw new Error(
      `blocked before running: estimated cost ${Math.round(plan['Total Cost'])} is above the limit of ${limit} `
      + `(about ${plan['Plan Rows']} rows). Add a more selective WHERE clause or a LIMIT, or use explain to see the plan.`,
    );
  }
}

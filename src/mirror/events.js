import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { registry } from '../core/registry.js';
import { clock } from '../clock.js';
import { readOnlyQuery } from '../db.js';
import { maskText as builtInMask } from '../safety/mask.js';
import { POSTGRES } from '../sources/index.js';
import { explain, waiting, weigh } from './insight.js';

export const MIRROR = process.env.MIRROR === 'true';
// Lets the AI show rows to the person without reading them itself.
export const MIRROR_RESULTS = MIRROR && process.env.MIRROR_RESULTS === 'true';

const KEEP = 500;
const steps = [];
const current = new AsyncLocalStorage();
export const live = new EventEmitter();
live.setMaxListeners(0);
let counter = 0;

// The mirror always masks, even when MASK_PII is off: more people may see it.
const clean = (text, max) => {
  const masked = registry.masks.reduce((t, mask) => String(mask(t)), builtInMask(String(text ?? '')));
  return masked.length > max ? `${masked.slice(0, max)}...` : masked;
};

let graph;
let loadedAt = 0;
export async function loadGraph() {
  if (graph && Date.now() - loadedAt < 60_000) return graph;
  const parts = await Promise.all([...(POSTGRES ? [postgresGraph()] : []), ...[...registry.sources.values()].map((s) => sourceGraph(s).catch(() => EMPTY))]);
  graph = Object.fromEntries(['tables', 'links', 'uses'].map((k) => [k, parts.flatMap((p) => p[k])]));
  loadedAt = Date.now();
  return graph;
}

const EMPTY = { tables: [], links: [], uses: [] };

// Tables of a source are named source:table. Only listTables() is required:
// sizes, links and views appear when the source offers graph().
export async function sourceGraph(source) {
  const id = (name) => `${source.id}:${name}`;
  const { tables, links = [], uses = [] } = source.graph ? await source.graph() : { tables: await source.listTables() };
  return {
    tables: tables.map((t) => ({ id: id(t.name), schema: source.id, name: t.name, rows: Number(t.rows) || 0, view: Boolean(t.view ?? t.type === 'view'), source: source.id })),
    links: links.map((l) => ({ source: id(l.source), target: id(l.target) })),
    uses: uses.map((u) => ({ view: id(u.view), table: id(u.table) })),
  };
}

async function postgresGraph() {
  const { rows: tables } = await readOnlyQuery(`
    SELECT n.nspname AS schema, c.relname AS name, greatest(c.reltuples, 0)::float8 AS rows, c.relkind IN ('v','m') AS view
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p','v','m','f') AND NOT c.relispartition AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
    ORDER BY c.reltuples DESC, 1, 2 LIMIT 5000`);
  const { rows: links } = await readOnlyQuery(`
    SELECT DISTINCT a.nspname || '.' || c.relname AS source, b.nspname || '.' || r.relname AS target
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace a ON a.oid = c.relnamespace
    JOIN pg_class r ON r.oid = k.confrelid JOIN pg_namespace b ON b.oid = r.relnamespace WHERE k.contype = 'f'`);
  const { rows: uses } = await readOnlyQuery(`
    SELECT DISTINCT vn.nspname || '.' || v.relname AS view, tn.nspname || '.' || t.relname AS table
    FROM pg_rewrite r JOIN pg_class v ON v.oid = r.ev_class AND v.relkind IN ('v','m') JOIN pg_namespace vn ON vn.oid = v.relnamespace
    JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid AND d.refclassid = 'pg_class'::regclass AND d.refobjid <> v.oid
    JOIN pg_class t ON t.oid = d.refobjid AND t.relkind IN ('r','p','v','m','f') JOIN pg_namespace tn ON tn.oid = t.relnamespace
    WHERE vn.nspname NOT LIKE 'pg\\_%' AND vn.nspname <> 'information_schema' AND tn.nspname NOT LIKE 'pg\\_%'`);
  return { tables: tables.map((t) => ({ id: `${t.schema}.${t.name}`, ...t })), links, uses };
}

// Finds the known tables that a call mentions. It reads names, it does not
// fully parse SQL, so a table hidden inside a view or function is not shown.
export function tablesIn(args, everything) {
  const found = new Set();
  const tables = everything.filter((t) => t.source === args?.source);
  const add = (schema, name) => {
    if (args.source) { // other databases have their own rules for names
      const same = (t) => [name, `${schema}.${name}`].some((n) => t.name.toLowerCase() === n.toLowerCase());
      const hit = tables.find(same);
      if (hit) found.add(hit.id);
      return;
    }
    const hit = tables.find((t) => t.name === name && (schema ? t.schema === schema : t.schema === 'public')) ?? (schema ? undefined : tables.find((t) => t.name === name));
    if (hit) found.add(hit.id);
  };
  if (args?.table && typeof args.table === 'string') add(args.schema, args.table);
  for (const key of ['sql', 'sql_a', 'sql_b', 'query']) {
    if (typeof args?.[key] !== 'string') continue;
    const sql = args[key].replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, ' ');
    const text = args.source ? sql.replace(/`([^`]+)`|\[([^\]]+)\]/g, (_, a, b) => `"${a ?? b}"`) : sql;
    for (const m of text.matchAll(/\b(?:from|join|into|update|table|only|on|,)\s*(?:(?:"([^"]+)"|(\w+))\s*\.\s*)?(?:"([^"]+)"|(\w+))/gi)) {
      add(m[1] ?? m[2]?.toLowerCase(), m[3] ?? m[4]?.toLowerCase());
    }
  }
  return [...found];
}

const publish = (step) => live.emit('step', step);

const shownTables = new Map();
export const watchers = () => live.listenerCount('step') > 0;
export const tableOf = (id) => shownTables.get(id);
export function putTable({ title, columns, rows, more, chart }) {
  const step = current.getStore();
  if (!step) return;
  const cell = (v) => (v === null || v === undefined ? null : clean(v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : v, 200));
  shownTables.set(step.id, { title: clean(title, 80), columns, rows: rows.map((r) => r.map(cell)), more, chart });
  if (shownTables.size > 20) shownTables.delete(shownTables.keys().next().value);
  step.shown = rows.length;
  step.chart = chart;
  step.why ||= clean(title, 80);
}

const READS = new Set(['source_query', 'query', 'sample_rows', 'row_count', 'find_text', 'run_saved_query', 'show_table']);

async function explainSource({ source: id, sql, params }) {
  const source = registry.sources.get(id);
  if (!source?.explain) return undefined;
  const { reads = [], ideas = [] } = await source.explain(sql, params);
  return { reads: reads.map((r) => ({ ...r, table: `${id}:${r.table}` })), temporary: [], ideas };
}

// Runs after the answer has gone to the AI, so it adds no delay.
async function lookCloser(step, last) {
  try {
    step.plan = last.source ? await explainSource(last) : await explain(last);
    if (!step.plan) return;
    publish(step);
  } catch { /* the plan is extra: without it the step is still complete */ }
}

export async function watch({ tool, args, client, session }, run) {
  if (!MIRROR) return run();
  const { tables } = await loadGraph().catch(() => ({ tables: [] }));
  const step = {
    id: ++counter,
    time: new Date().toISOString(),
    tool,
    client: clean(client ?? 'unknown', 60),
    session: session ? session.slice(0, 8) : 'local',
    why: clean(args?.why ?? args?.reason, 300),
    detail: clean(args?.sql ?? args?.sql_a ?? (args?.source ? args.query : undefined) ?? JSON.stringify(Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => k !== 'why' && k !== 'reason'))), 2000),
    changes: ['execute', 'execute_tx', 'insert_row', 'update_rows', 'delete_rows', 'upsert_row', 'truncate', 'apply_migration', 'change_with_approval', 'cancel_query'].includes(tool)
      || registry.tools.some((t) => t.name === tool && t.changes),
    tables: tablesIn(args, tables),
    source: registry.sources.has(args?.source) ? args.source : undefined,
    state: 'running',
  };
  steps.push(step);
  if (steps.length > KEEP) steps.shift();
  publish(step);
  const started = Date.now();
  const call = { ms: 0 };
  const slow = setInterval(async () => {
    if (step.state !== 'running') return;
    const blocked = call.pid ? await waiting(call.pid).catch(() => false) : false;
    if (step.state !== 'running') return;
    step.slow = blocked ? 'blocked' : 'working';
    publish(step);
  }, 3000);
  const result = await clock.run(call, () => current.run(step, run)).finally(() => clearInterval(slow));
  step.ms = Date.now() - started;
  step.db = Math.round(call.ms * 10) / 10;
  delete step.slow;
  step.state = result.isError ? 'stopped' : 'done';
  const text = result.content?.[0]?.text ?? '';
  if (result.isError) step.message = clean(text, 400);
  else {
    const answer = result.content.map((c) => c.text ?? '').join('');
    step.sent = weigh(result.content.length === 1 ? answer : `${answer} `, call.last?.sql);
    // Counts and table names only. Rows never reach the mirror.
    try {
      const data = JSON.parse(text);
      if (Number.isInteger(data.rowCount)) step.rows = data.rowCount;
      if (tool === 'search_schema') step.tables = data.matches.slice(0, 5).map((m) => `${m.schema}.${m.table}`);
    } catch { /* not JSON, such as CSV */ }
  }
  publish(step);
  if (!result.isError && call.last && READS.has(tool)) setImmediate(() => clock.exit(() => lookCloser(step, call.last)));
  return result;
}

// Marks the current step while a person decides.
export async function whileWaiting(ask) {
  const step = current.getStore();
  if (!step) return ask();
  step.state = 'waiting';
  const since = Date.now();
  publish(step);
  try {
    return await ask();
  } finally {
    step.waited = Date.now() - since;
    step.state = 'running';
    publish(step);
  }
}

// The text itself stays out of the mirror: the step only says that it was there.
export function markOrders() {
  const step = current.getStore();
  if (step) step.orders = true;
}

export const history = () => steps;

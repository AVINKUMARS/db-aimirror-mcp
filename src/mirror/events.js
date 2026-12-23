import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { registry } from '../core/registry.js';
import { readOnlyQuery } from '../db.js';
import { maskText as builtInMask } from '../safety/mask.js';

export const MIRROR = process.env.MIRROR === 'true';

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
  const { rows: tables } = await readOnlyQuery(`
    SELECT n.nspname AS schema, c.relname AS name, greatest(c.reltuples, 0)::float8 AS rows, c.relkind IN ('v','m') AS view
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p','v','m','f') AND NOT c.relispartition AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
    ORDER BY c.reltuples DESC, 1, 2 LIMIT 5000`);
  const { rows: links } = await readOnlyQuery(`
    SELECT DISTINCT a.nspname || '.' || c.relname AS source, b.nspname || '.' || r.relname AS target
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace a ON a.oid = c.relnamespace
    JOIN pg_class r ON r.oid = k.confrelid JOIN pg_namespace b ON b.oid = r.relnamespace WHERE k.contype = 'f'`);
  graph = { tables: tables.map((t) => ({ id: `${t.schema}.${t.name}`, ...t })), links };
  loadedAt = Date.now();
  return graph;
}

// Finds the known tables that a call mentions. It reads names, it does not
// fully parse SQL, so a table hidden inside a view or function is not shown.
export function tablesIn(args, tables) {
  const found = new Set();
  const add = (schema, name) => {
    const hit = tables.find((t) => t.name === name && (schema ? t.schema === schema : t.schema === 'public')) ?? (schema ? undefined : tables.find((t) => t.name === name));
    if (hit) found.add(hit.id);
  };
  if (args?.table && typeof args.table === 'string') add(args.schema, args.table);
  for (const key of ['sql', 'sql_a', 'sql_b']) {
    if (typeof args?.[key] !== 'string') continue;
    const sql = args[key].replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, ' ');
    for (const m of sql.matchAll(/\b(?:from|join|into|update|table|only|on|,)\s*(?:(?:"([^"]+)"|(\w+))\s*\.\s*)?(?:"([^"]+)"|(\w+))/gi)) {
      add(m[1] ?? m[2]?.toLowerCase(), m[3] ?? m[4]?.toLowerCase());
    }
  }
  return [...found];
}

const publish = (step) => live.emit('step', step);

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
    detail: clean(args?.sql ?? args?.sql_a ?? JSON.stringify(Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => k !== 'why' && k !== 'reason'))), 2000),
    changes: ['execute', 'execute_tx', 'insert_row', 'update_rows', 'delete_rows', 'upsert_row', 'truncate', 'apply_migration', 'change_with_approval', 'cancel_query'].includes(tool)
      || registry.tools.some((t) => t.name === tool && t.changes),
    tables: tablesIn(args, tables),
    state: 'running',
  };
  steps.push(step);
  if (steps.length > KEEP) steps.shift();
  publish(step);
  const started = Date.now();
  const result = await current.run(step, run);
  step.ms = Date.now() - started;
  step.state = result.isError ? 'stopped' : 'done';
  const text = result.content?.[0]?.text ?? '';
  if (result.isError) step.message = clean(text, 400);
  else {
    // Counts and table names only. Rows never reach the mirror.
    try {
      const data = JSON.parse(text);
      if (Number.isInteger(data.rowCount)) step.rows = data.rowCount;
      if (tool === 'search_schema') step.tables = data.matches.slice(0, 5).map((m) => `${m.schema}.${m.table}`);
    } catch { /* not JSON, such as CSV */ }
  }
  publish(step);
  return result;
}

// Marks the current step while a person decides.
export async function whileWaiting(ask) {
  const step = current.getStore();
  if (!step) return ask();
  step.state = 'waiting';
  publish(step);
  try {
    return await ask();
  } finally {
    step.state = 'running';
    publish(step);
  }
}

export const history = () => steps;

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tablesIn } from '../src/mirror/events.js';
import { series, ticks } from '../src/mirror/public/chart.js';
import { report } from '../src/mirror/public/report.js';
import { usage } from '../src/mirror/public/usage.js';
import { arrange, choose, findTables, inside, layersOf, pace, pick, settle } from '../src/mirror/public/space.js';
import { aim, LAND, leap, react, REACT_MS, REACTIONS } from '../src/mirror/public/wolf.js';

const url = process.env.TEST_DATABASE_URL;
const PORT = 3977;
const base = `http://127.0.0.1:${PORT}`;
const db = new pg.Client({ connectionString: url });
let server;

const start = async (env, port) => {
  const child = spawn('node', ['src/server.js'], { env: { ...process.env, DATABASE_URL: url, PORT: String(port), MCP_API_KEY: 'agent', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) {
    try { await fetch(`http://127.0.0.1:${port}/health`); return child; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
};
const connect = async (port) => {
  const client = new Client({ name: 'mirror-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { 'x-api-key': 'agent' } } }));
  return client;
};
async function steps() {
  const stop = new AbortController();
  const res = await fetch(`${base}/mirror/steps`, { headers: { 'x-mirror-key': 'watcher' }, signal: stop.signal });
  const { value } = await res.body.getReader().read();
  stop.abort();
  return new TextDecoder().decode(value).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

before(async () => {
  await db.connect();
  await db.query('DROP TABLE IF EXISTS mirror_notes; CREATE TABLE mirror_notes (id int, body text)');
  await db.query("INSERT INTO mirror_notes VALUES (1, 'row-content-must-stay-private')");
  await db.query(`DROP TABLE IF EXISTS mirror_big, mirror_wide CASCADE; CREATE TABLE mirror_big (id int PRIMARY KEY, owner_id int, amount int);
    INSERT INTO mirror_big SELECT g, g % 9000, g FROM generate_series(1, 20000) g; CREATE TABLE mirror_wide (body text); ALTER TABLE mirror_wide ALTER body SET STORAGE EXTERNAL; INSERT INTO mirror_wide SELECT repeat('x', 9000000); CREATE VIEW mirror_view AS SELECT owner_id, sum(amount) AS total FROM mirror_big GROUP BY 1; ANALYZE mirror_big`);
  server = await start({ MIRROR: 'true', MIRROR_KEY: 'watcher', MIRROR_RESULTS: 'true', ALLOW_WRITE: 'false' }, PORT);
});
after(async () => {
  server?.kill();
  await db.query('DROP TABLE IF EXISTS mirror_notes; DROP TABLE IF EXISTS mirror_big, mirror_wide CASCADE');
  await db.end();
});

test('the page is open but its data needs the mirror key, not the agent key', async () => {
  const page = await fetch(`${base}/mirror/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  for (const path of ['graph', 'steps', 'health', 'steps/1/others', 'steps/1/table', 'tables/public.mirror_big']) {
    assert.equal((await fetch(`${base}/mirror/${path}`)).status, 401);
    assert.equal((await fetch(`${base}/mirror/${path}`, { headers: { 'x-mirror-key': 'agent' } })).status, 401);
    assert.equal((await fetch(`${base}/mirror/${path}?key=watcher`)).status, 401);
  }
});

test('the mirror key cannot reach the database tools', async () => {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'x-api-key': 'watcher', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
});

test('a step shows the reason, tables and row count, but no rows', async () => {
  const client = await connect(PORT);
  const { tools } = await client.listTools();
  assert.ok(tools.find((t) => t.name === 'query').inputSchema.properties.why);
  const sql = "SELECT * FROM mirror_notes WHERE body <> 'asha@example.com'";
  const result = await client.callTool({ name: 'query', arguments: { sql, why: 'Read the notes' } });
  assert.match(result.content[0].text, /row-content-must-stay-private/);
  const all = await steps();
  const step = all.at(-1);
  assert.equal(step.why, 'Read the notes');
  assert.equal(step.state, 'done');
  assert.equal(step.rows, 1);
  assert.deepEqual(step.tables, ['public.mirror_notes']);
  assert.doesNotMatch(JSON.stringify(all), /row-content-must-stay-private|asha@example\.com/);
  await client.close();
});

test('a refused change is shown as stopped, with the cause', async () => {
  const client = await connect(PORT);
  await client.callTool({ name: 'query', arguments: { sql: 'DELETE FROM mirror_notes' } });
  const step = (await steps()).at(-1);
  assert.equal(step.state, 'stopped');
  assert.match(step.message, /read-only/);
  await client.close();
});

test('the mirror is off by default', async () => {
  const child = await start({ MIRROR: '', MIRROR_KEY: '' }, 3978);
  try {
    assert.equal((await fetch('http://127.0.0.1:3978/mirror/')).status, 404);
    const client = await connect(3978);
    const { tools } = await client.listTools();
    assert.equal(tools.find((t) => t.name === 'query').inputSchema.properties.why, undefined);
    await client.close();
  } finally { child.kill(); }
});

test('over HTTP the server refuses to start without a mirror key', async () => {
  const child = spawn('node', ['src/server.js'], { env: { ...process.env, DATABASE_URL: url, PORT: '3979', MCP_API_KEY: 'agent', MIRROR: 'true', MIRROR_KEY: '' }, stdio: 'ignore' });
  assert.equal(await new Promise((r) => child.on('exit', r)), 1);
});

test('with stdio the mirror runs beside the agent and prints its link on stderr', async () => {
  const transport = new StdioClientTransport({ command: 'node', args: ['src/server.js', '--stdio'], env: { ...process.env, DATABASE_URL: url, MIRROR: 'true', MIRROR_KEY: '', MIRROR_PORT: '3980' }, stderr: 'pipe' });
  let printed = '';
  transport.stderr.on('data', (d) => { printed += d; });
  const client = new Client({ name: 'local', version: '1' });
  await client.connect(transport);
  await client.callTool({ name: 'list_tables', arguments: {} });
  const key = printed.match(/#key=([0-9a-f]{32})/)?.[1];
  assert.ok(key, printed);
  assert.equal((await fetch('http://127.0.0.1:3980/mirror/graph', { headers: { 'x-mirror-key': key } })).status, 200);
  await client.close();
});

test('tables are found in SQL, not in comments or text', () => {
  const tables = [['public', 'orders'], ['public', 'items'], ['sales', 'orders'], ['public', 'Odd Name'], ['sales', 'leads']].map(([schema, name]) => ({ schema, name, id: `${schema}.${name}` }));
  assert.deepEqual(tablesIn({ sql: 'SELECT * FROM orders o JOIN "Odd Name" n ON true' }, tables), ['public.orders', 'public.Odd Name']);
  assert.deepEqual(tablesIn({ sql: 'UPDATE sales.orders SET a = 1' }, tables), ['sales.orders']);
  assert.deepEqual(tablesIn({ sql: "SELECT 'from items' -- from items\nFROM leads" }, tables), ['sales.leads']);
  assert.deepEqual(tablesIn({ schema: 'public', table: 'items' }, tables), ['public.items']);
});

test('a large database is reduced to the tables in use and their neighbours', () => {
  const tables = Array.from({ length: 900 }, (_, i) => ({ id: `public.t${i}`, name: `t${i}`, schema: 'public', rows: 900 - i, view: false }));
  const graph = { tables, links: [{ source: 'public.t800', target: 'public.t850' }, { source: 'public.t1', target: 'public.t2' }] };
  const seen = choose(graph, ['public.t800', 'public.unknown']);
  const ids = seen.tables.map((x) => x.id);
  assert.deepEqual(ids, ['public.t800', 'public.t850']);
  assert.equal(choose(graph, []).tables.length, 24);
  assert.deepEqual(choose(graph, ['public.t800'], { only: true }).tables.map((x) => x.id), ['public.t800']);
  assert.deepEqual(choose(graph, [], { only: true }).tables, []);
  const world = arrange(seen);
  assert.ok(world.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.z)));
  assert.ok(world.byId.has('public.t800'));
});

const read = async (path) => (await fetch(`${base}/mirror/${path}`, { headers: { 'x-mirror-key': 'watcher' } })).json();
async function run(name, args) {
  const client = await connect(PORT);
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  await new Promise((r) => setTimeout(r, 400)); // the plan is looked up after the answer
  return { result, step: (await steps()).at(-1) };
}

test('a step reports time, tokens and how the data was read', async () => {
  const slow = await run('query', { sql: 'SELECT id, amount FROM mirror_big WHERE owner_id = 5 AND amount <> 987654' });
  assert.ok(slow.step.db > 0 && slow.step.db <= slow.step.ms + 1);
  assert.ok(slow.step.sent.tokens > 0);
  assert.deepEqual(slow.step.plan.reads, [{ table: 'public.mirror_big', whole: true }]);
  assert.match(slow.step.plan.ideas[0].statement, /mirror_big" \("owner_id"/);
  assert.doesNotMatch(JSON.stringify(slow.step.plan), /987654/);
  const quick = await run('query', { sql: 'SELECT amount FROM mirror_big WHERE id = $1', params: [7] });
  assert.equal(quick.step.plan.reads[0].index, 'mirror_big_pkey');
  assert.deepEqual(quick.step.plan.ideas, []);
  const some = await run('query', { sql: 'SELECT * FROM mirror_big LIMIT 3' });
  assert.equal(some.step.plan.reads[0].start, true);
  const sorted = await run('query', { sql: 'SELECT * FROM mirror_big ORDER BY amount LIMIT 3' });
  assert.equal(sorted.step.plan.reads[0].whole, true);
});

test('views and temporary results are traced to real tables', async () => {
  const { step } = await run('query', { sql: 'WITH top AS (SELECT * FROM mirror_view), rest AS (SELECT 1) SELECT count(*) FROM top' });
  assert.deepEqual(step.tables, ['public.mirror_view']);
  assert.deepEqual(step.plan.reads.map((r) => r.table), ['public.mirror_big']);
  assert.deepEqual(step.plan.temporary, ['top', 'rest']);
  assert.ok((await read('graph')).uses.some((u) => u.view === 'public.mirror_view' && u.table === 'public.mirror_big'));
});

test('show_table gives rows to the person and only a summary to the AI', async () => {
  const { result, step } = await run('show_table', { sql: 'SELECT id, body FROM mirror_notes', title: 'Notes' });
  assert.doesNotMatch(JSON.stringify(result), /row-content-must-stay-private/);
  assert.equal(JSON.parse(result.content[0].text).shown, 1);
  assert.doesNotMatch(JSON.stringify(step), /row-content-must-stay-private/);
  assert.deepEqual(await read(`steps/${step.id}/table`), { title: 'Notes', columns: ['id', 'body'], rows: [['1', 'row-content-must-stay-private']], more: false });
  const change = await run('show_table', { sql: 'DELETE FROM mirror_notes RETURNING *', title: 'x' });
  assert.equal(change.step.state, 'stopped');
});

test('a query behind a lock is reported as stuck while it waits', async () => {
  await db.query('BEGIN; LOCK mirror_notes');
  const client = await connect(PORT);
  const call = client.callTool({ name: 'query', arguments: { sql: 'SELECT count(*) FROM mirror_notes' } });
  try {
    await new Promise((r) => setTimeout(r, 3800));
    assert.equal((await steps()).at(-1).slow, 'blocked');
  } finally { await db.query('ROLLBACK'); }
  await call;
  assert.equal((await steps()).at(-1).slow, undefined);
  await client.close();
});

test('health answers with sizes and counts', async () => {
  const d = await read('health');
  assert.ok(d.size > 0 && d.most_connections > 0 && Array.isArray(d.biggest));
  const sizes = d.biggest.map((t) => t.size);
  assert.deepEqual(sizes, [...sizes].sort((x, y) => y - x));
  assert.equal(d.biggest[0].table, 'public.mirror_wide');
  const { step } = await run('query', { sql: 'SELECT count(*) FROM mirror_big' });
  const o = await read(`steps/${step.id}/others`);
  assert.ok(o.missing || Array.isArray(o.queries));
});

test('health counts other logins and says what it cannot see', async () => {
  await db.query("DROP ROLE IF EXISTS mirror_plain; CREATE ROLE mirror_plain LOGIN PASSWORD 'x'");
  const plain = new URL(url);
  plain.username = 'mirror_plain';
  plain.password = 'x';
  const child = await start({ MIRROR: 'true', MIRROR_KEY: 'watcher', DATABASE_URL: plain.href }, 3981);
  try {
    const d = await (await fetch('http://127.0.0.1:3981/mirror/health', { headers: { 'x-mirror-key': 'watcher' } })).json();
    assert.ok(d.connections >= 2, JSON.stringify(d));
    assert.ok(d.hidden >= 1, JSON.stringify(d));
  } finally {
    child.kill();
    await new Promise((r) => child.on('exit', r));
    await db.query('DROP ROLE mirror_plain');
  }
});

test('queries that run side by side count once', async () => {
  const { step } = await run('describe_table', { schema: 'public', table: 'mirror_big' });
  assert.ok(step.db <= step.ms + 1, `${step.db} of ${step.ms}`);
});

test('no index ideas for system tables', async () => {
  const { step } = await run('query', { sql: "SELECT count(*) FROM pg_attribute WHERE attlen = 77" });
  assert.deepEqual(step.plan.ideas, []);
});

test('a table name moves to a free place instead of disappearing', () => {
  const taken = [{ x: 100, y: 100, w: 80, h: 20 }];
  const clear = (r) => taken.every((u) => r.x > u.x + u.w || r.x + r.w < u.x || r.y > u.y + u.h || r.y + r.h < u.y);
  const area = { width: 400, bottom: 300 };
  const moved = { x: 110, y: 100, w: 80, h: 20 };
  assert.equal(settle(moved, clear, area, 5), true);
  assert.deepEqual([moved.x, moved.y], [110, 122]);
  const aside = { x: 160, y: 100, w: 80, h: 20 };
  assert.equal(settle(aside, clear, area, 5), true);
  assert.deepEqual([aside.x, aside.y], [192, 100]);
  assert.equal(settle({ x: 110, y: 100, w: 80, h: 20 }, clear, area, 0), false);
  const edge = { x: -30, y: 290, w: 80, h: 20 };
  assert.equal(settle(edge, clear, area, 5), true);
  assert.deepEqual([edge.x, edge.y], [4, 280]);
});

test('an open table shows its columns, keys and links, but no rows', async () => {
  await db.query('DROP TABLE IF EXISTS mirror_child; CREATE TABLE mirror_child (id int PRIMARY KEY, big_id int REFERENCES mirror_big, note text)');
  try {
    const child = await (await start({ MIRROR: 'true', MIRROR_KEY: 'watcher' }, 3983).then(async (server2) => {
      try { return await fetch('http://127.0.0.1:3983/mirror/tables/public.mirror_child', { headers: { 'x-mirror-key': 'watcher' } }); } finally { setTimeout(() => server2.kill(), 200); }
    })).json();
    assert.deepEqual(child.columns.map(({ name, type, key, link }) => [name, type, key, link]), [['id', 'integer', true, null], ['big_id', 'integer', false, 'public.mirror_big'], ['note', 'text', false, null]]);
  } finally { await db.query('DROP TABLE mirror_child'); }
  const notes = await read('tables/public.mirror_notes');
  assert.doesNotMatch(JSON.stringify(notes), /row-content-must-stay-private/);
  for (const id of ['public.nothing', 'pg_catalog.pg_authid']) {
    assert.equal((await fetch(`${base}/mirror/tables/${id}`, { headers: { 'x-mirror-key': 'watcher' } })).status, 404);
  }
});

test('the pointer finds what lies on top', () => {
  const square = (x) => [[x, 0], [x + 10, 0], [x + 10, 10], [x, 10]];
  assert.equal(inside(square(0), 5, 5), true);
  assert.equal(inside(square(0), 15, 5), false);
  const targets = [{ id: 'back', faces: [square(0)] }, { id: 'front', faces: [square(5)] }, { id: 'ball', x: 30, y: 5, r: 4 }];
  assert.deepEqual([pick(targets, 7, 5)?.id, pick(targets, 2, 5)?.id, pick(targets, 32, 5)?.id, pick(targets, 60, 5)], ['front', 'back', 'ball', undefined]);
});

test('a wide table keeps its used columns and keys in view', () => {
  const columns = Array.from({ length: 40 }, (_, i) => ({ name: `c${i}`, used: i === 30 ? 2 : 0, key: i === 0, link: i === 20 ? 'public.x' : null }));
  const seen = layersOf(columns, 6).map((c) => c.name);
  assert.equal(seen.length, 6);
  assert.deepEqual(seen.filter((n) => ['c0', 'c20', 'c30'].includes(n)), ['c0', 'c20', 'c30']);
});

test('the wolf flies away from the pull, to the table in that direction', () => {
  const spots = [{ id: 'left', x: 0, y: 100 }, { id: 'right', x: 400, y: 100 }, { id: 'far right', x: 700, y: 100 }];
  const start = { x: 200, y: 100 };
  assert.equal(aim(start, { x: 210, y: 100 }, spots), undefined);
  assert.equal(aim(start, { x: 260, y: 100 }, spots), 'left');
  assert.equal(aim(start, { x: 140, y: 100 }, spots), 'right');
  assert.equal(aim(start, { x: 40, y: 100 }, spots), 'far right');
  assert.equal(leap(0).fly, 0);
  assert.equal(leap(LAND).fly, 1);
  for (const kind of REACTIONS) {
    assert.ok(REACT_MS[kind] > 0);
    for (const t of [0, 1]) assert.ok(Math.abs(react(kind, t).hop) < 1e-9 && Math.abs(Math.sin(react(kind, t).tilt)) < 1e-9, `${kind} must start and end at rest`);
  }
});

test('mirror: steps get time to be noticed, and a long queue moves faster', () => {
  assert.ok(pace(1) > 1000);
  assert.ok(pace(8) < pace(1) && pace(30) < pace(8));
});

test('chart: takes labels and the first column with numbers', () => {
  const t = { columns: ['month', 'note', 'total'], rows: [['Jan', 'a', '10.5'], ['Feb', 'b', null], [null, 'c', 30]] };
  assert.deepEqual(series(t), { label: 'month', value: 'total', left: 1, points: [{ label: 'Jan', value: 10.5 }, { label: 'empty', value: 30 }] });
  assert.equal(series({ columns: ['a', 'b'], rows: [['x', 'y']] }), undefined);
  assert.equal(series({ columns: ['a', 'b'], rows: [] }), undefined);
});

test('chart: the scale has round numbers and covers every value', () => {
  assert.deepEqual(ticks(0, 87), [0, 50, 100]);
  for (const [low, high] of [[0, 3], [-40, 90], [0, 0], [0, 0.07], [0, 5_300_000]]) {
    const t = ticks(low, high);
    assert.ok(t[0] <= low && t.at(-1) >= high && t.length > 1 && t.length < 9, `${low} to ${high}: ${t}`);
  }
});

test('show_table can ask for a chart, and only the person gets it', async () => {
  const client = await connect(PORT);
  const r = await client.callTool({ name: 'show_table', arguments: { sql: 'SELECT id, amount FROM mirror_big ORDER BY id LIMIT 5', title: 'Amounts', chart: 'line' } });
  assert.ok(!r.isError && !r.content[0].text.includes('rows":['));
  const step = (await steps()).findLast((s) => s.tool === 'show_table');
  assert.equal(step.chart, 'line');
  assert.equal((await (await fetch(`${base}/mirror/steps/${step.id}/table`, { headers: { 'x-mirror-key': 'watcher' } })).json()).chart, 'line');
  await client.close();
});

test('report: lists the steps, and text from the AI cannot break the document', () => {
  const step = { client: 'Claude', time: '2026-12-24T10:00:00Z', state: 'done', tables: ['public.orders'], rows: 1, ms: 12, db: 4, sent: { tokens: 20 }, why: '# <b>Big</b>\n# title', detail: 'SELECT 1 -- ```' };
  const text = report([step, { ...step, state: 'stopped', message: 'read-only', plan: { ideas: [{ statement: 'CREATE INDEX x' }] } }], { title: (s) => s.why, name: (t) => t });
  assert.match(text, /Claude took 2 steps, spent 8 ms in the database and received about 40 tokens\. 1 step was stopped\./);
  assert.equal(text.split('\n').filter((l) => l.startsWith('#')).length, 3);
  assert.ok(text.includes('\\# \\<b\\>Big') && text.includes('````sql\nSELECT 1 -- ```\n````') && text.includes('CREATE INDEX x'));
});

test('find a table: exact names come first, then the biggest', () => {
  const t = (id, rows) => ({ id, name: id.split(/[.:]/).pop(), rows });
  const all = [t('app.order_items', 900), t('app.orders', 100), t('app.pre_orders', 5000), t('crm:Orders', 50), t('app.customers', 10)];
  assert.deepEqual(findTables('orders', all), ['app.orders', 'crm:Orders', 'app.pre_orders']);
  assert.deepEqual(findTables('order it', all), ['app.order_items']);
  assert.deepEqual(findTables('CRM:orders', all), ['crm:Orders']);
  assert.deepEqual(findTables('  ', all), []);
  assert.deepEqual(findTables('.*', all), []);
});

test('usage: adds up each conversation, the most expensive first', () => {
  const s = (session, tokens, more) => ({ client: 'Claude', session, time: '2026-12-24T10:00:00Z', state: 'done', tables: ['a'], db: 1, sent: { tokens }, ...more });
  const list = usage([s('one', 5), s('two', 100, { db: 9, tables: ['a', 'b'] }), s('two', 20, { state: 'stopped', sent: undefined }), s('one', 6)]);
  assert.deepEqual(list.map((u) => [u.session, u.steps, u.tokens, u.stopped, u.tables]), [['two', 2, 100, 1, 2], ['one', 2, 11, 0, 1]]);
  assert.equal(list[0].slowest.db, 9);
  assert.deepEqual(usage([]), []);
});

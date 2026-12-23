import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tablesIn } from '../src/mirror/events.js';
import { arrange, choose } from '../src/mirror/public/space.js';

const url = process.env.TEST_DATABASE_URL;
const PORT = 3977;
const base = `http://127.0.0.1:${PORT}`;
const db = new pg.Client({ connectionString: url });
let server;

const start = async (env, port) => {
  const child = spawn('node', ['src/server.js'], { env: { ...process.env, DATABASE_URL: url, PORT: String(port), MCP_API_KEY: 'agent', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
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
  server = await start({ MIRROR: 'true', MIRROR_KEY: 'watcher' }, PORT);
});
after(async () => {
  server?.kill();
  await db.query('DROP TABLE IF EXISTS mirror_notes');
  await db.end();
});

test('the page is open but its data needs the mirror key, not the agent key', async () => {
  const page = await fetch(`${base}/mirror/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  for (const path of ['graph', 'steps']) {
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
  const world = arrange(seen);
  assert.ok(world.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.z)));
  assert.ok(world.byId.has('public.t800'));
});

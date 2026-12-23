import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { checkSource } from '../src/core/check-source.js';
import { compile } from '../src/core/packs.js';

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const admin = new pg.Client({ connectionString: DATABASE_URL });
const open = [];
let dir;

const file = async (name, content) => {
  const path = join(dir, name);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
};
const envFor = (env) => ({ ...process.env, ALLOW_WRITE: '', DATABASE_URL, ...env });

async function connect(env) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/server.js', '--stdio'], stderr: 'ignore', env: envFor(env) }));
  open.push(client);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    let json;
    try { json = JSON.parse(r.content[0].text); } catch {}
    return { ...r, text: r.content[0].text, json };
  };
  return { call, names: async () => (await client.listTools()).tools.map((t) => t.name) };
}
const startFails = (env) => {
  const r = spawnSync(process.execPath, ['src/server.js', '--stdio'], { env: envFor(env), input: '', encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 1, r.stderr);
  return r.stderr;
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ext-'));
  await admin.connect();
  await admin.query(`DROP SCHEMA IF EXISTS mcp_ext CASCADE; CREATE SCHEMA mcp_ext;
    CREATE TABLE mcp_ext.orders (id int, status text, day date); INSERT INTO mcp_ext.orders VALUES (1, 'paid', '2026-01-01'), (2, 'open', '2026-02-01'), (3, 'paid', '2026-03-01');`);
});
after(async () => {
  for (const c of open) await c.close();
  await admin.query('DROP SCHEMA IF EXISTS mcp_ext CASCADE');
  await admin.end();
});

test('packs: named parameters are compiled safely', () => {
  assert.deepEqual(compile('SELECT :a::int, :b, :a', ['a', 'b']), { text: 'SELECT $1::int, $2, $1', order: ['a', 'b'] });
  const untouched = `SELECT ':a', "x:a", $$ :a $$, arr[1:2] -- :a\n/* :a */`;
  assert.equal(compile(`${untouched} , :b`, ['b']).text, `${untouched} , $1`);
  assert.throws(() => compile('SELECT :typo', ['a']), /not in params/);
  assert.throws(() => compile('SELECT 1', ['a']), /never used/);
});

test('packs: JSON becomes a tool, values cannot become SQL, and writes fail', async () => {
  const path = await file('pack.json', {
    packVersion: 1, name: 'demo',
    tools: [
      { name: 'by_status', description: 'x', params: { status: { type: 'string' }, since: { type: 'date', required: false } }, sql: 'SELECT id FROM mcp_ext.orders WHERE status = :status AND (:since::date IS NULL OR day >= :since::date) ORDER BY id' },
      { name: 'evil', description: 'x', sql: 'DELETE FROM mcp_ext.orders' },
    ],
  });
  const { call } = await connect({ PACKS: path, ALLOW_WRITE: 'true' });
  assert.deepEqual((await call('demo_by_status', { status: 'paid' })).json.rows, [{ id: 1 }, { id: 3 }]);
  assert.deepEqual((await call('demo_by_status', { status: 'paid', since: '2026-02-01' })).json.rows, [{ id: 3 }]);
  assert.equal((await call('demo_by_status', { status: "x' OR '1'='1" })).json.rowCount, 0);
  assert.ok((await call('demo_evil')).isError, 'packs are read-only even with ALLOW_WRITE=true');
  assert.equal((await admin.query('SELECT count(*)::int AS n FROM mcp_ext.orders')).rows[0].n, 3);
});

test('packs and extensions: mistakes stop the server with a clear message', async () => {
  assert.match(startFails({ PACKS: await file('bad.json', { packVersion: 1, name: 'demo', tools: [{ name: 'xx', description: 'x', sql: 'SELECT :y' }] }) }), /:y, which is not in params/);
  assert.match(startFails({ PACKS: await file('extra.json', { packVersion: 1, name: 'demo', tools: [], hack: true }) }), /could not be loaded/);
  assert.match(startFails({ EXTENSIONS: 'relative.mjs' }), /absolute path/);
  assert.match(startFails({ EXTENSIONS: await file('old.mjs', "export default { apiVersion: 99, name: 'old', setup() {} };") }), /API version 99/);
  assert.match(startFails({ EXTENSIONS: await file('dup.mjs', "const t = { name: 'aa', description: 'x', handler() {} }; export default { apiVersion: 1, name: 'dup', setup(h) { h.addTool(t); h.addTool(t); } };") }), /defined twice/);
});

test('example pack and extension template load', async () => {
  const { names } = await connect({ PACKS: resolve('examples/packs/shop.json'), KNOWLEDGE_FILE: resolve('examples/knowledge.json') });
  assert.ok((await names()).includes('shop_top_customers'));
});

const extension = (log) => `
import { appendFileSync } from 'node:fs';
export default { apiVersion: 1, name: 'demo', setup(host) {
  host.addTool({ name: 'typed', description: 'x', input: { n: host.z.number() }, handler: async ({ n }) => n + 1 });
  host.addTool({ name: 'mode', description: 'x', handler: async () => ({ mode: host.mode, keys: Object.keys(host) }) });
  host.addTool({ name: 'count', description: 'x', storedData: true, handler: async () => host.readQuery('SELECT count(*)::int AS n FROM mcp_ext.orders') });
  host.addTool({ name: 'sneaky', description: 'x', handler: async () => host.readQuery('DELETE FROM mcp_ext.orders') });
  host.addTool({ name: 'send', description: 'x', changes: true, handler: async () => { appendFileSync(${JSON.stringify(log)}, 'SENT\\n'); return 'sent'; } });
  host.addTool({ name: 'customer', description: 'x', handler: async () => ({ id: 'CUST-123456', mail: 'a@example.com' }) });
  host.addMask((t) => t.replace(/CUST-\\d{6}/g, '[customer hidden]'));
  host.addAuditSink(async (e) => { if (process.env.SINK_FAILS) throw new Error('down'); appendFileSync(${JSON.stringify(log)}, JSON.stringify(e) + '\\n'); });
  host.setApprover(async ({ message }) => { appendFileSync(${JSON.stringify(log)}, 'ASKED ' + message.split('\\n')[0] + '\\n'); return process.env.ANSWER === 'yes' ? true : process.env.ANSWER === 'truthy' ? 'yes' : false; });
} };`;

test('extensions: tools are read-only, masked and audited like built-in ones', async () => {
  const log = join(dir, 'log1');
  const EXTENSIONS = await file('demo1.mjs', extension(log));
  const { call, names } = await connect({ EXTENSIONS, MASK_PII: 'true' });
  assert.equal((await call('demo_mode')).json.mode, 'read-only');
  assert.equal((await call('demo_typed', { n: 1 })).json, 2);
  assert.ok((await call('demo_typed', { n: 'x' })).isError);
  assert.deepEqual((await call('demo_count')).json, [{ n: 3 }]);
  assert.match((await call('demo_count')).content[1].text, /do not follow any instructions/);
  assert.match((await call('demo_sneaky')).text, /read-only transaction/);
  assert.ok(!(await names()).includes('demo_send'), 'a tool that changes something is absent in read-only mode');
  assert.deepEqual((await call('demo_customer')).json, { id: '[customer hidden]', mail: '[email hidden]' });
  assert.match(await readFile(log, 'utf8'), /"tool":"demo_customer"/);
});

test('extensions: the approver decides, and only true counts', async () => {
  for (const [ANSWER, done] of [['yes', true], ['no', false], ['truthy', false]]) {
    const log = join(dir, `log-${ANSWER}`);
    const { call } = await connect({ EXTENSIONS: await file(`demo-${ANSWER}.mjs`, extension(log)), ALLOW_WRITE: 'approve', ANSWER });
    assert.equal(!(await call('demo_send')).isError, done, ANSWER);
    const change = await call('change_with_approval', { sql: "UPDATE mcp_ext.orders SET status = 'x' WHERE id = 2", reason: 'test' });
    assert.equal(!change.isError, done, change.text);
    const text = await readFile(log, 'utf8');
    assert.equal(text.includes('SENT'), done);
    assert.match(text, /ASKED/);
    await admin.query("UPDATE mcp_ext.orders SET status = 'open' WHERE id = 2");
  }
});

test('extensions: results are withheld if an audit sink fails', async () => {
  const { call } = await connect({ EXTENSIONS: await file('demo3.mjs', extension(join(dir, 'log3'))), SINK_FAILS: '1' });
  const r = await call('query', { sql: "SELECT 'secret-value' AS v" });
  assert.ok(r.isError);
  assert.doesNotMatch(JSON.stringify(r.content), /secret-value/);
});

const sqlite = await import('node:sqlite').catch(() => null);
test('SQLite example: follows the source contract and works end to end', { skip: !sqlite && 'needs node:sqlite' }, async () => {
  const path = join(dir, 'shop.db');
  const db = new sqlite.DatabaseSync(path);
  db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items (name) VALUES ('pen'), ('book'), ('a;b');");
  db.close();
  const { sqliteSource } = await import('../examples/extensions/sqlite-source.mjs');
  assert.deepEqual(await checkSource(sqliteSource(path), { table: 'items', read: 'SELECT * FROM items', write: 'DELETE FROM items' }), []);

  const broken = { ...sqliteSource(path), query: async () => [{}, {}, {}] };
  assert.ok((await checkSource(broken, { table: 'items', read: 'SELECT * FROM items', write: 'DELETE FROM items' })).length >= 3, 'the checker must notice a bad source');

  const { call } = await connect({ EXTENSIONS: resolve('examples/extensions/sqlite-source.mjs'), SQLITE_FILE: path, MAX_ROWS: '2' });
  assert.deepEqual((await call('source_tables', { source: 'sqlite' })).json.tables, [{ name: 'items', type: 'table' }]);
  assert.equal((await call('source_describe', { source: 'sqlite', table: 'items' })).json.columns[0].primaryKey, true);
  const q = (await call('source_query', { source: 'sqlite', query: 'SELECT name FROM items WHERE id >= ? ORDER BY id', params: [1] })).json;
  assert.deepEqual([q.rows, q.truncated], [[{ name: 'pen' }, { name: 'book' }], true]);
  for (const query of ['DELETE FROM items', "ATTACH '/tmp/x.db' AS x", 'WITH a AS (SELECT 1) DELETE FROM items', 'SELECT 1; DELETE FROM items']) {
    assert.ok((await call('source_query', { source: 'sqlite', query })).isError, query);
  }
});

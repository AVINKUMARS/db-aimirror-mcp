import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const sqlite = await import('node:sqlite').catch(() => undefined);
const skip = sqlite ? false : 'needs Node.js 22.13 or later';
process.env.STATEMENT_TIMEOUT_MS = '1500';
const { openSource, parseSources } = await import('../src/sources/index.js');
const { checkSource } = await import('../src/core/check-source.js');
const { aliases } = await import('../src/sources/plan.js');
const { sourceGraph, tablesIn } = await import('../src/mirror/events.js');

let dir;
let path;
let shop;
before(async () => {
  if (skip) return;
  dir = await mkdtemp(join(tmpdir(), 'sources-'));
  path = resolve(dir, 'shop.db');
  const db = new sqlite.DatabaseSync(path);
  db.exec(`CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INT REFERENCES customers(id), status TEXT);
    CREATE VIEW regulars AS SELECT c.name, count(*) AS n FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id;
    WITH RECURSIVE g(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM g WHERE i < 9000) INSERT INTO customers SELECT i, 'name ' || i FROM g;
    INSERT INTO orders SELECT id, id, 'paid' FROM customers;`);
  db.close();
  shop = await openSource('shop', `sqlite://${path}`);
});
after(() => dir && rm(dir, { recursive: true, force: true }));

test('SOURCES: names and addresses', () => {
  assert.deepEqual(parseSources('shop=sqlite:///a.db?x=1, crm=mysql://u:p@h/db'), [{ id: 'shop', url: 'sqlite:///a.db?x=1' }, { id: 'crm', url: 'mysql://u:p@h/db' }]);
  assert.throws(() => parseSources('sqlite:///a.db'), /must look like/);
});

test('SOURCES: an unknown database is named, its password is not', async () => {
  await assert.rejects(openSource('crm', 'db2://reader:hunter2@host/db'), (e) => /no driver for "db2"/.test(e.message) && !e.message.includes('hunter2'));
  await assert.rejects(openSource('x', 'constructor://a'), /no driver/);
  await assert.rejects(openSource('x', 'postgres://a'), /DATABASE_URL/);
});

test('plan: short names lead to their tables', () => {
  const names = (sql, views) => Object.fromEntries([...aliases(sql, ['orders', 'customers'], views)].filter(([k]) => k.length === 1));
  const both = { o: 'orders', c: 'customers' };
  assert.deepEqual(names('SELECT o.id, c.name FROM orders o JOIN customers AS c ON c.id = o.id'), both);
  assert.deepEqual(names('SELECT 1 FROM orders o, customers c'), both);
  assert.deepEqual(names('select 1 from (`shop`.`orders` `o` join `shop`.`customers` `c`)'), both);
  assert.deepEqual(names('SELECT * FROM busy', [{ name: 'busy', sql: 'CREATE VIEW busy AS SELECT o.id, c.id FROM orders o, customers c' }]), both);
  assert.deepEqual(names("SELECT ' FROM orders x' -- FROM orders y"), {});
});

test('sqlite: follows the contract for sources', { skip }, async () => {
  assert.deepEqual(await checkSource(shop, { table: 'orders', read: 'SELECT * FROM orders', write: 'DELETE FROM orders' }), []);
  for (const sql of ["ATTACH '/tmp/x.db' AS x", 'PRAGMA user_version = 3', 'WITH a AS (SELECT 1) DELETE FROM orders', "SELECT load_extension('x')"]) await assert.rejects(shop.query(sql, [], { maxRows: 5 }), undefined, sql);
});

test('sqlite: a slow query is stopped and the next one works', { skip }, async () => {
  await assert.rejects(shop.query('SELECT count(*) FROM orders a, orders b, orders c', [], { maxRows: 1 }), /stopped after 1.5 seconds/);
  assert.equal((await shop.query('SELECT count(*) AS n FROM orders', [], { maxRows: 1 }))[0].n, 9000);
});

test('sqlite: large numbers and binary values are readable', { skip }, async () => {
  assert.deepEqual(await shop.query("SELECT 9007199254740999 AS big, 5 AS n, x'0102' AS b, 'a;b--c' AS t, ? AS p", [3], { maxRows: 1 }), [{ big: '9007199254740999', n: 5, b: '(2 bytes)', t: 'a;b--c', p: 3 }]);
});

test('sqlite: the plan names tables, indexes and a useful index idea', { skip }, async () => {
  const found = await shop.explain('SELECT * FROM orders o WHERE o.customer_id = 7');
  assert.deepEqual(found.reads, [{ table: 'orders', whole: true }]);
  assert.match(found.ideas[0].statement, /ON "orders" \("customer_id"\)/);
  assert.deepEqual((await shop.explain("SELECT * FROM orders WHERE status = 'paid'")).ideas, [], 'one value everywhere: an index would not help');
  assert.deepEqual((await shop.explain('SELECT * FROM orders WHERE id = 7')).reads, [{ table: 'orders', index: 'primary key' }]);
  assert.deepEqual((await shop.explain('SELECT * FROM orders LIMIT 5')).reads, [{ table: 'orders', start: true }]);
});

test('sqlite: health names the tables without a primary key', { skip }, async () => {
  const keyNotes = async (name, sql) => {
    const file = resolve(dir, `${name}.db`);
    const db = new sqlite.DatabaseSync(file);
    db.exec(sql);
    db.close();
    const source = await openSource(name, `sqlite://${file}`);
    try { return (await source.health()).notes.filter((n) => /primary key/.test(n.title)); } finally { await source.close?.(); }
  };
  const keyed = 'CREATE TABLE people (id INTEGER PRIMARY KEY); CREATE TABLE pairs (a INT, b INT, PRIMARY KEY (a, b)); CREATE VIEW names AS SELECT id FROM people; CREATE VIRTUAL TABLE search USING fts5(body);';
  assert.deepEqual(await keyNotes('keyed', keyed), []);
  const [one, ...more] = await keyNotes('one', `${keyed} CREATE TABLE logs (line TEXT);`);
  assert.deepEqual(more, []);
  assert.equal(one.title, '1 table has no primary key');
  assert.match(one.text, /^logs\./);
  const [two] = await keyNotes('two', 'CREATE TABLE logs (line TEXT); CREATE TABLE visits (page TEXT);');
  assert.equal(two.title, '2 tables have no primary key');
  assert.match(two.text, /^logs, visits\./);
});

test('mirror: tables of a source keep apart from other databases', { skip }, async () => {
  const graph = await sourceGraph(shop);
  assert.deepEqual(graph.tables.map((t) => [t.id, t.view]), [['shop:customers', false], ['shop:orders', false], ['shop:regulars', true]]);
  assert.deepEqual(graph.links, [{ source: 'shop:orders', target: 'shop:customers' }]);
  assert.deepEqual(graph.uses.map((u) => u.table).sort(), ['shop:customers', 'shop:orders']);
  const all = [{ id: 'public.orders', schema: 'public', name: 'orders' }, ...graph.tables];
  assert.deepEqual([...tablesIn({ source: 'shop', query: 'SELECT * FROM `Orders`' }, all)], ['shop:orders']);
  assert.deepEqual([...tablesIn({ sql: 'SELECT * FROM orders' }, all)], ['public.orders']);
});

test('mirror: a source with only the required functions still shows its tables', async () => {
  const graph = await sourceGraph({ id: 'crm', listTables: async () => [{ name: 'people', type: 'table' }] });
  assert.deepEqual(graph.tables, [{ id: 'crm:people', schema: 'crm', name: 'people', rows: 0, view: false, source: 'crm' }]);
});

test('sqlite: health finds a damaged file and broken links', { skip }, async () => {
  const check = async (name, sql, damage) => {
    const file = resolve(dir, `${name}.db`);
    const db = new sqlite.DatabaseSync(file, { enableForeignKeyConstraints: false });
    db.exec(sql);
    db.close();
    if (damage) await writeFile(file, damage(await readFile(file)));
    return (await (await openSource(name, `sqlite://${file}`)).health()).notes;
  };
  const people = 'PRAGMA page_size = 4096; CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT); WITH RECURSIVE g(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM g WHERE i < 5000) INSERT INTO people SELECT i, \'name \' || i FROM g;';
  const links = `${people} CREATE TABLE visits (id INTEGER PRIMARY KEY, person INT REFERENCES people(id)); INSERT INTO visits VALUES (1, 7), (2, NULL);`;
  assert.deepEqual(await check('healthy', links), []);
  const [damage, ...more] = await check('damaged', people, (bytes) => bytes.fill(255, 5 * 4096, 6 * 4096));
  assert.deepEqual(more, []);
  assert.equal(damage.urgent, true);
  assert.match(damage.title, /damaged/);
  // The first table links to a column that is not unique, which SQLite cannot check.
  const [lost, ...rest] = await check('lost', `${links} CREATE TABLE codes (id INTEGER PRIMARY KEY, code INT); CREATE TABLE badly_linked (id INTEGER PRIMARY KEY, code INT REFERENCES codes(code)); INSERT INTO badly_linked VALUES (1, 1); INSERT INTO visits VALUES (3, 9999);`);
  assert.deepEqual(rest, []);
  assert.equal(lost.title, '1 table has broken links');
  assert.match(lost.text, /^visits\./);
});

test('server: runs without PostgreSQL', { skip }, async () => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/server.js', '--stdio'], stderr: 'ignore', env: { ...process.env, DATABASE_URL: `sqlite://${path}`, ALLOW_WRITE: '' } }));
  try {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['source_tables', 'source_describe', 'source_query']);
    const r = await client.callTool({ name: 'source_query', arguments: { query: 'SELECT count(*) AS n FROM orders' } });
    assert.equal(JSON.parse(r.content[0].text).rows[0].n, 9000);
  } finally {
    await client.close();
  }
});

test('server: says so when no database is set', () => {
  const r = spawnSync(process.execPath, ['src/server.js', '--stdio'], { env: { PATH: process.env.PATH, DATABASE_URL: '' }, input: '', encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No database is set/);
});

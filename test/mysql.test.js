// Needs a disposable server: TEST_MYSQL_URL=mysql://root:pw@127.0.0.1:3306/shop npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';

const url = process.env.TEST_MYSQL_URL;
const skip = url ? false : 'set TEST_MYSQL_URL to run these';
process.env.STATEMENT_TIMEOUT_MS = '1500';
const { openSource } = await import('../src/sources/index.js');
const { checkSource } = await import('../src/core/check-source.js');
let admin;
let shop;

before(async () => {
  if (skip) return;
  const { default: mysql } = await import('mysql2/promise');
  admin = await mysql.createConnection({ uri: url, multipleStatements: true, allowPublicKeyRetrieval: true });
  await admin.query(`DROP VIEW IF EXISTS regulars; DROP PROCEDURE IF EXISTS sneaky; DROP TABLE IF EXISTS orders, customers, notes;
    CREATE TABLE customers (id INT PRIMARY KEY, name VARCHAR(50));
    CREATE TABLE orders (id INT PRIMARY KEY, customer_id INT, buyer INT, status VARCHAR(10), FOREIGN KEY (customer_id) REFERENCES customers(id));
    CREATE TABLE notes (text VARCHAR(50));
    CREATE VIEW regulars AS SELECT c.name, count(*) AS n FROM customers c JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name;
    CREATE PROCEDURE sneaky() BEGIN COMMIT; DELETE FROM orders; END;
    INSERT INTO notes VALUES ('0'),('1'),('2'),('3'),('4'),('5'),('6'),('7'),('8'),('9');
    INSERT INTO customers SELECT i, concat('name ', i) FROM (SELECT 1 + a.text + 10 * b.text + 100 * c.text + 1000 * d.text AS i FROM notes a, notes b, notes c, notes d) x WHERE i <= 9000;
    INSERT INTO orders SELECT id, id, id, 'paid' FROM customers; ANALYZE TABLE customers, orders;`);
  shop = await openSource('shop', url);
});
after(async () => { await shop?.close(); await admin?.end(); });

test('mysql: follows the contract for sources', { skip }, async () => {
  assert.deepEqual(await checkSource(shop, { table: 'orders', read: 'SELECT * FROM orders', write: 'DELETE FROM orders' }), []);
});

test('mysql: nothing gets around reading, even for a powerful user', { skip }, async () => {
  const count = async () => (await admin.query('SELECT count(*) AS n FROM orders'))[0][0].n;
  for (const sql of ['COMMIT', 'CALL sneaky()', 'DROP TABLE orders', 'SET GLOBAL read_only = 0', "SELECT 1 INTO OUTFILE '/tmp/aimirror-x'", "SELECT 1 /*!50000 INTO OUTFILE '/tmp/aimirror-x' */", "SELECT 1 INTO/**/OUTFILE '/tmp/aimirror-x'", "SELECT 'a\\\\' INTO OUTFILE '/tmp/aimirror-x'", 'WITH a AS (SELECT 1) DELETE FROM orders', 'EXPLAIN ANALYZE DELETE FROM orders', 'SELECT 1; DROP TABLE orders', 'SELECT * FROM orders FOR UPDATE; COMMIT']) {
    await assert.rejects(shop.query(sql, [], { maxRows: 5 }), undefined, sql);
    assert.equal(await count(), 9000, sql);
  }
  assert.ok(!(await readdir('/tmp')).includes('aimirror-x'));
});

test('mysql: options in the address cannot switch on more', { skip }, async () => {
  const more = await openSource('more', `${url}?multipleStatements=true`);
  await assert.rejects(more.query('SELECT 1; DELETE FROM orders', [], { maxRows: 5 }));
  await more.close();
});

test('mysql: errors do not contain the password', async () => {
  await assert.rejects(openSource('x', 'mysql://reader:hunter2@127.0.0.1:1/shop'), (e) => /could not connect/.test(e.message) && !e.message.includes('hunter2'));
  await assert.rejects(openSource('x', 'mysql://reader:hunter2@127.0.0.1'), (e) => /database name/.test(e.message) && !e.message.includes('hunter2'));
});

test('mysql: slow queries stop, on the server too', { skip }, async () => {
  for (const sql of ['SELECT sum(a.id * b.id * c.id) FROM orders a, orders b, orders c', 'SELECT sleep(20)', 'EXPLAIN ANALYZE SELECT sum(a.id * b.id * c.id) FROM orders a, orders b, orders c']) {
    const start = Date.now();
    await shop.query(sql, [], { maxRows: 5 }).catch((e) => assert.match(e.message, /stopped|syntax/, sql));
    assert.ok(Date.now() - start < 4000, sql);
  }
  await new Promise((r) => setTimeout(r, 300));
  const [running] = await admin.query("SELECT info FROM information_schema.processlist WHERE command IN ('Query', 'Execute') AND id <> connection_id()");
  assert.deepEqual(running, []);
});

test('mysql: a large result stops at the limit and the next query works', { skip }, async () => {
  assert.equal((await shop.query('SELECT a.id FROM orders a, orders b LIMIT 50000000', [], { maxRows: 7 })).length, 7);
  assert.deepEqual(await shop.query('SELECT 9007199254740999 AS big, 5 AS n, ? AS p', [3], { maxRows: 5 }), [{ big: '9007199254740999', n: 5, p: 3 }]);
});

test('mysql: links, views and columns', { skip }, async () => {
  const graph = await shop.graph();
  assert.deepEqual(graph.tables.map((t) => [t.name, t.view]), [['customers', false], ['notes', false], ['orders', false], ['regulars', true]]);
  assert.deepEqual(graph.links, [{ source: 'orders', target: 'customers' }]);
  if (shop.kind === 'mysql') assert.deepEqual(graph.uses.map((u) => u.table).sort(), ['customers', 'orders']);
  assert.deepEqual((await shop.describeTable('orders')).slice(0, 2).map((c) => [c.name, c.primaryKey, c.references]), [['id', true, undefined], ['customer_id', false, 'customers']]);
});

test('mysql: the plan names tables, indexes and a useful index idea', { skip }, async () => {
  const found = await shop.explain('SELECT * FROM orders o WHERE o.buyer = ?', [7]);
  assert.deepEqual(found.reads, [{ table: 'orders', whole: true }]);
  assert.match(found.ideas[0].statement, /ON `orders` \(`buyer`\)/);
  assert.deepEqual((await shop.explain("SELECT * FROM orders WHERE status = 'paid'")).ideas, []);
  assert.deepEqual((await shop.explain('SELECT * FROM orders WHERE id > 5 AND id < 9')).reads, [{ table: 'orders', index: 'primary key' }]);
  assert.deepEqual((await shop.explain('SELECT * FROM orders LIMIT 5')).reads, [{ table: 'orders', start: true }]);
  assert.deepEqual((await shop.explain('SELECT * FROM regulars')).reads.map((r) => r.table).sort(), ['customers', 'orders']);
});

test('mysql: health', { skip }, async () => {
  const h = await shop.health();
  assert.ok(h.size > 100_000);
  assert.ok(h.biggest.some((t) => t.table === 'orders' && t.size > 0));
  assert.match(h.notes.map((n) => n.title).join(), /1 table has no primary key/);
});

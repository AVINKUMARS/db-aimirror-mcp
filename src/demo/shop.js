// An invented shop, the same every time. No real people, products or companies.
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const numbers = (n) => `WITH RECURSIVE g(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM g WHERE i < ${n})`;
const pick = (list, by) => `CASE ${by} % ${list.length} ${list.map((x, i) => `WHEN ${i} THEN '${x}'`).join(' ')} END`;
const day = (i, days) => `date('2026-12-20', '-' || (${i} % ${days}) || ' days')`;

const FIRST = ['Meera', 'Arun', 'Lena', 'Tomas', 'Priya', 'Noah', 'Aiko', 'Farid', 'Clara', 'Ravi', 'Ines', 'Karthik', 'Maya', 'Oscar', 'Divya', 'Hugo', 'Sara', 'Vikram', 'Nora'];
const LAST = ['Iyer', 'Berg', 'Costa', 'Nair', 'Lind', 'Okafor', 'Sato', 'Menon', 'Weber', 'Rossi', 'Khan', 'Silva', 'Dahl'];
const PRODUCTS = [['Clay teapot', 1, 1, 34], ['Travel umbrella', 2, 3, 24], ['Reading lamp', 3, 2, 45], ['Linen apron', 1, 4, 28], ['Trail bottle', 2, 5, 19], ['Desk plant', 3, 6, 15], ['Spice box', 1, 1, 22], ['Rain jacket', 2, 3, 79],
  ['Wool blanket', 3, 4, 64], ['Paper notebook', 4, 2, 9], ['Fountain pen', 4, 2, 38], ['Bamboo tray', 1, 6, 17], ['Bike bell', 2, 5, 12], ['Wall clock', 3, 2, 52], ['Picnic basket', 2, 6, 48], ['Beeswax candle', 3, 1, 14]];

export function makeShop() {
  let DatabaseSync;
  try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { throw new Error('The demo needs Node.js 22.13 or later. The Docker image has it.'); }
  const file = join(mkdtempSync(join(tmpdir(), 'aimirror-demo-')), 'shop.db');
  const db = new DatabaseSync(file);
  db.exec(`BEGIN;
    CREATE TABLE stores (id INTEGER PRIMARY KEY, city TEXT);
    CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, city TEXT, since TEXT);
    CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, category_id INT REFERENCES categories(id), supplier_id INT REFERENCES suppliers(id), price REAL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INT REFERENCES customers(id), store_id INT REFERENCES stores(id), status TEXT, day TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INT REFERENCES orders(id), product_id INT REFERENCES products(id), quantity INT, amount REAL);
    CREATE TABLE refunds (id INTEGER PRIMARY KEY, order_item_id INT REFERENCES order_items(id), reason TEXT, day TEXT);
    CREATE TABLE reviews (id INTEGER PRIMARY KEY, product_id INT REFERENCES products(id), customer_id INT REFERENCES customers(id), stars INT);
    CREATE TABLE inventory (id INTEGER PRIMARY KEY, product_id INT REFERENCES products(id), store_id INT REFERENCES stores(id), on_hand INT);
    INSERT INTO stores VALUES (1, 'Chennai'), (2, 'Lisbon'), (3, 'Oslo');
    INSERT INTO suppliers VALUES (1, 'Kiln and Co'), (2, 'Brightdesk'), (3, 'Cloudcover'), (4, 'Loomhouse'), (5, 'Fastwheel'), (6, 'Greenleaf');
    INSERT INTO categories VALUES (1, 'Kitchen'), (2, 'Outdoor'), (3, 'Home'), (4, 'Paper');
    INSERT INTO products VALUES ${PRODUCTS.map((p, i) => `(${i + 1}, '${p[0]}', ${p.slice(1).join(', ')})`).join(', ')};
    ${numbers(2400)} INSERT INTO customers SELECT i, ${pick(FIRST, 'i')} || ' ' || ${pick(LAST, 'i')}, ${pick(['Chennai', 'Lisbon', 'Oslo', 'Pune', 'Porto'], 'i / 3')}, ${day('i * 7', 1400)} FROM g;
    -- A few customers come back much more often than the others.
    ${numbers(24000)} INSERT INTO orders SELECT i, CASE WHEN i % 40 = 0 THEN 1 + (i / 40) % 9 * (i / 360 % 3 + 1) ELSE 1 + (i * 7919) % 2400 END, 1 + i % 3, CASE WHEN i % 50 = 0 THEN 'cancelled' ELSE 'paid' END, ${day('i * 31', 365)} FROM g;
    ${numbers(52000)} INSERT INTO order_items SELECT i, 1 + (i * 13) % 24000, p.id, 1 + i % 3, (1 + i % 3) * p.price FROM g JOIN products p ON p.id = 1 + (i * 17 + i / 16) % 16;
    CREATE INDEX order_items_order ON order_items (order_id);
    CREATE INDEX order_items_product ON order_items (product_id);
    INSERT INTO refunds (order_item_id, reason, day) SELECT i.id, ${pick(['changed my mind', 'arrived late', 'wrong size'], 'i.id')}, o.day FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id % 90 = 0;
    -- The story to discover: one product with a fault, in November.
    INSERT INTO refunds (order_item_id, reason, day) SELECT i.id, CASE WHEN i.id % 9 = 0 THEN 'arrived late' ELSE 'handle broke' END, o.day FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = 2 AND o.day LIKE '2026-11-%' AND i.id % 90 <> 0;
    ${numbers(6000)} INSERT INTO reviews SELECT i, 1 + i % 16, 1 + (i * 37) % 2400, CASE WHEN 1 + i % 16 = 2 AND i % 3 > 0 THEN 1 ELSE 3 + i % 3 END FROM g;
    INSERT INTO inventory (product_id, store_id, on_hand) SELECT p.id, s.id, CASE WHEN p.id IN (5, 11) THEN 2 + s.id ELSE 60 + (p.id * 31 + s.id * 17) % 140 END FROM products p JOIN stores s;
    CREATE VIEW monthly_sales AS SELECT substr(o.day, 1, 7) AS month, round(sum(i.amount)) AS total FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.status = 'paid' GROUP BY 1;
    COMMIT;`);
  db.close();
  return file;
}

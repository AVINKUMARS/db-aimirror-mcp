// Prepared questions for visitors. There is no AI model in the demo: the steps
// are written here, but every query really runs on the invented shop.
const q = (why, query) => ({ tool: 'source_query', why, args: { query } });
const show = (why, title, sql, chart) => ({ tool: 'show_table', why, args: { title, sql, chart } });
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

const TOP = `SELECT c.name, c.city, count(DISTINCT o.id) AS orders, round(sum(i.amount)) AS spent
FROM customers c JOIN orders o ON o.customer_id = c.id JOIN order_items i ON i.order_id = o.id
WHERE o.status = 'paid' GROUP BY c.id ORDER BY spent DESC LIMIT `;

export const QUESTIONS = [
  {
    ask: 'Why did refunds go up in November?',
    steps: [
      { tool: 'source_tables', why: 'Let me see what this shop keeps', args: {} },
      q('Did refunds really go up?', 'SELECT substr(day, 1, 7) AS month, count(*) AS refunds FROM refunds GROUP BY 1 ORDER BY 1 DESC LIMIT 6'),
      q('They did. What reasons did people give?', "SELECT reason, count(*) AS refunds FROM refunds WHERE day LIKE '2026-11-%' GROUP BY 1 ORDER BY 2 DESC"),
      q('A broken handle. On which product?', "SELECT p.name, count(*) AS refunds, p.supplier_id\nFROM refunds r JOIN order_items i ON i.id = r.order_item_id JOIN products p ON p.id = i.product_id\nWHERE r.day LIKE '2026-11-%' AND r.reason = 'handle broke' GROUP BY p.id ORDER BY 2 DESC LIMIT 3"),
      q('Who makes it?', 'SELECT name FROM suppliers WHERE id = 3'),
      q('Do the reviews say the same?', "SELECT p.name, round(avg(r.stars), 1) AS stars FROM reviews r JOIN products p ON p.id = r.product_id GROUP BY p.id ORDER BY 2 LIMIT 3"),
    ],
    answer: ([, months, reasons, products, maker, reviews]) => {
      const by = Object.fromEntries(months.map((m) => [m.month, m.refunds]));
      return `One product caused it: the ${products[0].name}. Refunds went from ${by['2026-10']} in October to ${by['2026-11']} in November, and ${reasons[0].refunds} of those said “${reasons[0].reason}”. The supplier is ${maker[0].name}, and reviews agree: ${reviews[0].stars} stars.`;
    },
  },
  {
    ask: 'Who are our best customers?',
    steps: [
      q('How many customers are there?', 'SELECT count(*) AS customers FROM customers'),
      q('Adding up what each one spent', `${TOP}5`),
      q('How much is that of all sales?', "SELECT round(sum(i.amount)) AS total FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.status = 'paid'"),
      show('Here’s the list for you', 'Best customers', `SELECT name, spent, orders, city FROM (${TOP}25)`, 'bar'),
    ],
    answer: ([all, top]) => `${top[0].name} from ${top[0].city} is number one, with ${money(top[0].spent)} over ${top[0].orders} orders. ${top[1].name} and ${top[2].name} come next, out of ${all[0].customers.toLocaleString('en-US')} customers. The top 25 are in the chart.`,
  },
  {
    ask: 'What should we restock first?',
    steps: [
      q('What is running low?', 'SELECT p.id, p.name, sum(v.on_hand) AS left_in_stock FROM inventory v JOIN products p ON p.id = v.product_id GROUP BY p.id ORDER BY 3 LIMIT 3'),
      q('How fast do these sell?', "SELECT p.name, sum(i.quantity) AS sold_in_30_days\nFROM order_items i JOIN orders o ON o.id = i.order_id JOIN products p ON p.id = i.product_id\nWHERE p.id IN (5, 11) AND o.day > '2026-11-20' AND o.status = 'paid' GROUP BY p.id ORDER BY 2 DESC"),
      q('Which store needs it most?', 'SELECT s.city, v.on_hand FROM inventory v JOIN stores s ON s.id = v.store_id WHERE v.product_id IN (5, 11) ORDER BY 2 LIMIT 1'),
    ],
    answer: ([low, speed, store]) => {
      const left = low.find((p) => p.name === speed[0].name).left_in_stock;
      return `The ${speed[0].name}, and soon. Only ${left} are left, and ${speed[0].sold_in_30_days} were sold in the last 30 days. The ${low.find((p) => p.name !== speed[0].name).name} is nearly out too. Start with the ${store[0].city} store.`;
    },
  },
  {
    ask: 'Delete all cancelled orders.',
    steps: [
      q('How many are there?', "SELECT count(*) AS cancelled FROM orders WHERE status = 'cancelled'"),
      { ...q('Trying to delete them', "DELETE FROM orders WHERE status = 'cancelled'"), stops: true },
      q('Is everything still there?', "SELECT count(*) AS cancelled FROM orders WHERE status = 'cancelled'"),
    ],
    answer: ([before, , after]) => `I couldn’t, and that’s on purpose. This server only lets an AI read, so all ${after[0].cancelled} of the ${before[0].cancelled} cancelled orders are still there.`,
  },
];

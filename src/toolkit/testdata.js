import { z } from 'zod';
import { guarded, ident, ok, rows } from './common.js';

// Invented on purpose. Phone numbers use the 555-01xx range and mail uses
// example.com: both are reserved, so nothing here can reach a real person.
const pick = (list) => `(ARRAY[${list.map((v) => `'${v}'`).join(', ')}])[1 + floor(random() * ${list.length})::int]`;
const FIRST = pick(['Asha', 'Ben', 'Chloe', 'Dev', 'Elif', 'Farid', 'Grace', 'Hugo', 'Ines', 'Jun', 'Kofi', 'Lena']);
const LAST = pick(['Berg', 'Costa', 'Dahl', 'Iyer', 'Khan', 'Lind', 'Menon', 'Okafor', 'Rossi', 'Sato', 'Silva', 'Weber']);
const TEXT = [
  [/e_?mail/i, "'user' || TAIL || '@example.com'"],
  [/phone|mobile/i, "'+1 202 555 01' || lpad((i % 100)::text, 2, '0')"],
  [/first_?name/i, FIRST], [/last_?name|surname/i, LAST], [/^(name|full_?name|customer_?name|contact_?name|display_?name)$/i, `${FIRST} || ' ' || ${LAST}`],
  [/city|town/i, pick(['Chennai', 'Lagos', 'Lisbon', 'Osaka', 'Oslo', 'Toronto'])], [/country/i, pick(['India', 'Nigeria', 'Portugal', 'Japan', 'Norway', 'Canada'])],
  [/address|street/i, "(1 + i % 200) || ' Example Street'"], [/url|website|link/i, "'https://example.com/' || i"],
  [/status|state/i, pick(['new', 'active', 'closed'])], [/currency/i, pick(['EUR', 'INR', 'USD'])], [/colou?r/i, pick(['blue', 'green', 'red', 'white'])],
];

export function valueFor(c) {
  if (c.labels) return `${pick(c.labels.map((l) => l.replace(/'/g, "''")))}::${c.type}`;
  const base = c.base;
  if (/^(smallint|integer|bigint)$/.test(base)) {
    if (c.unique) return `MAX_${c.name}`;
    return /year/i.test(c.name) ? '2020 + (i % 7)' : `(1 + floor(random() * 100))::${base}`;
  }
  if (base === 'numeric') {
    const [, p, s] = c.type.match(/\((\d+),(\d+)\)/) ?? [0, 10, 2];
    return `round((random() * ${Math.min(10 ** (p - s) - 1, 1000)})::numeric, ${s})`;
  }
  if (/^(real|double precision)$/.test(base)) return `(random() * 1000)::${base}`;
  if (base === 'money') return '(random() * 1000)::numeric::money';
  if (base === 'boolean') return 'random() < 0.5';
  if (base === 'date') return 'current_date - floor(random() * 365)::int';
  if (/^timestamp/.test(base)) return "now() - random() * interval '365 days'";
  if (/^time /.test(base)) return "'08:00'::time + random() * interval '10 hours'";
  if (base === 'interval') return "random() * interval '10 days'";
  if (base === 'uuid') return 'gen_random_uuid()';
  if (/^jsonb?$/.test(base)) return `'{}'::${base}`;
  if (base === 'bytea') return "'\\x00'::bytea";
  if (/\[\]$/.test(c.type)) return `'{}'::${c.type}`;
  if (/^(text|character varying|character|citext)$/.test(base)) {
    // Uniqueness sits at the end, so a short column keeps the part that differs.
    const tail = "i || substr(md5(random()::text), 1, 6)";
    const known = TEXT.find(([re]) => re.test(c.name))?.[1].replace('TAIL', tail);
    const max = Number(c.type.match(/\((\d+)\)/)?.[1] ?? 0);
    const text = c.unique && !/e_?mail/i.test(c.name) ? `'${c.name.replace(/'/g, "''").slice(0, 12)}-' || ${tail}` : known ?? `'Example ${c.name.replace(/_/g, ' ').replace(/'/g, "''")} ' || i`;
    return max ? `${c.unique ? 'right' : 'left'}(${text}, ${max})` : text;
  }
  return undefined;
}

export async function testData(schema, table, count) {
  const [t] = await rows(`SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`, [schema, table]);
  if (!t) throw new Error(`table ${schema}.${table} was not found`);
  const columns = await rows(`
    SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, format_type(coalesce(nullif(t.typbasetype, 0), a.atttypid), NULL) AS base, a.attnotnull AS required,
      a.atthasdef OR a.attidentity <> '' OR a.attgenerated <> '' AS filled,
      EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisunique AND i.indnkeyatts = 1 AND i.indkey[0] = a.attnum) AS unique,
      (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS labels,
      (SELECT json_build_object('table', k.confrelid::regclass::text, 'column', f.attname, 'self', k.confrelid = k.conrelid, 'wide', cardinality(k.conkey) > 1)
         FROM pg_constraint k JOIN pg_attribute f ON f.attrelid = k.confrelid AND f.attnum = k.confkey[array_position(k.conkey, a.attnum)]
         WHERE k.conrelid = a.attrelid AND k.contype = 'f' AND a.attnum = ANY (k.conkey) ORDER BY cardinality(k.conkey) LIMIT 1) AS parent
    FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [t.oid]);
  const checks = await rows("SELECT conname AS name, pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE conrelid = $1 AND contype IN ('c', 'x')", [t.oid]);

  const full = `${ident(schema)}.${ident(table)}`;
  const names = []; const values = []; const lists = []; const yours = []; const parents = [];
  for (const c of columns) {
    if (c.filled) continue;
    let value;
    if (c.parent && !c.parent.self && !c.parent.wide) {
      // One in a list of real parents, picked again for every row.
      const list = `p${lists.length + 1}`;
      lists.push(`${list} AS (SELECT array_agg(v) AS ids FROM (SELECT ${ident(c.parent.column)} AS v FROM ${c.parent.table} LIMIT 1000) x)`);
      parents.push(c.parent.table);
      const ids = `(SELECT ids FROM ${list})`;
      value = c.unique ? `${ids}[i]` : `${ids}[1 + floor(random() * cardinality(${ids}))::int]`;
    } else if (!c.parent) value = valueFor(c);
    if (value === `MAX_${c.name}`) value = `(SELECT coalesce(max(${ident(c.name)}), 0) FROM ${full}) + i`;
    if (value) { names.push(ident(c.name)); values.push(value); } else if (c.required) yours.push({ column: c.name, type: c.type, why: c.parent ? 'It points at its own table or at several columns.' : 'No example value is known for this type.' });
  }
  const sql = names.length
    ? `${lists.length ? `WITH ${lists.join(',\n  ')}\n` : ''}INSERT INTO ${full} (${names.join(', ')})\nSELECT ${values.join(',\n  ')}\nFROM generate_series(1, ${count}) AS i;`
    : `INSERT INTO ${full} SELECT FROM generate_series(1, ${count});`;
  return { sql, parents: [...new Set(parents)], yours, checks };
}

export function register(mcp) {
  mcp.tool(
    'test_data_sql',
    'Write the SQL that fills a table with invented rows for testing. It follows types, lengths, enums, unique columns and foreign keys. Nothing is executed and no stored value is read: a person runs it, on a test database only. '
    + 'Returns the SQL as text and, where needed, the tables to fill first, the columns you have to fill yourself, and the check rules it could not follow. To see real rows instead, use sample_rows.',
    {
      schema: z.string().describe('Schema name, such as "public".'),
      table: z.string().describe('The table to fill, without the schema.'),
      rows: z.number().int().min(1).max(100_000).optional().default(100).describe('How many rows to invent.'),
    },
    guarded('test_data_sql', async ({ schema, table, rows: count }) => {
      const { sql, parents, yours, checks } = await testData(schema, table, count);
      return ok({
        sql,
        fill_these_first: parents.length ? parents : undefined,
        you_have_to_fill: yours.length ? yours : undefined,
        rules_to_check: checks.length ? checks : undefined,
        advice: 'Run it on a test database only. Check rules are listed, not followed: change the values where a rule needs it.',
      });
    }),
  );
}

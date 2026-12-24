// Reading SQL text well enough to name its tables. Shared by the drivers.

// SQL without its texts and comments, and with one kind of quote for names.
export const bare = (sql) => sql
  .replace(/'(?:[^'\\]|''|\\.)*'|--[^\n]*|\/\*(?!!)[\s\S]*?\*\//g, (part) => (part[0] === "'" ? "''" : ' '))
  .replaceAll('`', '"');

// "FROM orders o" means that o in a plan is orders. Views bring their own.
export function aliases(sql, tables, views = []) {
  const text = bare(sql);
  const known = new Map(tables.map((t) => [t.toLowerCase(), t]));
  const found = new Map(known);
  const used = views.filter((v) => v.sql && new RegExp(`\\b${v.name.replace(/\W/g, '\\$&')}\\b`, 'i').test(text));
  for (const part of [...used.map((v) => bare(v.sql)), text]) {
    // Looks ahead without moving on: in "SELECT a, b FROM c" the comma must not use up FROM.
    for (const m of part.matchAll(/(?:\bfrom|\bjoin|,)(?=[\s(]*(?:"?\w+"?\s*\.\s*)?"?(\w+)"?(?:\s+as)?\s+"?(\w+)"?)/gi)) {
      const table = known.get(m[1].toLowerCase());
      if (table) found.set(m[2].toLowerCase(), table);
    }
  }
  return found;
}

// With a LIMIT and nothing to sort, group or count, a scan stops early.
export const stopsEarly = (sql) => /\blimit\b/i.test(bare(sql)) && !/\b(count|sum|avg|min|max|total|group_concat)\s*\(|\bgroup\s+by\b|\border\s+by\b|\bdistinct\b/i.test(bare(sql));

// The columns of one table that are compared with a value.
export function filtered(sql, table, columns, names, alone) {
  const where = bare(sql).match(/\b(?:where|on)\b[\s\S]*/i)?.[0] ?? '';
  const known = new Map(columns.map((c) => [c.toLowerCase(), c]));
  const found = new Set();
  for (const m of where.matchAll(/(?:"?(\w+)"?\s*\.\s*)?"?(\w+)"?\s*(?:=|\bin\b)\s*(?:\?|:|''|\d|\()/gi)) {
    const column = known.get(m[2].toLowerCase());
    if (column && (m[1] ? names.get(m[1].toLowerCase()) === table : alone)) found.add(column);
  }
  return [...found];
}

import { DatabaseSync } from 'node:sqlite';
import { aliases, bare, filtered, stopsEarly } from './plan.js';

// SQLite itself refuses writes on a read-only connection. ATTACH could reach
// other files, so only statements that read this one are accepted.
const db = new DatabaseSync(process.argv[2], { readOnly: true, allowExtension: false });
const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const objects = () => db.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
const plain = (v) => {
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : String(v);
  return v instanceof Uint8Array ? `(${v.length} bytes)` : v;
};
function table(name) {
  const found = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(name);
  if (!found) throw new Error(`there is no table called ${name}`);
  return quote(found.name);
}
function readable(sql) {
  const text = bare(sql).trim().replace(/;\s*$/, '');
  if (!/^(select|with|values)\b/i.test(text)) throw new Error('only SELECT, WITH and VALUES are allowed');
  // prepare() ignores anything after the first statement, so refuse it.
  if (text.includes(';')) throw new Error('only one statement is allowed');
  return sql;
}
// The highest rowid is instant to read and close to the number of rows.
function size(name) {
  try { return db.prepare(`SELECT max(rowid) AS n FROM ${quote(name)}`).get().n ?? 0; } catch { return 0; }
}
const links = (name) => db.prepare(`PRAGMA foreign_key_list(${quote(name)})`).all();

// Both checks keep other queries waiting, so large files are skipped.
// Following every link is much slower than reading the file once.
const CHECK_FILE = 100 * 2 ** 20;
const CHECK_LINKS = 10 * 2 ** 20;
function damaged() {
  try {
    // It also reports values that break a column's rules. The file is fine then.
    const found = db.prepare('PRAGMA quick_check(1)').get().quick_check;
    return found !== 'ok' && !/^(NULL|\S+) value in /.test(found);
  } catch (e) {
    if (e.errcode === 11) return true; // SQLITE_CORRUPT
    throw e;
  }
}
// One table at a time: a link that is defined wrongly makes the check fail.
function broken(name) {
  try { return Boolean(db.prepare(`PRAGMA foreign_key_check(${quote(name)})`).get()); } catch { return false; }
}

// Reads SQLite's plan: which tables it goes through, and with which index.
function plan(sql, params = []) {
  const steps = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r) => r.detail);
  const names = aliases(sql, objects().filter((o) => o.type === 'table').map((o) => o.name), db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'view'").all());
  const early = stopsEarly(sql) && !steps.some((s) => /TEMP B-TREE/.test(s));
  const reads = new Map();
  for (const step of steps) {
    const m = step.match(/^(SCAN|SEARCH) (?:TABLE )?(\S+)(?: AS \S+)?(?: USING (?:AUTOMATIC )?(?:PARTIAL )?(?:COVERING )?(?:INDEX (\S+)|(INTEGER PRIMARY KEY)))?/);
    const name = m && names.get(m[2].toLowerCase());
    if (!name || reads.get(name)?.whole) continue;
    if (m[1] === 'SCAN') reads.set(name, { table: name, [early ? 'start' : 'whole']: true });
    else reads.set(name, { table: name, index: m[4] ? 'primary key' : m[3] ?? 'temporary index' });
  }
  return { reads: [...reads.values()], names };
}

// A table read in full because of "column = value" may only miss an index.
function ideas(sql, { reads, names }) {
  return reads.filter((r) => r.whole && size(r.table) >= 5000).flatMap(({ table: name }) => {
    const columns = db.prepare(`PRAGMA table_info(${quote(name)})`).all().map((c) => c.name);
    for (const column of filtered(sql, name, columns, names, reads.length === 1)) {
      // An index only pays off when a value matches few rows.
      const { n } = db.prepare(`SELECT count(DISTINCT ${quote(column)}) AS n FROM (SELECT ${quote(column)} FROM ${quote(name)} LIMIT 1000)`).get();
      if (n >= 20) return [{ statement: `CREATE INDEX ${quote(`${name}_${column}`)} ON ${quote(name)} (${quote(column)})` }];
    }
    return [];
  });
}

const tasks = {
  listTables: objects,
  describeTable(name) {
    const to = new Map(links(table(name).slice(1, -1).replaceAll('""', '"')).map((l) => [l.from, l.table]));
    return db.prepare(`PRAGMA table_info(${table(name)})`).all().map((c) => ({ name: c.name, type: c.type || 'any', nullable: !c.notnull, primaryKey: Boolean(c.pk), references: to.get(c.name) }));
  },
  query(sql, params, maxRows) {
    const rows = [];
    const statement = db.prepare(readable(sql));
    statement.setReadBigInts(true); // very large numbers would fail otherwise
    for (const row of statement.iterate(...params)) {
      rows.push(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)])));
      if (rows.length >= maxRows) break;
    }
    return rows;
  },
  graph() {
    const all = objects();
    return {
      tables: all.map((o) => ({ name: o.name, view: o.type === 'view', rows: o.type === 'view' ? 0 : size(o.name) })),
      links: all.filter((o) => o.type === 'table').flatMap((o) => links(o.name).map((l) => ({ source: o.name, target: l.table }))),
      uses: all.filter((o) => o.type === 'view').flatMap((o) => { try { return plan(`SELECT * FROM ${quote(o.name)}`).reads.map((r) => ({ view: o.name, table: r.table })); } catch { return []; } }),
    };
  },
  explain(sql, params) {
    const found = plan(readable(sql), params);
    return { reads: found.reads, ideas: ideas(sql, found) };
  },
  health() {
    const one = (name) => Object.values(db.prepare(`PRAGMA ${name}`).get())[0];
    const pages = one('page_count');
    const empty = pages ? Math.round((100 * one('freelist_count')) / pages) : 0;
    const notes = [];
    const bytes = pages * one('page_size');
    if (bytes <= CHECK_FILE && damaged()) return { size: bytes, notes: [{ urgent: true, title: 'The file is damaged', text: 'Some data may be lost or wrong. Keep a copy of the file, then restore a backup or try the .recover command of the sqlite3 program.' }] };
    if (empty >= 20) notes.push({ title: `${empty}% of the file is empty space`, text: 'VACUUM gives it back. It needs a quiet moment and free disk space.' });
    const plain = objects().filter((o) => o.type === 'table');
    // Virtual tables, such as full-text search, and their helper tables can't be given a key.
    const special = new Set(db.prepare('PRAGMA table_list').all().filter((t) => t.schema === 'main' && t.type !== 'table').map((t) => t.name));
    const keyless = plain.filter((o) => !special.has(o.name) && !db.prepare(`PRAGMA table_info(${quote(o.name)})`).all().some((c) => c.pk > 0));
    if (keyless.length) notes.push({ title: `${keyless.length} ${keyless.length === 1 ? 'table has' : 'tables have'} no primary key`, text: `${keyless.slice(0, 5).map((o) => o.name).join(', ')}. Single rows are hard to find or change there.` });
    const unlinked = plain.flatMap((o) => {
      const first = new Set(db.prepare(`PRAGMA index_list(${quote(o.name)})`).all().map((i) => db.prepare(`PRAGMA index_info(${quote(i.name)})`).get()?.name));
      db.prepare(`PRAGMA table_info(${quote(o.name)})`).all().filter((c) => c.pk === 1).forEach((c) => first.add(c.name));
      return size(o.name) >= 5000 ? links(o.name).filter((l) => l.seq === 0 && !first.has(l.from)).map((l) => `${o.name}.${l.from}`) : [];
    });
    if (unlinked.length) notes.push({ title: `${unlinked.length} ${unlinked.length === 1 ? 'link has' : 'links have'} no index`, text: `Joining through ${unlinked.slice(0, 5).join(', ')} reads the whole table. An index on that column would help.` });
    const lost = bytes <= CHECK_LINKS ? plain.filter((o) => broken(o.name)) : [];
    if (lost.length) notes.push({ title: `${lost.length} ${lost.length === 1 ? 'table has' : 'tables have'} broken links`, text: `${lost.slice(0, 5).map((o) => o.name).join(', ')}. Some rows there point to rows that don’t exist.` });
    return { size: bytes, notes, biggest: plain.map((o) => ({ table: o.name, rows: size(o.name) })).sort((a, b) => b.rows - a.rows).slice(0, 6) };
  },
};

process.on('disconnect', () => process.exit());
process.on('message', ({ n, task, args }) => {
  try {
    process.send({ n, value: tasks[task](...args) });
  } catch (e) {
    process.send({ n, error: e.message });
  }
});

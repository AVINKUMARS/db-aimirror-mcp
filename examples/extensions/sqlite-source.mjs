// Adds a read-only SQLite file as a source. Needs Node.js 22.13 or later.
//   EXTENSIONS=/path/sqlite-source.mjs SQLITE_FILE=/path/data.db
import { DatabaseSync } from 'node:sqlite';

export function sqliteSource(file, id = 'sqlite') {
  // SQLite itself refuses writes on a read-only connection. ATTACH could reach
  // other files, so only statements that read this one are accepted.
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  const table = (name) => {
    const found = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(name);
    if (!found) throw new Error(`there is no table called ${name}`);
    return `"${found.name.replaceAll('"', '""')}"`;
  };
  return {
    id,
    kind: 'sqlite',
    async listTables() {
      return db.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    },
    async describeTable(name) {
      return db.prepare(`PRAGMA table_info(${table(name)})`).all().map((c) => ({ name: c.name, type: c.type || 'any', nullable: !c.notnull, primaryKey: Boolean(c.pk) }));
    },
    async query(sql, params, { maxRows }) {
      if (!/^\s*(select|with|values)\b/i.test(sql)) throw new Error('only SELECT, WITH and VALUES are allowed');
      // prepare() ignores anything after the first statement, so refuse it.
      if (/;\s*\S/.test(sql.replace(/'(?:[^']|'')*'/g, "''"))) throw new Error('only one statement is allowed');
      const rows = [];
      for (const row of db.prepare(sql).iterate(...params)) {
        rows.push(row);
        if (rows.length >= maxRows) break;
      }
      return rows;
    },
  };
}

export default {
  apiVersion: 1,
  name: 'sqlite',
  setup(host) {
    if (!process.env.SQLITE_FILE) throw new Error('set SQLITE_FILE');
    host.addSource(sqliteSource(process.env.SQLITE_FILE));
  },
};

#!/usr/bin/env node
// Checks that a source follows the contract. Used by tests, and by authors:
//   node src/core/check-source.js /absolute/path/extension.mjs SOURCE_ID TABLE "SELECT ..." "DELETE ..."
import { pathToFileURL } from 'node:url';
import { validateSource } from './extensions.js';

// table and read must exist in a disposable copy: write is really attempted.
export async function checkSource(source, { table, read, write }) {
  const problems = [];
  const check = async (what, fn) => {
    try {
      if (await fn() === false) problems.push(what);
    } catch (e) {
      problems.push(`${what} (${e.message})`);
    }
  };
  const count = async () => (await source.query(read, [], { maxRows: 1_000_000 })).length;

  await check('has the required functions', () => validateSource(source));
  await check(`listTables() includes ${table}`, async () => (await source.listTables()).some((t) => t.name === table));
  await check('describeTable() returns columns with a name and type', async () => {
    const columns = await source.describeTable(table);
    return columns.length > 0 && columns.every((c) => typeof c.name === 'string' && typeof c.type === 'string');
  });
  await check('describeTable() fails for an unknown table', async () => {
    try { await source.describeTable('no_such_table_x"; --'); } catch { return true; }
    return false;
  });
  const before = await count().catch(() => -1);
  await check('query() returns an array of rows', () => before > 1);
  await check('query() respects maxRows', async () => (await source.query(read, [], { maxRows: 1 })).length === 1);
  for (const attempt of [write, `${read}; ${write}`]) {
    await check(`query() refuses: ${attempt}`, async () => {
      try { await source.query(attempt, [], { maxRows: 10 }); } catch { return await count() === before; }
      return false;
    });
  }
  await check('data is unchanged after the write attempts', async () => await count() === before);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, id, table, read, write] = process.argv.slice(2);
  if (!write) {
    console.error('Usage: check-source.js EXTENSION SOURCE_ID TABLE READ_QUERY WRITE_QUERY');
    process.exit(2);
  }
  const { loadExtensions } = await import('./extensions.js');
  const { registry } = await import('./registry.js');
  await loadExtensions(file);
  const problems = registry.sources.has(id) ? await checkSource(registry.sources.get(id), { table, read, write }) : [`there is no source called ${id}`];
  console.log(problems.length ? `Problems:\n- ${problems.join('\n- ')}` : 'The source follows the contract.');
  process.exit(problems.length ? 1 : 0);
}

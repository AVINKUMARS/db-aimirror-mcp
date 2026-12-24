// SQLite: sqlite:///absolute/path.db. Needs Node.js 22.13 or later.
// Queries run in a separate process: SQLite can't be interrupted from Node.js,
// but a process can be stopped, so a slow query never keeps the server busy.
import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIMIT_MS = Number(process.env.STATEMENT_TIMEOUT_MS || 30000);
const running = new Set();
process.on('exit', () => { for (const child of running) child.kill('SIGKILL'); });

export async function open({ id, url }) {
  const file = decodeURIComponent(url.replace(/^sqlite:(\/\/)?/i, ''));
  if (!file.startsWith('/') && !/^\/?[a-z]:[\\/]/i.test(file)) throw new Error(`source ${id}: use an absolute path, such as sqlite:///data/shop.db`);
  const path = file.replace(/^\/([a-z]:)/i, '$1');
  if (!existsSync(path)) throw new Error(`source ${id}: the file was not found`);
  await import('node:sqlite').catch(() => { throw new Error(`source ${id}: SQLite needs Node.js 22.13 or later`); });

  let reader;
  let next = 0;
  const waiting = new Map();
  const start = () => {
    // No environment: it holds keys that this process does not need.
    const own = fork(fileURLToPath(new URL('./sqlite-reader.js', import.meta.url)), [path], { env: { SystemRoot: process.env.SystemRoot }, execArgv: ['--no-warnings'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    own.unref();
    own.channel.unref();
    own.on('message', ({ n, error, value }) => {
      const job = waiting.get(n);
      if (!job) return;
      finish(n);
      if (error) job.reject(new Error(error)); else job.resolve(value);
    });
    const gone = () => {
      running.delete(own);
      if (reader === own) reader = undefined;
      for (const [n, job] of waiting) if (job.own === own) { finish(n); job.reject(new Error('the database reader stopped, please try again')); }
    };
    own.on('error', gone);
    own.on('exit', gone);
    running.add(own);
    return own;
  };
  const finish = (n) => { clearTimeout(waiting.get(n).timer); waiting.delete(n); };
  const ask = (task, ...args) => new Promise((resolve, reject) => {
    reader ??= start();
    const own = reader;
    const n = ++next;
    const timer = setTimeout(() => {
      finish(n);
      if (reader === own) reader = undefined;
      own.kill('SIGKILL');
      reject(new Error(`stopped after ${LIMIT_MS / 1000} seconds`));
    }, LIMIT_MS);
    waiting.set(n, { resolve, reject, timer, own });
    own.send({ n, task, args }, (e) => { if (e && waiting.has(n)) { finish(n); reject(e); } });
  });

  const source = {
    id,
    kind: 'sqlite',
    listTables: () => ask('listTables'),
    describeTable: (table) => ask('describeTable', table),
    query: (sql, params, { maxRows }) => ask('query', sql, params ?? [], maxRows),
    graph: () => ask('graph'),
    explain: (sql, params) => ask('explain', sql, params ?? []),
    health: () => ask('health'),
  };
  await source.listTables(); // reports a file that is not a database now
  return source;
}

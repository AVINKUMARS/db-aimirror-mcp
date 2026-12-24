import { AsyncLocalStorage } from 'node:async_hooks';

// Measures the time a tool call spends in the database, trip included.
export const clock = new AsyncLocalStorage();

// Measures work on another source, and remembers its query for the plan.
export async function timed(work, last) {
  const call = clock.getStore();
  if (!call) return work();
  if (last) call.last = last;
  if (!call.open) call.since = performance.now();
  call.open = (call.open ?? 0) + 1;
  try { return await work(); } finally { if (!--call.open) call.ms += performance.now() - call.since; }
}

export function timeQueries(client, { keepPid = true } = {}) {
  const query = client.query.bind(client);
  client.query = (...args) => {
    const call = clock.getStore();
    if (!call) return query(...args);
    const text = typeof args[0] === 'string' ? args[0] : args[0]?.text ?? '';
    const values = args[0]?.values ?? (Array.isArray(args[1]) ? args[1] : undefined);
    if (keepPid) call.pid = client.processID;
    const read = text.replace(/^DECLARE \w+ NO SCROLL CURSOR FOR /, '');
    if (/^[\s(]*(select|with|values|table)\b/i.test(read.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' '))) call.last = { sql: read, params: values };
    // Queries that run side by side count once.
    if (!call.open) call.since = performance.now();
    call.open = (call.open ?? 0) + 1;
    const stop = () => { if (!--call.open) call.ms += performance.now() - call.since; };
    const done = args.at(-1);
    if (typeof done === 'function') return query(...args.slice(0, -1), (...result) => { stop(); done(...result); });
    const result = query(...args);
    result?.then?.(stop, stop);
    return result;
  };
}

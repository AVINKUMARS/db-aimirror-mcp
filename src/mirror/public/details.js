// Turns the facts about a step into short sentences that open to show more.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'on') for (const [event, fn] of Object.entries(v)) el.addEventListener(event, fn);
    else if (k in el) el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const count = (n) => Math.round(n).toLocaleString();
export const time = (ms) => (ms < 0.1 ? 'under 0.1 ms' : ms < 10 ? `${Number(ms.toFixed(1))} ms` : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
export const bytes = (n) => {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
};
export const friendly = (id) => {
  const name = id.split(/[.:]/).pop();
  const words = name.replace(/^(vw|v|mv|tbl)_/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_+/g, ' ').trim() || name;
  return words[0].toUpperCase() + words.slice(1);
};
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

const BIG = 5000;
const LARGE_ANSWER = 2000;
const wholeReads = (s, rowsOf) => (s.plan?.reads ?? []).filter((r) => r.whole && rowsOf(r.table) >= BIG);

// The one thing worth noticing about a step, if there is one.
export function hint(s, rowsOf) {
  if (s.slow === 'blocked') return 'Stuck: someone else has this data locked';
  if (s.slow) return 'Still going, taking its time';
  if (s.orders) return 'Found text that gives orders to an AI';
  if (s.plan?.ideas.length) return 'Could be faster with an index';
  if (s.sent?.tokens >= LARGE_ANSWER) return `Sent a lot to the AI, about ${count(s.sent.tokens)} tokens`;
  return '';
}

export function details(s, { name, rowsOf, baseTables, isView, ask, openTable, visit, isOpen, setOpen }) {
  const fold = (key, summary, ...body) => {
    const content = body.flat().filter(Boolean);
    if (!content.length) return h('p', { className: 'fact' }, summary);
    return h('details', { open: isOpen(key), on: { toggle: (e) => setOpen(key, e.target.open) } }, h('summary', {}, summary), ...content);
  };
  const p = (text) => h('p', {}, text);
  const out = [];
  if (s.message) out.push(h('p', { className: 'why-stopped' }, s.message));
  if (s.orders) {
    out.push(fold('orders', 'Text that gives orders to an AI',
      p('This text is in your data, not from you, so the AI was told to ignore it. It may be a note you wrote yourself; it is here so you can see it.'),
      h('pre', { className: 'sql' }, s.orders.join('\n\n'))));
  }
  if (s.shown !== undefined) {
    out.push(h('button', { type: 'button', className: 'open-table', on: { click: openTable } }, s.chart ? `Open the chart, ${count(s.shown)} ${s.shown === 1 ? 'row' : 'rows'}` : `Open the table, ${count(s.shown)} ${s.shown === 1 ? 'row' : 'rows'}`));
  }

  if (s.ms !== undefined) {
    const other = Math.max(0, s.ms - (s.db ?? 0) - (s.waited ?? 0));
    const parts = [['Database', s.db ?? 0, 'read'], ['Waiting for a yes or no', s.waited ?? 0, 'waiting'], ['Everything else', other, 'rest']].filter(([, ms]) => ms > 0);
    const compare = h('div', { className: 'compare', 'aria-live': 'polite' });
    const button = h('button', { type: 'button', on: { click: async () => {
      button.disabled = true;
      compare.replaceChildren(p('Having a look…'));
      try { compare.replaceChildren(...comparison(await ask(), s)); } catch (e) { compare.replaceChildren(p(e.message)); }
      button.disabled = false;
    } } }, 'Compare with other queries on these tables');
    out.push(fold('time', `Took ${time(s.ms)}${s.db ? `, ${time(s.db)} of it in the database` : ''}`,
      h('div', { className: 'bar' }, parts.map(([label, ms, kind]) => {
        const piece = h('span', { className: kind, title: `${label}: ${time(ms)}` });
        piece.style.flexGrow = String(ms);
        return piece;
      })),
      h('ul', { className: 'key' }, parts.map(([label, ms, kind]) => h('li', { className: kind }, `${label}: ${time(ms)}`))),
      p('Database time includes the trip there and back.'),
      s.plan?.reads.length && !s.source ? [button, compare] : null));
  }

  if (s.plan?.reads.length) {
    const whole = wholeReads(s, rowsOf);
    const indexed = s.plan.reads.filter((r) => r.index);
    const summary = whole.length ? `Read all of ${list(whole.map((r) => name(r.table)))}, about ${count(whole.reduce((n, r) => n + rowsOf(r.table), 0))} rows`
      : indexed.length ? 'Used an index' : s.plan.reads.some((r) => r.start) ? 'Read only until it had enough rows' : 'Read small tables in full, which is fine';
    out.push(fold('plan', summary,
      h('ul', {}, s.plan.reads.map((r) => h('li', {}, `${name(r.table)}: ${r.index ? `found through the index ${r.index}` : r.start ? 'read only until it had enough rows' : r.whole ? `read from top to bottom${rowsOf(r.table) < BIG ? ', it’s small' : ''}` : 'read'}`))),
      s.plan.ideas.map((i) => [p(i.tested ? 'This index would make it cheaper. PostgreSQL tested the idea without building it:' : 'This index might help. It’s an idea from the query plan and hasn’t been tested:'), h('pre', {}, i.statement)]),
      whole.length && !s.plan.ideas.length && !s.source ? p('Nothing to fix by adding an index here. If it only needed some of the rows, a filter would help.') : null,
      p('This is the database’s own plan for the query, looked up right after it ran.')));
  }

  if (s.sent) {
    const { tokens, asTable, heavy, columns, summary } = s.sent;
    const what = s.shown !== undefined ? 'You got the rows. The AI got only a summary' : summary && s.rows !== undefined ? 'The AI got a summary' : s.rows !== undefined ? `The AI got ${count(s.rows)} ${s.rows === 1 ? 'row' : 'rows'}` : 'The AI got an answer';
    const saving = asTable && asTable < tokens * 0.8 && tokens >= 100;
    out.push(fold('tokens', `${what}, about ${count(tokens)} tokens`,
      columns ? p(`${columns} ${columns === 1 ? 'column' : 'columns'} in each row.`) : null,
      saving ? p(`As a plain table (format csv) it would be about ${count(asTable)} tokens, ${Math.round(100 - (100 * asTable) / tokens)}% less.`) : null,
      heavy ? p(`Most of it is the column “${heavy.column}”, ${heavy.share}%. Leave it out if it isn’t needed.`) : null,
      s.shown === undefined && s.rows > 20 && !summary ? p('Just want to see the list yourself? Ask your AI to use show_table. The rows come here and the AI gets only a summary.') : null,
      p('Token counts are an estimate, at four characters each.')));
  }

  for (const view of s.tables.filter(isView)) {
    const base = baseTables(view);
    if (base.length) out.push(fold(`view-${view}`, `${name(view)} is a view over ${base.length} ${base.length === 1 ? 'table' : 'tables'}`, h('ul', {}, base.map((t) => h('li', {}, name(t) === t ? t : `${name(t)} (${t})`)))));
  }
  if (s.plan?.temporary.length) {
    out.push(fold('temporary', `Made ${s.plan.temporary.length === 1 ? 'a temporary result' : `${s.plan.temporary.length} temporary results`}`,
      p(`${list(s.plan.temporary)} existed only inside this query. Nothing was left behind in your database.`)));
  }
  if (s.tables.length) {
    out.push(h('p', { className: 'visit' }, s.tables.slice(0, 4).map((t) => h('button', { type: 'button', on: { click: () => visit(t) } }, `Open ${name(t)}`))));
  }
  if (s.detail && s.detail !== '{}') out.push(fold('query', `See what it ran (${s.tool})`, h('pre', {}, s.detail)));
  return out;
}

function comparison({ missing, queries, hidden, typical }, s) {
  const p = (text) => h('p', {}, text);
  if (missing) return [p('Your database doesn’t keep query history yet. The pg_stat_statements extension adds it.')];
  const out = [];
  if (queries.length) {
    const slower = s.db > 3 * typical && s.db - typical > 20;
    out.push(p(`Other queries on these tables usually take ${time(typical)}. This step took ${time(s.db)}${slower ? ', so it’s on the slow side.' : ', which is fine.'}`));
    out.push(h('ol', {}, queries.map((q) => h('li', {}, `${time(q.ms)} on average, ran ${q.calls === 1 ? 'once' : `${count(q.calls)} times`}`, h('pre', {}, q.query)))));
    out.push(p('This is everything PostgreSQL remembers for these tables. It can include earlier AI queries, and its times leave out the trip to the server.'));
  } else out.push(p('No other queries on these tables that this login can see.'));
  if (hidden) out.push(p(`${count(hidden)} queries belong to other logins, so they’re hidden. To include your app’s queries, grant pg_read_all_stats to this login.`));
  return out;
}

// An open block as text: the same facts as the layers in 3D, and more.
export function blockView(b, { id, name, steps, title, incoming, visit, toStep, back, friendlyNames }) {
  const p = (text, props = {}) => h('p', props, text);
  const size = b.view ? 'This is a view. It stores no rows itself.' : `About ${count(b.rows)} rows${b.size === null ? '' : `, ${bytes(b.size)}`}${b.indexes === undefined ? '' : `, ${b.indexes} ${b.indexes === 1 ? 'index' : 'indexes'}`}.`;
  const go = (t, text) => h('li', {}, h('button', { type: 'button', on: { click: () => visit(t) } }, text));
  const outgoing = b.columns.filter((c) => c.link && c.link !== id);
  const used = b.columns.filter((c) => c.used);
  return [
    h('button', { type: 'button', id: 'back', on: { click: back } }, 'Back to all tables'),
    h('h2', {}, name(id)),
    friendlyNames ? p(id, { className: 'quiet' }) : null,
    p(size), b.comment ? p(b.comment) : null,
    h('h3', {}, 'What your AI did here'),
    steps.length ? h('ol', { className: 'visits' }, steps.map(({ s, i }) => h('li', {}, h('button', { type: 'button', on: { click: () => toStep(i) } }, `${i + 1}. ${title(s)}`))))
      : p('Nothing yet. It hasn’t been to this table.'),
    outgoing.length || incoming.length ? h('h3', {}, 'Go to a linked table') : null,
    outgoing.length || incoming.length ? h('ul', { className: 'links' },
      outgoing.map((c) => go(c.link, `${name(c.link)}, through ${c.name}`)),
      incoming.slice(0, 12).map((t) => go(t, `${name(t)} points here`))) : null,
    incoming.length > 12 ? p(`${count(incoming.length - 12)} more tables point here.`) : null,
    h('h3', {}, `${count(b.columns.length)} ${b.columns.length === 1 ? 'column' : 'columns'}${used.length ? `, ${count(used.length)} used by your AI` : ''}`),
    h('ul', { className: 'columns' }, b.columns.map((c) => h('li', { 'data-column': c.name, className: c.used ? c.kind : '' },
      h('span', {}, c.name), h('small', {}, [c.type, c.key && 'unique key', c.used && `in ${count(c.used)} ${c.used === 1 ? 'query' : 'queries'}`].filter(Boolean).join(', '))))),
    used.length ? p('Used means the column’s name appears in a query on this table.', { className: 'quiet' }) : null,
  ].flat().filter(Boolean);
}

export function healthView(d, name) {
  const several = Number(d.postgres) + d.sources.length > 1;
  return [
    ...(d.postgres ? [several && h('h2', {}, 'PostgreSQL'), ...postgresHealth(d, name)] : []),
    ...d.sources.flatMap((s) => [several && h('h2', {}, `${friendly(s.id)}, ${s.kind}`), ...sourceHealth(s, (t) => name(`${s.id}:${t}`))]),
  ].filter(Boolean);
}

function sizes(tables, name) {
  const measure = (t) => t.size ?? t.rows;
  const largest = Math.max(1, ...tables.map(measure));
  return h('ul', { className: 'sizes' }, tables.map((t) => {
    const bar = h('span', { className: 'size' });
    bar.style.width = `${Math.max(1, (100 * measure(t)) / largest)}%`;
    return h('li', { title: t.table }, h('span', {}, name(t.table)), h('span', {}, `${t.size === undefined ? '' : `${bytes(t.size)}, `}about ${count(t.rows)} rows`), h('span', { className: 'track' }, bar));
  }));
}

// What any other database can report: size, notes and its biggest tables.
function sourceHealth({ none, error, size, notes = [], biggest = [], kind }, name) {
  if (error) return [h('p', {}, `Couldn’t check just now. ${error}`)];
  if (none) return [h('p', {}, `There’s no health check for ${kind} yet.`)];
  return [
    h('p', { className: 'verdict' }, notes.some((n) => n.urgent) ? 'This needs a look now.' : notes.length ? 'Running fine. Something to tidy up when you have time.' : 'All good here.'),
    ...notes.map((n) => h('details', {}, h('summary', {}, n.title), h('p', {}, n.text))),
    size !== undefined && h('dl', {}, h('dt', {}, 'Database size'), h('dd', {}, bytes(size))),
    biggest.length > 0 && h('h3', {}, 'Biggest tables'), biggest.length > 0 && sizes(biggest, name),
  ].filter(Boolean);
}

function postgresHealth(d, name) {
  const p = (text) => h('p', {}, text);
  const items = (rows, text) => h('ul', {}, rows.map((r) => h('li', {}, text(r))));
  const finding = (bad, summary, ...body) => bad && h('details', {}, h('summary', {}, summary), ...body);
  const n = (k, one, many) => `${count(k)} ${k === 1 ? one : many}`;
  const urgent = [
    finding(d.blocked > 0, `${n(d.blocked, 'query is', 'queries are')} stuck behind a lock`, p('Another session is holding the data. Ask your AI to check live_activity to see who.')),
    finding(d.slow > 0, `${n(d.slow, 'query has', 'queries have')} been running over 10 seconds`, p('It may be fine for a big report. If nobody expects it, check live_activity.')),
    finding(d.forgotten > 0, `${n(d.forgotten, 'session has', 'sessions have')} left a transaction open`, p('An open transaction can block others and stops clean-up.')),
    finding(d.connections > 0.8 * d.most_connections, 'Nearly out of connections', p(`${d.connections} of ${d.most_connections} are in use.`)),
    finding(d.age > 50, 'Transaction IDs are getting old', p(`${d.age}% of the limit is used. Check that autovacuum is running.`)),
  ].filter(Boolean);
  const later = [
    finding(d.scanned.length, `${n(d.scanned.length, 'table is', 'tables are')} often read from top to bottom`, p('An index may help.'), items(d.scanned, (t) => `${name(t.table)}: ${count(t.times)} full reads, ${count(t.rows)} rows`)),
    finding(d.cleanup.length, `${n(d.cleanup.length, 'table needs', 'tables need')} a clean-up`, p('They hold many old row versions. VACUUM clears them.'), items(d.cleanup, (t) => `${name(t.table)}: ${t.percent}% old rows`)),
    finding(d.unused.length, `${n(d.unused.length, 'large index has', 'large indexes have')} not been used`, p('Counted since the statistics were last reset. Check your replicas and month-end jobs before removing one.'), items(d.unused, (i) => `${i.index}: ${bytes(i.size)}`)),
  ].filter(Boolean);
  return [
    h('p', { className: 'verdict' }, urgent.length ? 'This needs a look now.' : later.length ? 'Running fine. A few things to tidy up when you have time.' : 'All good here.'),
    ...urgent, ...later,
    h('dl', {},
      h('dt', {}, 'Database size'), h('dd', {}, bytes(d.size)),
      h('dt', {}, 'Connections'), h('dd', {}, `${d.connections} of ${d.most_connections}`),
      d.memory !== null && [h('dt', {}, 'Read from memory'), h('dd', {}, `${d.memory}%`)]),
    d.biggest.length > 0 && h('h3', {}, 'Biggest tables'),
    d.biggest.length > 0 && sizes(d.biggest, name),
    d.hidden > 0 && h('p', { className: 'quiet' }, `This login can’t see what ${n(d.hidden, 'other session is', 'other sessions are')} running, so slow queries there aren’t counted.`),
  ].flat().filter(Boolean);
}

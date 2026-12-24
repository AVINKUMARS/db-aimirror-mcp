// Who used the database, and what it cost. Made from the steps on this page.
import { count, h, time } from './details.js';

export function usage(steps) {
  const by = new Map();
  for (const s of steps) {
    const id = `${s.client}/${s.session}`;
    if (!by.has(id)) by.set(id, { id, client: s.client, session: s.session, steps: 0, stopped: 0, db: 0, tokens: 0, tables: new Set(), last: s.time });
    const u = by.get(id);
    u.steps++;
    u.stopped += s.state === 'stopped';
    u.db += s.db ?? 0;
    u.tokens += s.sent?.tokens ?? 0;
    s.tables.forEach((t) => u.tables.add(t));
    if (s.time > u.last) u.last = s.time;
    if ((s.db ?? 0) > (u.slowest?.db ?? 0)) u.slowest = s;
    if ((s.sent?.tokens ?? 0) > (u.largest?.sent.tokens ?? 0)) u.largest = s;
  }
  return [...by.values()].map((u) => ({ ...u, tables: u.tables.size })).sort((a, b) => b.tokens - a.tokens || b.steps - a.steps);
}

export function usageView(list, { title, toStep }) {
  if (!list.length) return [h('p', {}, 'Nobody has used your database since this page started watching.')];
  const total = Math.max(1, ...list.map((u) => u.tokens));
  const link = (text, s) => s && h('li', {}, `${text}: `, h('button', { type: 'button', on: { click: () => toStep(s) } }, title(s)));
  return [
    h('p', {}, `${count(list.length)} ${list.length === 1 ? 'conversation' : 'conversations'}, about ${count(list.reduce((n, u) => n + u.tokens, 0))} tokens sent to AIs.`),
    ...list.map((u) => {
      const bar = h('span', { className: 'size' });
      bar.style.width = `${Math.max(1, (100 * u.tokens) / total)}%`;
      return h('section', { className: 'user' }, h('h3', {}, u.client, h('small', {}, ` ${u.session}, last seen ${new Date(u.last).toLocaleTimeString()}`)),
        h('span', { className: 'track' }, bar),
        h('p', {}, `About ${count(u.tokens)} tokens in ${count(u.steps)} ${u.steps === 1 ? 'step' : 'steps'}. ${time(u.db)} in the database, ${count(u.tables)} ${u.tables === 1 ? 'table' : 'tables'}${u.stopped ? `, ${count(u.stopped)} stopped` : ''}.`),
        h('ul', {}, link(`Slowest, ${time(u.slowest?.db ?? 0)}`, u.slowest), link(`Most tokens, ${count(u.largest?.sent.tokens ?? 0)}`, u.largest)));
    }),
    h('p', { className: 'quiet' }, 'Counted from the steps this server still remembers, up to the last 500. Tokens are an estimate, at four characters each.'),
  ];
}

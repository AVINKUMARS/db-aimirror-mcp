// Writes the steps as a Markdown document that a person can keep or share.
// Rows are never part of it: the mirror does not have them.
import { count, time } from './details.js';

const inline = (s) => String(s).replace(/\s+/g, ' ').replace(/([\\`*_[\]<>|#])/g, '\\$1').trim();
const block = (sql) => { const fence = '`'.repeat(Math.max(3, ...[...sql.matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${fence}sql\n${sql}\n${fence}`; };

export function report(steps, { title, name, now = new Date() }) {
  const sum = (f) => steps.reduce((n, s) => n + (f(s) ?? 0), 0);
  const tables = [...new Set(steps.flatMap((s) => s.tables))];
  const stopped = steps.filter((s) => s.state === 'stopped').length;
  const who = [...new Set(steps.map((s) => s.client))];
  const lines = [
    '# What the AI did', '',
    `Saved ${now.toLocaleString()}. ${who.map(inline).join(', ')} took ${count(steps.length)} ${steps.length === 1 ? 'step' : 'steps'}, spent ${time(sum((s) => s.db))} in the database and received about ${count(sum((s) => s.sent?.tokens))} tokens.${stopped ? ` ${count(stopped)} ${stopped === 1 ? 'step was' : 'steps were'} stopped.` : ''}`, '',
  ];
  if (tables.length) lines.push(`Tables: ${tables.map((t) => inline(name(t))).join(', ')}`, '');
  steps.forEach((s, i) => {
    lines.push(`## ${i + 1}. ${inline(title(s))}`, '');
    const facts = [new Date(s.time).toLocaleTimeString(), s.state === 'done' ? '' : s.state, s.rows !== undefined && `${count(s.rows)} ${s.rows === 1 ? 'row' : 'rows'}`, s.ms !== undefined && time(s.ms), s.tables.length && s.tables.map((t) => inline(name(t))).join(', ')].filter(Boolean);
    lines.push(`${facts.join(', ')}`, '');
    if (s.message) lines.push(`> ${inline(s.message)}`, '');
    if (s.detail && s.detail !== '{}') lines.push(block(s.detail), '');
    for (const idea of s.plan?.ideas ?? []) lines.push('Could be faster with this index:', '', block(idea.statement), '');
  });
  lines.push('The titles are the reasons the AI gave. What it thinks privately cannot be seen.');
  return `${lines.join('\n')}\n`;
}

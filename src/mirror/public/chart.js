// Draws a small chart from the rows of a table: the first column gives the
// labels and the first column with numbers gives the values.
export function series({ columns, rows }, most = 40) {
  const number = (v) => v !== null && v !== '' && Number.isFinite(Number(v));
  const value = columns.findIndex((c, i) => i > 0 && rows.some((r) => number(r[i])) && rows.every((r) => r[i] === null || number(r[i])));
  if (value < 0 || !rows.length) return undefined;
  const used = rows.filter((r) => r[value] !== null).slice(0, most);
  return { label: columns[0], value: columns[value], left: rows.length - used.length, points: used.map((r) => ({ label: String(r[0] ?? 'empty'), value: Number(r[value]) })) };
}

// Round numbers for the scale: 0, 50, 100 and not 0, 43.7, 87.4.
export function ticks(low, high, about = 4) {
  if (low === high) high = low + 1; // only zeros: still draw a scale
  const raw = (high - low || 1) / about;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((n) => n * unit >= raw) * unit;
  const out = [];
  for (let v = Math.floor(low / step) * step; v < high + step * 0.999; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

const svg = (tag, props, ...children) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  el.append(...children);
  return el;
};

export function chart(data, kind, title) {
  const values = data.points.map((p) => p.value);
  const marks = ticks(Math.min(0, ...values), Math.max(0, ...values));
  const [low, high] = [marks[0], marks.at(-1)];
  const short = (n) => n.toLocaleString(undefined, { notation: Math.abs(n) >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 2 });
  const root = (w, h, ...children) => svg('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart', role: 'img', 'aria-label': `Chart of ${data.value} by ${data.label}: ${title}. The table below has the same numbers.` }, ...children);
  const cut = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
  if (kind === 'line') {
    const [W, H, L, B] = [720, 300, 64, 34];
    const x = (i) => L + (data.points.length === 1 ? 0.5 : i / (data.points.length - 1)) * (W - L - 24);
    const y = (v) => 12 + (1 - (v - low) / (high - low)) * (H - B - 12);
    const every = Math.ceil(data.points.length / 7);
    return root(W, H,
      ...marks.flatMap((m) => [svg('line', { x1: L, x2: W - 10, y1: y(m), y2: y(m), class: m === 0 ? 'zero' : 'grid' }), svg('text', { x: L - 8, y: y(m) + 5, 'text-anchor': 'end' }, short(m))]),
      svg('path', { d: data.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(''), class: 'path' }),
      ...data.points.map((p, i) => svg('circle', { cx: x(i), cy: y(p.value), r: 4 }, svg('title', {}, `${p.label}: ${p.value.toLocaleString()}`))),
      ...data.points.flatMap((p, i) => (i % every ? [] : [svg('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, cut(p.label, 12))])));
  }
  // Bars lie flat, so long names stay readable.
  const [W, L, ROW] = [720, 190, 26];
  const x = (v) => L + ((v - low) / (high - low)) * (W - L - 80);
  return root(W, data.points.length * ROW + 8, svg('line', { x1: x(0), x2: x(0), y1: 2, y2: data.points.length * ROW + 4, class: 'zero' }), ...data.points.flatMap((p, i) => {
    const top = i * ROW + 5;
    return [svg('text', { x: L - 8, y: top + 14, 'text-anchor': 'end' }, cut(p.label, 24)), svg('rect', { x: Math.min(x(0), x(p.value)), y: top, width: Math.max(1, Math.abs(x(p.value) - x(0))), height: ROW - 8 }, svg('title', {}, `${p.label}: ${p.value.toLocaleString()}`)),
      svg('text', { x: Math.max(x(0), x(p.value)) + 6, y: top + 14 }, short(p.value))];
  }));
}

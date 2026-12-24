// Picks what to draw: the tables the agent used and the ones linked to them,
// or the largest tables before it has used any.
// A large database would otherwise be a cloud of dots.
export function choose(graph, used, { limit = 24, only = false } = {}) {
  const known = new Map(graph.tables.map((t) => [t.id, t]));
  const picked = new Set(used.filter((id) => known.has(id)));
  if (only) limit = 0;
  const near = graph.links.flatMap((l) => (picked.has(l.source) ? [l.target] : picked.has(l.target) ? [l.source] : []))
    .filter((id) => known.has(id) && !picked.has(id)).sort((a, b) => known.get(b).rows - known.get(a).rows);
  for (const id of picked.size ? near : known.keys()) {
    if (picked.size >= limit) break;
    picked.add(id);
  }
  return { tables: [...picked].map((id) => known.get(id)), links: graph.links.filter((l) => picked.has(l.source) && picked.has(l.target)) };
}

// A small 3D engine on a 2D canvas: enough for boxes, arcs and one light.
const LIFT = 0.55;

// Places linked tables near each other. The same schema always looks the same.
// Tables that were already in view start where they were.
export function arrange(graph, before = new Map()) {
  const nodes = graph.tables.map((t, i) => {
    const angle = i * 2.399963;
    const radius = 1.5 * Math.sqrt(i + 0.6);
    const old = before.get(t.id);
    return { ...t, x: old?.x ?? Math.cos(angle) * radius, z: old?.z ?? Math.sin(angle) * radius, h: 0.35 + 0.42 * Math.log10(t.rows + 1), w: t.view ? 0.34 : 0.46 };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links = graph.links.map((l) => [byId.get(l.source), byId.get(l.target)]).filter(([a, b]) => a && b && a !== b);
  for (let round = 0; round < 160; round++) {
    const heat = 0.12 * (1 - round / 160);
    for (const [a, b] of links) {
      const dx = b.x - a.x; const dz = b.z - a.z;
      const d = Math.hypot(dx, dz) || 0.01;
      const pull = (d - 2.1) * heat * 0.7 / d;
      a.x += dx * pull; a.z += dz * pull; b.x -= dx * pull; b.z -= dz * pull;
    }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]; const b = nodes[j];
        const dx = b.x - a.x; const dz = b.z - a.z;
        const d = Math.hypot(dx, dz) || 0.01;
        if (d < 1.9) {
          const push = (1.9 - d) * 0.5 / d;
          a.x -= dx * push; a.z -= dz * push; b.x += dx * push; b.z += dz * push;
        }
      }
    }
  }
  const cx = nodes.reduce((s, n) => s + n.x, 0) / (nodes.length || 1);
  const cz = nodes.reduce((s, n) => s + n.z, 0) / (nodes.length || 1);
  for (const n of nodes) { n.x -= cx; n.z -= cz; }
  return { nodes, links, byId, radius: Math.max(3, ...nodes.map((n) => Math.hypot(n.x, n.z))) };
}

export class Camera {
  constructor() { Object.assign(this, { yaw: 0.6, pitch: 0.5, distance: 16, tx: 0, ty: 0, tz: 0, shift: 0 }); }

  static far(radius, width, height) {
    return Math.max(7, radius * (width < height ? 3.1 : 2.35) + 3);
  }

  // Keeps the scene in the free space between the title and the controls.
  resize(width, height, top = 0, bottom = height) {
    this.cx = width / 2;
    this.cy = top + (bottom - top) * 0.56;
    this.focal = Math.min(Math.min(width, height) * 1.15, (bottom - top) * 1.75);
    this.update();
  }

  update() {
    this.sy = Math.sin(this.yaw); this.cyaw = Math.cos(this.yaw);
    this.sp = Math.sin(this.pitch); this.cp = Math.cos(this.pitch);
  }

  // Returns [x, y, depth, scale] on screen.
  project(x, y, z) {
    x -= this.tx; y -= this.ty; z -= this.tz;
    const rx = x * this.cyaw - z * this.sy;
    const rz = x * this.sy + z * this.cyaw;
    const ry = y * this.cp + rz * this.sp;
    const depth = Math.max(0.2, rz * this.cp - y * this.sp + this.distance);
    const s = this.focal / depth;
    return [this.cx + this.shift + rx * s, this.cy - ry * s, depth, s];
  }
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (c, alpha = 1) => `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
const STONE = [246, 249, 250];
const SHADE = [128, 148, 162];
const INK = [23, 38, 51];

const SIDES = [[0, 1], [1, 2], [2, 3], [3, 0]];
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

const trace = (ctx, points) => {
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
};

// Draws a box from height y0 to y1 and returns the faces that can be seen.
function box(ctx, cam, { x, z, w, y0 = 0, y1 }, tint, amount, alpha = 1) {
  const base = CORNERS.map(([a, b]) => cam.project(x + a * w, y0, z + b * w));
  const lid = CORNERS.map(([a, b]) => cam.project(x + a * w, y1, z + b * w));
  const faces = SIDES.map(([a, b], i) => ({ a, b, i, d: base[a][2] + base[b][2] })).sort((p, q) => q.d - p.d).slice(2)
    .map(({ a, b, i }) => ({ points: [base[a], base[b], lid[b], lid[a]], light: [0.45, 0.7, 0.3, 0.55][i] }));
  if (y1 > y0) faces.push({ points: lid, light: 1 });
  for (const { points, light } of faces) {
    trace(ctx, points);
    ctx.fillStyle = rgb(mix(mix(SHADE, STONE, light), tint, amount), alpha);
    ctx.fill();
  }
  return faces.map((f) => f.points);
}

export function inside(points, x, y) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i]; const [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

// What is under the pointer. Things drawn last lie on top.
export function pick(targets, x, y) {
  return targets.findLast((t) => (t.r ? Math.hypot(x - t.x, y - t.y) <= t.r + 3 : t.faces.some((f) => inside(f, x, y))));
}

// An open block is a stack of layers, one for each column, the first on top.
const STEP = 0.36;
const THICK = 0.22;
export const stackHeight = (count) => count * STEP;
const between = (a, b, t) => a + (b - a) * t;

// Chooses the columns that fit: used ones and keys first, in their own order.
export function layersOf(columns, limit) {
  if (columns.length <= limit) return columns;
  const weight = (c) => (c.used ? 4 : 0) + (c.key ? 2 : 0) + (c.link ? 1 : 0);
  const keep = new Set([...columns].sort((a, b) => weight(b) - weight(a)).slice(0, limit));
  return columns.filter((c) => keep.has(c));
}

// Moves a name to the nearest free place: first to the side, so that it stays
// next to its own block, then down and up in small steps. Returns false, with
// the first place kept, when there is none.
export function settle(spot, clear, { width, bottom }, steps) {
  const inside = (x) => Math.max(4, Math.min(x, width - spot.w - 4));
  const shift = spot.w / 2 - 8;
  const across = steps ? [0, shift, -shift].map((d) => inside(spot.x + d)) : [inside(spot.x)];
  const start = Math.min(spot.y, bottom - spot.h);
  for (let i = 0; i <= steps * 2; i++) {
    spot.y = start + Math.ceil(i / 2) * (spot.h + 2) * (i % 2 ? 1 : -1);
    if (spot.y < 0 || spot.y + spot.h > bottom) continue;
    for (spot.x of across) if (clear(spot)) return true;
  }
  [spot.x, spot.y] = [across[0], start];
  return false;
}

export function draw(ctx, cam, world, scene, size) {
  const { width, height } = size;
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#eef2f4'); sky.addColorStop(0.5, '#dfe6ea'); sky.addColorStop(1, '#b4c3cd');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  const open = new Map((scene.open ?? []).map((o) => [o.id, o]));
  const fade = Math.max(0, ...[...open.values()].map((o) => o.amount));
  const linked = new Set(world.links.flatMap(([a, b]) => (open.has(a.id) ? [b.id] : open.has(b.id) ? [a.id] : [])));
  const strength = (n) => 1 - fade * (linked.has(n.id) ? 0.45 : 0.86);
  const targets = [];

  const order = world.nodes.map((n) => ({ n, d: cam.project(n.x, 0, n.z)[2] })).sort((a, b) => b.d - a.d);
  const tintOf = (n) => scene.touched.get(n.id);
  for (const { n } of order) {
    if (open.has(n.id)) continue;
    const t = tintOf(n);
    box(ctx, cam, { ...n, y1: -n.h }, t?.color ?? STONE, t?.amount ?? 0, 0.3 * strength(n));
  }
  ctx.fillStyle = 'rgba(205,216,223,.38)';
  ctx.fillRect(0, 0, width, height);

  for (const [a, b] of world.links) {
    const p = cam.project(a.x, 0, a.z); const q = cam.project(b.x, 0, b.z);
    const near = scene.hover?.id && (a.id === scene.hover.id || b.id === scene.hover.id);
    ctx.lineWidth = near ? 2.4 : 1.2;
    ctx.strokeStyle = near ? 'rgba(23,38,51,.8)' : `rgba(74,91,105,${0.34 * (1 - fade * 0.8)})`;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
  }

  const labels = [];
  const onStack = open.has(scene.actor?.on);
  for (const { n } of order) {
    const t = tintOf(n);
    n.screen = cam.project(n.x, n.h, n.z);
    n.bottom = cam.project(n.x, 0, n.z)[1];
    if (open.has(n.id)) continue;
    const faces = box(ctx, cam, { ...n, y1: n.h }, t?.color ?? STONE, t?.amount ?? 0, strength(n));
    targets.push({ type: 'block', id: n.id, faces });
    const pointed = scene.hover?.type === 'block' && scene.hover.id === n.id;
    if (pointed || (t?.ring && !fade)) {
      ctx.strokeStyle = pointed ? rgb(INK) : rgb(t.color); ctx.lineWidth = 2.5;
      trace(ctx, faces.at(-1)); ctx.stroke();
    }
    if (fade > 0.5 ? linked.has(n.id) : t || world.nodes.length <= 30) labels.push({ n, strong: fade > 0.5 || Boolean(t), now: Boolean(t?.ring) && !fade, depth: n.screen[2] });
  }

  const used = [];
  const hulls = [];
  const stand = (t) => { targets.push(t); used.push({ x: t.x - t.r * 0.8, y: t.y - t.r * 1.3, w: t.r * 1.6, h: t.r * 2.2 }); };
  ctx.textBaseline = 'middle';
  for (const o of open.values()) {
    const n = world.byId.get(o.id);
    if (!n) continue;
    const total = o.layers.length || 1;
    for (let k = total - 1; k >= 0; k--) {
      const layer = o.layers[k];
      const up = total - 1 - k;
      const y0 = between((up * n.h) / total, up * STEP, o.amount);
      const slab = { x: n.x, z: n.z, w: n.w * between(1, 1.55, o.amount), y0, y1: y0 + between(n.h / total, THICK, o.amount) };
      const pointed = scene.hover?.type === 'layer' && scene.hover.name === layer?.name;
      const goal = layer?.link && world.byId.get(layer.link);
      const middle = (slab.y0 + slab.y1) / 2;
      if (goal && goal !== n && o.amount > 0.3) {
        ctx.strokeStyle = rgb(pointed ? INK : [74, 91, 105], (pointed ? 0.9 : 0.4) * o.amount); ctx.lineWidth = pointed ? 2.4 : 1.4;
        ctx.beginPath();
        for (let i = 0; i <= 20; i++) {
          const p = along({ x: n.x, y: middle, z: n.z }, { x: goal.x, y: goal.h, z: goal.z }, i / 20, 1);
          const q = cam.project(p.x, p.y, p.z);
          if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
        }
        ctx.stroke();
      }
      const faces = box(ctx, cam, slab, layer?.color ?? STONE, layer?.color ? 0.75 : 0, 1);
      hulls.push(...faces.flat());
      if (!layer) continue;
      if (o.amount > 0.9) targets.push({ type: 'layer', id: o.id, name: layer.name, link: layer.link, faces });
      if (pointed) { ctx.strokeStyle = rgb(INK); ctx.lineWidth = 2; for (const f of faces) { trace(ctx, f); ctx.stroke(); } }
      if (o.amount < 0.6) continue;
      const right = Math.max(...faces.flat().map((p) => p[0])) + 12;
      const y = cam.project(n.x, middle, n.z)[1];
      const alpha = (o.amount - 0.6) / 0.4;
      ctx.textAlign = 'left';
      ctx.font = `14px ${scene.face}`;
      const long = ctx.measureText(layer.label).width;
      const note = [layer.type, layer.goes].filter(Boolean).join(', ');
      ctx.font = `12px ${scene.face}`;
      const extra = ctx.measureText(note).width;
      const roomy = right + long + extra + 18 < width;
      const spot = { x: right - 5, y: y - 9, w: long + 10 + (roomy ? extra + 8 : 0), h: 18 };
      used.push(spot);
      ctx.fillStyle = `rgba(246,248,249,${0.9 * alpha})`; ctx.fillRect(spot.x, spot.y, spot.w, spot.h);
      ctx.font = `14px ${scene.face}`; ctx.fillStyle = rgb(layer.color ?? INK, alpha); ctx.fillText(layer.label, right, y + 0.5);
      if (roomy) { ctx.font = `12px ${scene.face}`; ctx.fillStyle = `rgba(74,91,105,${alpha})`; ctx.fillText(note, right + long + 8, y + 0.5); }
    }
  }

  if (hulls.length && fade > 0.5) { // names of other tables stay off the stack
    const xs = hulls.map((p) => p[0]); const ys = hulls.map((p) => p[1]);
    used.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
  }
  for (const arc of scene.arcs) {
    const span = Math.hypot(arc.to.x - arc.from.x, arc.to.z - arc.from.z);
    if (arc.dots) { // the trail of a jump
      const many = Math.max(7, Math.round(span * 4));
      ctx.fillStyle = rgb(arc.color, arc.alpha * (1 - fade));
      for (let i = 1; i < many && i / many <= arc.progress; i++) {
        const p = along(arc.from, arc.to, i / many, span);
        const [sx, sy] = cam.project(p.x, p.y, p.z);
        ctx.beginPath(); ctx.arc(sx, sy, arc.width * (i % 2 ? 1 : 0.65), 0, 7); ctx.fill();
      }
      continue;
    }
    const count = 26;
    const last = Math.max(1, Math.round(count * arc.progress));
    ctx.strokeStyle = rgb(arc.color, arc.alpha * (1 - fade)); ctx.lineWidth = arc.width; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= last; i++) {
      const p = along(arc.from, arc.to, i / count, span);
      const s = cam.project(p.x, p.y, p.z);
      if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]);
    }
    ctx.stroke();
  }

  if (scene.actor && !onStack && fade < 1) stand(scene.actor.draw(ctx, cam, 1 - fade));
  if (scene.light && fade < 1) {
    ctx.globalAlpha = 1 - fade;
    const { x, y, z, color, pulse } = scene.light;
    for (const [level, strength] of [[-y, 0.35], [y, 1]]) {
      const [sx, sy, , s] = cam.project(x, level, z);
      const r = Math.max(9, 0.34 * s) * (1 + 0.18 * pulse);
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 2.6);
      glow.addColorStop(0, rgb([255, 255, 255], strength)); glow.addColorStop(0.22, rgb(color, 0.95 * strength));
      glow.addColorStop(0.42, rgb(color, 0.34 * strength)); glow.addColorStop(1, rgb(color, 0));
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(sx, sy, r * 2.6, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (onStack) stand(scene.actor.draw(ctx, cam, 1, fade));
  const clear = (r) => used.every((u) => r.x > u.x + u.w || r.x + r.w < u.x || r.y > u.y + u.h || r.y + r.h < u.y);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const m of fade > 0.3 ? [] : scene.marks) {
    const [x, y] = cam.project(m.at.x, m.at.y + (m.above ?? 0.16), m.at.z);
    const r = m.current ? 14 : 11;
    const spot = { x: x - r, y: y - r - 16, w: 2 * r, h: 2 * r };
    while (!clear(spot) && spot.y > 0) spot.y -= 2 * r + 2;
    used.push(spot);
    targets.push({ type: 'mark', step: m.step, x, y: spot.y + r, r });
    if (scene.hover?.type === 'mark' && scene.hover.step === m.step) { ctx.fillStyle = rgb(INK); ctx.beginPath(); ctx.arc(x, spot.y + r, r + 3, 0, 7); ctx.fill(); }
    ctx.fillStyle = rgb(m.color); ctx.beginPath(); ctx.arc(x, spot.y + r, r, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `${m.current ? 15 : 12}px ${scene.face}`; ctx.fillText(m.label, x, spot.y + r + 1);
  }
  labels.sort((a, b) => b.now - a.now || b.strong - a.strong || a.depth - b.depth);
  for (const { n, strong, now } of labels) {
    ctx.font = `${strong ? 15 : 13}px ${scene.face}`;
    const w = ctx.measureText(n.label ?? n.name).width + 10;
    const spot = { x: n.screen[0] - w / 2, y: n.bottom + n.w * n.screen[3] * 0.75, w, h: 20 };
    if (!settle(spot, clear, { width, bottom: size.bottom ?? height }, strong ? 5 : 0) && !now) continue;
    used.push(spot);
    if (now) { // other names stay off the block the agent is on
      const half = n.w * n.screen[3] * 1.1;
      used.push({ x: n.screen[0] - half, y: n.screen[1], w: 2 * half, h: Math.max(0, n.bottom - n.screen[1]) });
    }
    ctx.fillStyle = strong ? 'rgba(246,248,249,.92)' : 'rgba(223,230,234,.7)';
    ctx.fillRect(spot.x, spot.y, spot.w, spot.h);
    ctx.fillStyle = rgb(INK, strong ? 1 : 0.75);
    ctx.fillText(n.label ?? n.name, spot.x + spot.w / 2, spot.y + 10.5);
  }
  targets.find((t) => t.type === 'wolf')?.speak?.();
  return targets;
}

export function along(from, to, t, span = Math.hypot(to.x - from.x, to.z - from.z)) {
  return { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t, y: from.y + (to.y - from.y) * t + Math.sin(Math.PI * t) * (LIFT + span * 0.16) };
}

// How long a live step stays before the next. When many wait, it hurries.
export const pace = (waiting) => (waiting > 12 ? 180 : waiting > 5 ? 450 : 1300);

// The tables that best match what a person typed: exact, then start, then part.
export function findTables(text, tables, name = (id) => id, most = 8) {
  const words = text.toLowerCase().split(/[\s_.:]+/).filter(Boolean);
  if (!words.length) return [];
  const whole = words.join(' ');
  return tables.map((t) => {
    const plain = `${t.id} ${name(t.id)}`.toLowerCase().replace(/[_.:]+/g, ' ');
    const own = t.name.toLowerCase().replace(/_+/g, ' ');
    if (!words.every((w) => plain.includes(w))) return undefined;
    return { id: t.id, rows: t.rows, rank: own === whole || t.id.toLowerCase() === text.trim().toLowerCase() ? 0 : own.startsWith(whole) ? 1 : own.includes(whole) ? 2 : 3 };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || b.rows - a.rows).slice(0, most).map((t) => t.id);
}

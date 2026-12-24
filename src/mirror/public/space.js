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
  constructor() { this.yaw = 0.6; this.pitch = 0.5; this.distance = 16; }

  fit(radius, width, height) {
    this.distance = Math.max(7, radius * (width < height ? 3.1 : 2.35) + 3);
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
    const rx = x * this.cyaw - z * this.sy;
    const rz = x * this.sy + z * this.cyaw;
    const ry = y * this.cp + rz * this.sp;
    const depth = Math.max(0.2, rz * this.cp - y * this.sp + this.distance);
    const s = this.focal / depth;
    return [this.cx + rx * s, this.cy - ry * s, depth, s];
  }
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (c, alpha = 1) => `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
const STONE = [246, 249, 250];
const SHADE = [128, 148, 162];
const INK = [23, 38, 51];

const SIDES = [[0, 1], [1, 2], [2, 3], [3, 0]];
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

function box(ctx, cam, n, tint, amount, mirror) {
  const top = mirror ? -n.h : n.h;
  const base = CORNERS.map(([a, b]) => cam.project(n.x + a * n.w, 0, n.z + b * n.w));
  const lid = CORNERS.map(([a, b]) => cam.project(n.x + a * n.w, top, n.z + b * n.w));
  const alpha = mirror ? 0.3 : 1;
  const face = (points, light) => {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fillStyle = rgb(mix(mix(SHADE, STONE, light), tint, amount), alpha);
    ctx.fill();
  };
  SIDES.map(([a, b], i) => ({ a, b, i, d: base[a][2] + base[b][2] })).sort((p, q) => q.d - p.d).slice(2)
    .forEach(({ a, b, i }) => face([base[a], base[b], lid[b], lid[a]], [0.45, 0.7, 0.3, 0.55][i]));
  if (!mirror) face(lid, 1);
  return lid;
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

  const order = world.nodes.map((n) => ({ n, d: cam.project(n.x, 0, n.z)[2] })).sort((a, b) => b.d - a.d);
  const tintOf = (n) => scene.touched.get(n.id);
  for (const { n } of order) { const t = tintOf(n); box(ctx, cam, n, t?.color ?? STONE, t?.amount ?? 0, true); }
  ctx.fillStyle = 'rgba(205,216,223,.38)';
  ctx.fillRect(0, 0, width, height);

  ctx.lineWidth = 1.2;
  for (const [a, b] of world.links) {
    const p = cam.project(a.x, 0, a.z); const q = cam.project(b.x, 0, b.z);
    ctx.strokeStyle = 'rgba(74,91,105,.34)';
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
  }

  const labels = [];
  for (const { n } of order) {
    const t = tintOf(n);
    const lid = box(ctx, cam, n, t?.color ?? STONE, t?.amount ?? 0, false);
    n.screen = cam.project(n.x, n.h, n.z);
    n.reach = Math.max(12, n.w * 1.6 * n.screen[3]);
    n.bottom = cam.project(n.x, 0, n.z)[1];
    if (t?.ring) {
      ctx.strokeStyle = rgb(t.color); ctx.lineWidth = 2.5;
      ctx.beginPath(); lid.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
    }
    if (t || world.nodes.length <= 30) labels.push({ n, strong: Boolean(t), now: Boolean(t?.ring), depth: n.screen[2] });
  }

  for (const arc of scene.arcs) {
    const span = Math.hypot(arc.to.x - arc.from.x, arc.to.z - arc.from.z);
    const count = 26;
    const last = Math.max(1, Math.round(count * arc.progress));
    ctx.strokeStyle = rgb(arc.color, arc.alpha); ctx.lineWidth = arc.width; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= last; i++) {
      const p = along(arc.from, arc.to, i / count, span);
      const s = cam.project(p.x, p.y, p.z);
      if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]);
    }
    ctx.stroke();
  }

  if (scene.light) {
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
  }

  const used = [];
  const clear = (r) => used.every((u) => r.x > u.x + u.w || r.x + r.w < u.x || r.y > u.y + u.h || r.y + r.h < u.y);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const m of scene.marks) {
    const [x, y] = cam.project(m.at.x, m.at.y + 0.16, m.at.z);
    const r = m.current ? 14 : 11;
    const spot = { x: x - r, y: y - r - 16, w: 2 * r, h: 2 * r };
    while (!clear(spot) && spot.y > 0) spot.y -= 2 * r + 2;
    used.push(spot);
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
}

export function along(from, to, t, span = Math.hypot(to.x - from.x, to.z - from.z)) {
  return { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t, y: from.y + (to.y - from.y) * t + Math.sin(Math.PI * t) * (LIFT + span * 0.16) };
}

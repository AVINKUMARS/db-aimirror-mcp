// A young wolf, drawn with plain shapes. `r` is half its height on screen.
const GREY = '#8c97a3';
const DARK_GREY = '#5d6874';
const LIGHT = '#c3cbd3';
const WHITE = '#fbfcfd';
const LINE = '#2c3947';
const EAR = '#f0782a';
const EAR_GLOW = '#ffc862';
const SCARF = '#e0623e';
const SCARF_DARK = '#b8472a';
const INK = '#1b2129';
const AMBER = '#f2a01d';

// Mirrors a half outline, given from top to bottom, into a closed shape.
const both = (half) => [...half, ...half.map(([x, y]) => [-x, y]).reverse()];

export function drawWolf(ctx, x, y, r, { tilt = 0, squash = 1, mood = 'happy', blink = false, look = 0, nod = 0, wag = 0, alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y + r * (1 - squash));
  ctx.rotate(tilt);
  ctx.scale(r * (2 - squash), r * squash);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.035;
  const fill = (color, line = true) => { ctx.fillStyle = color; ctx.fill(); if (line) ctx.stroke(); };
  const poly = (points, color, line) => { ctx.beginPath(); points.forEach(([a, b], k) => (k ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.closePath(); fill(color, line); };
  const oval = (cx, cy, w, h, color, line, turn = 0) => { ctx.beginPath(); ctx.ellipse(cx, cy, w, h, turn, 0, 7); fill(color, line); };

  // Tail, with a dark tip.
  ctx.save();
  ctx.translate(0.34, 0.82);
  ctx.rotate(wag * 0.35);
  ctx.beginPath(); ctx.moveTo(0, 0.1); ctx.bezierCurveTo(0.62, 0.22, 0.92, -0.18, 0.72, -0.78); ctx.bezierCurveTo(0.5, -0.62, 0.3, -0.42, 0.02, -0.2); ctx.closePath(); fill(GREY);
  ctx.beginPath(); ctx.moveTo(0.79, -0.44); ctx.lineTo(0.72, -0.78); ctx.bezierCurveTo(0.6, -0.7, 0.5, -0.6, 0.42, -0.5); ctx.lineTo(0.54, -0.46); ctx.lineTo(0.6, -0.34); ctx.lineTo(0.68, -0.44); ctx.closePath(); fill(DARK_GREY, false);
  ctx.restore();

  // Sitting body, chest fur and front legs.
  ctx.beginPath(); ctx.moveTo(-0.32, 0.1); ctx.bezierCurveTo(-0.62, 0.42, -0.66, 0.9, -0.46, 0.98); ctx.lineTo(0.46, 0.98); ctx.bezierCurveTo(0.66, 0.9, 0.62, 0.42, 0.32, 0.1); ctx.closePath(); fill(GREY);
  poly(both([[0, 0.12], [0.27, 0.2], [0.24, 0.42], [0.31, 0.44], [0.2, 0.62], [0.24, 0.66], [0.08, 0.84], [0, 0.78]]), WHITE, false);
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(side * 0.07, 0.6); ctx.lineTo(side * 0.08, 0.95); ctx.lineTo(side * 0.32, 0.95); ctx.lineTo(side * 0.29, 0.55); fill(LIGHT);
    oval(side * 0.21, 0.96, 0.17, 0.075, WHITE);
  }
  // Scarf.
  ctx.beginPath(); ctx.moveTo(-0.4, 0.16); ctx.quadraticCurveTo(0, 0.42, 0.4, 0.16); ctx.lineTo(0.43, 0.32); ctx.quadraticCurveTo(0, 0.6, -0.43, 0.32); ctx.closePath(); fill(SCARF);
  poly([[-0.2, 0.42], [-0.05, 0.47], [-0.1, 0.78], [-0.19, 0.7], [-0.27, 0.76]], SCARF_DARK);

  // Head. It can nod back for a howl.
  ctx.translate(0, 0.2); ctx.rotate(nod); ctx.translate(0, -0.2);
  for (const side of [-1, 1]) {
    poly([[side * 0.14, -0.72], [side * 0.4, -1.3], [side * 0.6, -0.5]], GREY);
    poly([[side * 0.26, -0.74], [side * 0.4, -1.12], [side * 0.5, -0.62]], EAR, false);
    ctx.save(); ctx.strokeStyle = EAR_GLOW; ctx.lineWidth = 0.04; ctx.beginPath(); ctx.moveTo(side * 0.36, -0.68); ctx.lineTo(side * 0.4, -0.84); ctx.lineTo(side * 0.38, -0.96); ctx.stroke(); ctx.restore();
  }
  poly(both([[0, -0.8], [0.2, -0.79], [0.44, -0.62], [0.58, -0.34], [0.8, -0.1], [0.62, -0.09], [0.72, 0.1], [0.52, 0.06], [0.52, 0.22], [0.34, 0.16], [0.2, 0.32], [0, 0.36]]), GREY);
  // Dark forehead stripe, white cheeks and brows.
  poly(both([[0, -0.76], [0.1, -0.74], [0.05, -0.5], [0.09, -0.3], [0, -0.2]]), DARK_GREY, false);
  for (const side of [-1, 1]) {
    poly([[side * 0.08, -0.06], [side * 0.2, -0.1], [side * 0.42, -0.06], [side * 0.7, -0.08], [side * 0.58, -0.05], [side * 0.64, 0.06], [side * 0.48, 0.03], [side * 0.47, 0.16], [side * 0.32, 0.12], [side * 0.18, 0.29], [0, 0.33], [0, 0]], WHITE, false);
    oval(side * 0.25, -0.42, 0.085, 0.045, WHITE, false, side * 0.35);
  }

  const shut = mood === 'laugh' || mood === 'howl' || blink;
  for (const side of [-1, 1]) {
    const cx = side * 0.27; const cy = -0.23;
    ctx.strokeStyle = INK;
    if (mood === 'oops') { ctx.lineWidth = 0.06; ctx.beginPath(); ctx.moveTo(cx - 0.09, cy - 0.08); ctx.lineTo(cx + 0.09, cy + 0.08); ctx.moveTo(cx + 0.09, cy - 0.08); ctx.lineTo(cx - 0.09, cy + 0.08); ctx.stroke(); }
    else if (shut) { ctx.lineWidth = 0.06; ctx.beginPath(); if (mood === 'laugh') ctx.arc(cx, cy + 0.07, 0.13, Math.PI + 0.35, -0.35); else ctx.arc(cx, cy - 0.06, 0.12, 0.35, Math.PI - 0.35); ctx.stroke(); }
    else { // almond eyes that rise to the outside
      const tall = mood === 'wow' ? 0.13 : 0.095;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-side * 0.28);
      ctx.beginPath(); ctx.moveTo(-0.15, 0.01); ctx.quadraticCurveTo(0, -tall * 1.9, 0.15, 0.01); ctx.quadraticCurveTo(0, tall * 1.5, -0.15, 0.01); ctx.closePath();
      ctx.lineWidth = 0.055; ctx.fillStyle = AMBER; ctx.fill(); ctx.stroke();
      ctx.restore();
      oval(cx + look * 0.04, cy - 0.005, 0.048, 0.06, INK, false);
      oval(cx + look * 0.04 - 0.022, cy - 0.035, 0.02, 0.02, '#ffffff', false);
    }
    if (mood === 'ask' && side > 0) { ctx.lineWidth = 0.05; ctx.beginPath(); ctx.moveTo(cx - 0.12, cy - 0.24); ctx.quadraticCurveTo(cx, cy - 0.34, cx + 0.14, cy - 0.24); ctx.stroke(); }
  }

  // Muzzle, mouth and nose.
  ctx.strokeStyle = INK; ctx.lineWidth = 0.035;
  const open = { laugh: 0.2, howl: 0.13, wow: 0.13, happy: 0.075 }[mood] ?? 0;
  if (open && mood !== 'howl') {
    ctx.beginPath(); ctx.moveTo(-0.17, 0.16); ctx.quadraticCurveTo(0, 0.2 + open * 2.2, 0.17, 0.16); ctx.closePath(); fill('#7c1f24');
    ctx.save(); ctx.clip(); oval(0, 0.2 + open, 0.1, open * 0.7, '#ef7f86', false); ctx.restore();
    if (open > 0.1) for (const side of [-1, 1]) poly([[side * 0.13, 0.17], [side * 0.075, 0.18], [side * 0.1, 0.25]], '#ffffff', false);
  }
  oval(0, 0.07, 0.2, 0.135, WHITE, false);
  ctx.beginPath(); ctx.moveTo(-0.18, 0.15); ctx.quadraticCurveTo(-0.08, 0.24, 0, 0.14); ctx.quadraticCurveTo(0.08, 0.24, 0.18, 0.15); ctx.stroke();
  if (mood === 'howl') oval(0, 0.24, 0.075, 0.095, '#7c1f24');
  ctx.beginPath(); ctx.moveTo(0, 0.14); ctx.lineTo(0, 0.05); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-0.11, -0.05); ctx.quadraticCurveTo(0, -0.1, 0.11, -0.05); ctx.quadraticCurveTo(0.09, 0.05, 0, 0.07); ctx.quadraticCurveTo(-0.09, 0.05, -0.11, -0.05); ctx.closePath(); fill(INK, false);
  oval(-0.035, -0.045, 0.028, 0.014, '#8792a0', false);
  ctx.restore();
}

// What the wolf does when a person clicks it: a laugh, a howl, then a roll.
export const REACTIONS = ['laugh', 'howl', 'roll'];
export const REACT_MS = { laugh: 1500, howl: 1900, roll: 1300 };
export function react(kind, t) {
  const calm = Math.sin(Math.PI * Math.min(1, t)); // starts and ends at rest
  if (kind === 'laugh') return { mood: 'laugh', tilt: Math.sin(t * 34) * 0.09 * calm, squash: 1 - Math.abs(Math.sin(t * 24)) * 0.1 * calm, hop: Math.abs(Math.sin(t * 24)) * 0.12 * calm, wag: Math.sin(t * 40) };
  if (kind === 'howl') return { mood: t > 0.12 && t < 0.9 ? 'howl' : 'happy', nod: -0.5 * Math.min(1, calm * 2.2), squash: 1 + 0.06 * calm, hop: 0, wag: 0 };
  return { mood: 'laugh', tilt: t * t * (3 - 2 * t) * Math.PI * 2, squash: 1, hop: 0.75 * calm, wag: 1 };
}

const smooth = (t) => t * t * (3 - 2 * t);

// One jump in three parts: pull back, fly, land. `t` runs from 0 to 1.
export const PULL = 0.24;
export const LAND = 0.84;
export function leap(t) {
  if (t < PULL) return { pull: smooth(t / PULL), fly: 0, land: 0, squash: 1 - 0.14 * smooth(t / PULL) };
  if (t < LAND) { const u = (t - PULL) / (LAND - PULL); return { pull: 0, fly: u, land: 0, squash: 1 + 0.16 * Math.sin(Math.PI * u) }; }
  const v = Math.min(1, (t - LAND) / (1 - LAND));
  return { pull: 0, fly: 1, land: v, squash: 1 - 0.32 * Math.sin(Math.PI * v) * (1 - v * 0.4) };
}

// The table a person aims at: pull one way, fly the other way, further with
// a longer pull. Returns undefined while the pull is too short.
export function aim(start, now, spots) {
  const dx = start.x - now.x; const dy = start.y - now.y;
  if (Math.hypot(dx, dy) < 22) return undefined;
  const goal = { x: start.x + dx * 3, y: start.y + dy * 3 };
  let best;
  for (const s of spots) {
    const ahead = (s.x - start.x) * dx + (s.y - start.y) * dy;
    const d = Math.hypot(s.x - goal.x, s.y - goal.y);
    if (ahead > 0 && (!best || d < best.d)) best = { id: s.id, d };
  }
  return best?.id;
}

// A wolf pup, drawn with plain shapes. `r` is half its height on screen.
const GREY = '#98a5b3';
const DARK_GREY = '#6d7a88';
const LIGHT = '#c3cbd3';
const WHITE = '#fbfcfd';
const LINE = '#33414f';
const EAR = '#f0782a';
const EAR_GLOW = '#ffc862';
const SCARF = '#e0623e';
const SCARF_DARK = '#b8472a';
const INK = '#1b2129';
const AMBER = '#f0951a';
const AMBER_LIGHT = '#ffcf5a';
const BLUSH = 'rgba(240,120,110,.38)';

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

  // A small body under a big head: that is what makes a pup.
  ctx.save();
  ctx.translate(0, 1); ctx.scale(0.86, 0.74); ctx.translate(0, -1);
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
  ctx.restore();

  // Head. It can nod back for a howl.
  ctx.translate(0, 0.35); ctx.rotate(nod); ctx.translate(0, -0.13); ctx.scale(1.08, 1.02);
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(side * 0.12, -0.7); ctx.quadraticCurveTo(side * 0.3, -1.16, side * 0.47, -1.2); ctx.quadraticCurveTo(side * 0.64, -1.1, side * 0.62, -0.46); ctx.closePath(); fill(GREY);
    ctx.beginPath(); ctx.moveTo(side * 0.26, -0.72); ctx.quadraticCurveTo(side * 0.36, -1.0, side * 0.46, -1.05); ctx.quadraticCurveTo(side * 0.54, -0.96, side * 0.52, -0.6); ctx.closePath(); fill(EAR, false);
    ctx.save(); ctx.strokeStyle = EAR_GLOW; ctx.lineWidth = 0.045; ctx.beginPath(); ctx.moveTo(side * 0.38, -0.68); ctx.lineTo(side * 0.43, -0.82); ctx.lineTo(side * 0.42, -0.92); ctx.stroke(); ctx.restore();
  }
  // Round face with two soft tufts on each cheek.
  const face = (color, line, points) => {
    ctx.beginPath(); ctx.moveTo(...points[0]);
    for (let k = 1; k < points.length; k += 2) ctx.quadraticCurveTo(...points[k], ...points[k + 1]);
    ctx.closePath(); fill(color, line);
  };
  const half = [[0, -0.82], [0.4, -0.84], [0.6, -0.46], [0.68, -0.26], [0.84, -0.1], [0.72, -0.05], [0.66, -0.04], [0.72, 0.08], [0.76, 0.14], [0.6, 0.15], [0.52, 0.13], [0.36, 0.38], [0, 0.38]];
  face(GREY, true, [...half, ...half.slice(0, -1).map(([a, b]) => [-a, b]).reverse()]);
  // Small tuft of hair, a dark stripe on the forehead, white cheeks and brows.
  poly([[-0.12, -0.8], [-0.07, -0.95], [0, -0.85], [0.07, -0.98], [0.13, -0.8]], GREY);
  ctx.beginPath(); ctx.moveTo(-0.1, -0.78); ctx.quadraticCurveTo(-0.02, -0.5, 0, -0.4); ctx.quadraticCurveTo(0.02, -0.5, 0.1, -0.78); ctx.closePath(); fill(DARK_GREY, false);
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(0, -0.12); ctx.quadraticCurveTo(side * 0.1, 0.0, side * 0.3, 0.0); ctx.quadraticCurveTo(side * 0.52, 0.0, side * 0.76, -0.09);
    ctx.quadraticCurveTo(side * 0.66, -0.04, side * 0.6, -0.02); ctx.quadraticCurveTo(side * 0.66, 0.08, side * 0.69, 0.12); ctx.quadraticCurveTo(side * 0.56, 0.12, side * 0.48, 0.1); ctx.quadraticCurveTo(side * 0.32, 0.35, 0, 0.355); ctx.closePath(); fill(WHITE, false);
    oval(side * 0.31, -0.49, 0.085, 0.05, WHITE, false, side * 0.3);
    oval(side * 0.46, 0.05, 0.1, 0.06, BLUSH, false);
  }

  const shut = mood === 'laugh' || mood === 'howl' || blink;
  for (const side of [-1, 1]) {
    const cx = side * 0.31; const cy = -0.2;
    ctx.strokeStyle = INK;
    if (mood === 'oops') { ctx.lineWidth = 0.065; ctx.beginPath(); ctx.moveTo(cx - 0.1, cy - 0.09); ctx.lineTo(cx + 0.1, cy + 0.09); ctx.moveTo(cx + 0.1, cy - 0.09); ctx.lineTo(cx - 0.1, cy + 0.09); ctx.stroke(); }
    else if (shut) { ctx.lineWidth = 0.065; ctx.beginPath(); if (mood === 'laugh') ctx.arc(cx, cy + 0.08, 0.15, Math.PI + 0.3, -0.3); else ctx.arc(cx, cy - 0.06, 0.14, 0.35, Math.PI - 0.35); ctx.stroke(); }
    else { // big shiny eyes; the lid rises to the outside, as a wolf's does
      const big = mood === 'wow' ? 1.12 : 1;
      const ix = cx + look * 0.035;
      oval(cx, cy, 0.165 * big, 0.185 * big, INK, false, side * 0.12);
      oval(ix, cy + 0.015, 0.128 * big, 0.146 * big, AMBER, false);
      oval(ix, cy + 0.075, 0.085 * big, 0.07 * big, AMBER_LIGHT, false);
      oval(ix, cy + 0.005, 0.075 * big, 0.092 * big, INK, false);
      oval(ix - 0.048, cy - 0.06, 0.047, 0.052, '#ffffff', false);
      oval(ix + 0.05, cy + 0.06, 0.022, 0.024, '#ffffff', false);
      ctx.lineWidth = 0.045; ctx.beginPath(); ctx.moveTo(cx - side * 0.1, cy - 0.17); ctx.quadraticCurveTo(cx + side * 0.07, cy - 0.23, cx + side * 0.2, cy - 0.12); ctx.stroke();
    }
    if (mood === 'ask' && side > 0) { ctx.lineWidth = 0.05; ctx.beginPath(); ctx.moveTo(cx - 0.12, cy - 0.32); ctx.quadraticCurveTo(cx, cy - 0.42, cx + 0.14, cy - 0.32); ctx.stroke(); }
  }

  // Short muzzle, small nose and a smile.
  ctx.strokeStyle = INK; ctx.lineWidth = 0.035;
  const open = { laugh: 0.17, wow: 0.11, happy: 0.075 }[mood] ?? 0;
  if (open) {
    ctx.beginPath(); ctx.moveTo(-0.13, 0.145); ctx.quadraticCurveTo(0, 0.17 + open * 2.2, 0.13, 0.145); ctx.closePath(); fill('#8c2a2e');
    ctx.save(); ctx.clip(); oval(0, 0.18 + open, 0.085, open * 0.7, '#f28b91', false); ctx.restore();
  }
  oval(0, 0.075, 0.155, 0.1, WHITE, false);
  ctx.beginPath(); ctx.moveTo(-0.15, 0.125); ctx.quadraticCurveTo(-0.07, 0.205, 0, 0.125); ctx.quadraticCurveTo(0.07, 0.205, 0.15, 0.125); ctx.stroke();
  if (mood === 'howl') oval(0, 0.225, 0.06, 0.075, '#8c2a2e');
  if (open > 0.06) poly([[0.075, 0.16], [0.115, 0.15], [0.1, 0.205]], '#ffffff', false); // one small fang
  ctx.beginPath(); ctx.moveTo(-0.085, -0.005); ctx.quadraticCurveTo(0, -0.045, 0.085, -0.005); ctx.quadraticCurveTo(0.07, 0.07, 0, 0.085); ctx.quadraticCurveTo(-0.07, 0.07, -0.085, -0.005); ctx.closePath(); fill(INK, false);
  oval(-0.025, 0.005, 0.024, 0.012, '#94a0ad', false);
  ctx.restore();
}

// What the wolf does when a person clicks it: a laugh, a howl, then a roll.
export const REACTIONS = ['laugh', 'howl', 'roll'];
export const REACT_MS = { laugh: 1500, howl: 1900, roll: 1300 };
export function react(kind, t) {
  const calm = Math.sin(Math.PI * Math.min(1, t)); // starts and ends at rest
  if (kind === 'laugh') return { mood: 'laugh', tilt: Math.sin(t * 34) * 0.09 * calm, squash: 1 - Math.abs(Math.sin(t * 24)) * 0.1 * calm, hop: Math.abs(Math.sin(t * 24)) * 0.12 * calm, wag: Math.sin(t * 40) };
  if (kind === 'howl') return { mood: t > 0.12 && t < 0.9 ? 'howl' : 'happy', tilt: 0, nod: -0.5 * Math.min(1, calm * 2.2), squash: 1 + 0.06 * calm, hop: 0, wag: 0 };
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

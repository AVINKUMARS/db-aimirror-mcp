// A toy wolf, drawn with plain shapes. `r` is half its height on screen.
const FUR = '#fbfcfd';
const FUR_SHADE = '#cfd6dc';
const LINE = 'rgba(23,38,51,.55)';
const EAR = '#ff8a2b';
const EAR_GLOW = '#ffd27a';
const SCARF = '#e0623e';
const DARK = '#1f2430';
const AMBER = '#c9660f';

export function drawWolf(ctx, x, y, r, { tilt = 0, squash = 1, mood = 'happy', blink = false, look = 0, alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y + r * (1 - squash));
  ctx.rotate(tilt);
  ctx.scale(r * (2 - squash), r * squash);
  ctx.lineWidth = 0.05;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = LINE;
  const shape = (fill, path, line = true) => { ctx.beginPath(); path(); ctx.fillStyle = fill; ctx.fill(); if (line) ctx.stroke(); };
  const oval = (cx, cy, w, h, turn = 0) => () => ctx.ellipse(cx, cy, w, h, turn, 0, 7);

  shape(FUR_SHADE, () => { ctx.moveTo(0.6, 0.62); ctx.quadraticCurveTo(1.35, 0.75, 1.32, -0.05); ctx.quadraticCurveTo(1.0, 0.3, 0.62, 0.2); ctx.closePath(); });
  for (const side of [-1, 1]) {
    shape(FUR_SHADE, oval(side * 0.36, 0.93, 0.24, 0.13));
    shape(FUR, () => { ctx.moveTo(side * 0.24, -0.76); ctx.quadraticCurveTo(side * 0.62, -1.42, side * 0.86, -1.3); ctx.quadraticCurveTo(side * 1.0, -0.8, side * 0.8, -0.4); ctx.closePath(); });
    shape(EAR, () => { ctx.moveTo(side * 0.44, -0.8); ctx.quadraticCurveTo(side * 0.66, -1.2, side * 0.78, -1.14); ctx.quadraticCurveTo(side * 0.85, -0.82, side * 0.72, -0.58); ctx.closePath(); }, false);
    ctx.strokeStyle = EAR_GLOW; ctx.beginPath(); ctx.moveTo(side * 0.6, -0.72); ctx.lineTo(side * 0.66, -0.88); ctx.lineTo(side * 0.74, -0.94); ctx.stroke(); ctx.strokeStyle = LINE;
  }
  const fur = ctx.createRadialGradient(-0.3, -0.4, 0.1, 0, 0, 1.05);
  fur.addColorStop(0, '#ffffff'); fur.addColorStop(0.65, FUR); fur.addColorStop(1, FUR_SHADE);
  shape(fur, oval(0, 0, 0.94, 0.9));
  shape(FUR, () => { ctx.moveTo(-0.22, -0.84); ctx.lineTo(-0.16, -1.08); ctx.lineTo(-0.03, -0.92); ctx.lineTo(0.08, -1.14); ctx.lineTo(0.2, -0.85); });
  shape(SCARF, () => { ctx.moveTo(-0.72, 0.56); ctx.quadraticCurveTo(0, 0.98, 0.72, 0.56); ctx.lineTo(0.62, 0.74); ctx.quadraticCurveTo(0, 1.12, -0.62, 0.74); ctx.closePath(); });

  const shut = blink || mood === 'oops';
  for (const side of [-1, 1]) {
    const cx = side * 0.36;
    ctx.strokeStyle = DARK; ctx.lineWidth = 0.075;
    if (mood === 'oops') { ctx.beginPath(); ctx.moveTo(cx - 0.13, -0.2); ctx.lineTo(cx + 0.13, 0.04); ctx.moveTo(cx + 0.13, -0.2); ctx.lineTo(cx - 0.13, 0.04); ctx.stroke(); }
    else if (shut) { ctx.beginPath(); ctx.arc(cx, -0.1, 0.17, 0.2, Math.PI - 0.2); ctx.stroke(); }
    else {
      const wide = mood === 'wow' ? 1.18 : 1;
      ctx.lineWidth = 0.045;
      shape('#ffffff', oval(cx, -0.08, 0.23 * wide, 0.27 * wide));
      shape(AMBER, oval(cx + look * 0.06, -0.06, 0.165, 0.185), false);
      shape(DARK, oval(cx + look * 0.06, -0.06, 0.1, 0.12), false);
      shape('#ffffff', oval(cx + look * 0.06 - 0.055, -0.13, 0.05, 0.055), false);
    }
    ctx.lineWidth = 0.07;
    const lift = mood === 'ask' && side > 0 ? -0.12 : mood === 'wow' ? -0.08 : 0;
    ctx.beginPath(); ctx.moveTo(cx - 0.14, -0.45 + lift - (side < 0 ? -0.05 : 0.05)); ctx.quadraticCurveTo(cx, -0.57 + lift, cx + 0.14, -0.45 + lift + (side < 0 ? -0.05 : 0.05)); ctx.stroke();
  }
  ctx.lineWidth = 0.05;
  if (mood === 'happy' || mood === 'wow') shape('#b8433a', () => { ctx.moveTo(-0.2, 0.36); ctx.quadraticCurveTo(0, 0.4, 0.2, 0.36); ctx.quadraticCurveTo(0.14, 0.62, 0, 0.62); ctx.quadraticCurveTo(-0.14, 0.62, -0.2, 0.36); });
  else { ctx.beginPath(); if (mood === 'oops') ctx.arc(0, 0.52, 0.12, Math.PI + 0.3, -0.3); else { ctx.moveTo(-0.12, 0.42); ctx.quadraticCurveTo(0.02, 0.48, 0.14, 0.4); } ctx.stroke(); }
  shape(DARK, oval(0, 0.22, 0.13, 0.095), false);
  ctx.restore();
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

import { blockView, count, details, friendly, h, healthView, hint, time } from './details.js';
import { chart, series } from './chart.js';
import { report } from './report.js';
import { along, arrange, Camera, choose, draw, findTables, layersOf, pace, pick, stackHeight } from './space.js';
import { usage, usageView } from './usage.js';
import { aim, drawWolf, leap, react, REACT_MS, REACTIONS } from './wolf.js';

const $ = (id) => document.getElementById(id);
const COLORS = { read: [27, 79, 204], change: [168, 92, 0], waiting: [116, 51, 184], stopped: [176, 22, 58] };
const TRAIL = 9;
const TRAVEL_MS = 700;
const LEAP_MS = 1250;
const POP_MS = 750;
const REST = { x: 0, y: 3.4, z: 0 };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let key = decodeURIComponent(location.hash.replace(/^#key=/, '')) || sessionStorage.getItem('mirror-key') || '';
history.replaceState(null, '', location.pathname); // keep the key out of the address bar

const canvas = $('scene');
const ctx = canvas.getContext('2d');
const cam = new Camera();
// Small choices that this browser remembers.
const choice = (key, normal) => { try { return (localStorage.getItem(key) ?? normal) === 'yes'; } catch { return normal === 'yes'; } };
const remember = (key, yes) => { try { localStorage.setItem(key, yes ? 'yes' : 'no'); } catch { /* private window */ } };
let friendlyNames = choice('mirror-friendly', 'yes');
let realTables = choice('mirror-real', 'no');
let onlyUsed = choice('mirror-only', 'no');
let wolf = choice('mirror-wolf', 'yes');
const opened = new Set(); // which details stay open from step to step

let database = { tables: [], links: [], uses: [] };
let known = new Map();
const name = (id) => (friendlyNames ? friendly(id) : id.replace(/^public\./, ''));
const rowsOf = (id) => known.get(id)?.rows ?? 0;
const isView = (id) => Boolean(known.get(id)?.view);
function baseTables(id, seen = new Set()) {
  const found = new Set();
  for (const u of database.uses) {
    if (u.view !== id || seen.has(u.table)) continue;
    seen.add(u.table);
    if (isView(u.table)) baseTables(u.table, seen).forEach((t) => found.add(t)); else found.add(u.table);
  }
  return [...found];
}
function tablesFor(s) {
  if (!realTables) return s.tables;
  return [...new Set(s.tables.flatMap((t) => (isView(t) ? baseTables(t) : [t])))];
}

let world = arrange(database);
let inView = '';
let all = [];
let agent = '';
let at = -1;
let live = true;
let playing = 0;
let moved = performance.now();
let dirty = true;

// The open block. `flight` moves the camera and opens and closes the layers.
let block; // { id, info, layers }
let leaving; // the block that is closing
let flight;
let spin = { x: 0, y: 0 };
let targets = [];
let pointed;
const pinned = new Set(); // tables a person went to that the AI did not use
const infos = new Map();
const FLIGHT_MS = 750;

const shown = () => (agent ? all.filter((s) => `${s.client}/${s.session}` === agent) : all);
const kind = (s) => (s.state === 'stopped' || s.state === 'waiting' ? s.state : s.changes ? 'change' : 'read');

const NAMES = {
  search_schema: 'Finding the right tables', list_tables: 'Seeing which tables you have', check_sql: 'Checking a query before running it', database_doctor: 'Giving your database a check-up',
  check_access: 'Checking what it’s allowed to do', live_activity: 'Seeing what’s running right now', business_knowledge: 'Looking up what your words mean', check_migration: 'Looking over a change to your tables',
};
function title(s) {
  if (s.why) return s.why;
  if (NAMES[s.tool]) return NAMES[s.tool];
  const names = tablesFor(s).map(name).slice(0, 3).join(', ');
  return names ? `${s.changes ? 'Changing' : 'Having a look at'} ${names}` : `Using ${s.tool}`;
}
// One line in the voice of a friend: easy-going, or calm when something is
// stopped. It says only what this page knows for certain.
function mood(s) {
  if (!s) return $('ask').hidden ? 'All quiet. Ask your AI something and watch it get to work.' : 'Pick a question and watch the AI find the answer.';
  if (s.state === 'waiting') return 'This one needs your yes or no, over in your AI tool. The change is on hold until then.';
  if (s.slow === 'blocked') return 'It’s stuck for now. Someone else has this data locked.';
  if (s.slow) return 'Still going. This one’s taking its time.';
  if (s.state === 'running') return 'On it. Give it a moment.';
  if (s.state === 'stopped') {
    return /read-only transaction|^\S+ failed: only SELECT/.test(s.message) ? 'Don’t worry, nothing changed. Your AI can only read here.' : 'This one didn’t go through. The reason is in the list.';
  }
  if (s.chart) return 'Your chart’s ready. The AI only got a summary.';
  if (s.shown !== undefined) return 'Your table’s ready. The AI only got a summary.';
  if (s.rows === 0) return 'Done. No rows this time.';
  if (s.rows > 0) return `Done. ${s.rows.toLocaleString()} ${s.rows === 1 ? 'row' : 'rows'}.`;
  return 'Okay, that step’s done.';
}
const STATES = { running: 'on it', done: 'done', stopped: 'stopped', waiting: 'needs a yes or no' };
function facts(s) {
  return [STATES[s.state], s.rows !== undefined && `${count(s.rows)} ${s.rows === 1 ? 'row' : 'rows'}`, s.ms !== undefined && time(s.ms)].filter(Boolean).join(', ');
}

// Where the wolf or the light stops: above a table, or above everything.
const tableOf = (s) => s && tablesFor(s).filter((t) => world.byId.has(t)).pop();
const stop = (s) => spotOn(tableOf(s));
function spotOn(id) {
  const n = world.byId.get(id);
  return n ? { x: n.x, y: n.h + 0.45, z: n.z } : { ...REST, y: Math.min(3.4, 1.4 + world.radius * 0.25) };
}

// Tables stay in view once used, so the scene changes only for a new table.
const farAway = () => Camera.far(Math.max(world.radius, 1.9 * Math.max(0, ...world.nodes.map((n) => n.h))), canvas.clientWidth, canvas.clientHeight);
function focus() {
  const used = [...new Set([...shown().slice(-60).flatMap(tablesFor).slice(-40), ...pinned])];
  const next = `${realTables} ${onlyUsed} ${[...used].sort().join('\n')}`;
  if (next === inView) return;
  inView = next;
  world = arrange(choose({ tables: database.tables, links: [...database.links, ...(realTables ? [] : database.uses.map((u) => ({ source: u.view, target: u.table })))] }, used, { only: onlyUsed }), world.byId);
  if (!block && !flight) cam.distance = farAway();
  const hidden = database.tables.length - world.nodes.length;
  $('scope').textContent = hidden > 0 ? `Showing ${world.nodes.length} of ${database.tables.length.toLocaleString()} tables: ${onlyUsed ? 'only the ones it used' : used.length ? 'the ones it used, and those linked to them' : 'your biggest ones'}.` : '';
}

function renderList() {
  const list = shown();
  focus();
  $('empty').hidden = list.length > 0;
  $('steps').hidden = !list.length;
  const nearEnd = $('steps-panel').scrollHeight - $('steps-panel').scrollTop - $('steps-panel').clientHeight < 80;
  $('steps').replaceChildren(...list.map((s, i) => {
    const note = hint(s, rowsOf);
    const li = h('li', { className: kind(s) }, h('button', { type: 'button', on: { click: () => { pause(); go(i); } } },
      h('b', {}, String(i + 1)), h('span', {}, title(s)), h('small', {}, facts(s)), note && h('small', { className: 'hint' }, note)));
    if (i === at) {
      li.firstChild.setAttribute('aria-current', 'step');
      li.append(h('div', { className: 'more' }, details(s, {
        name, rowsOf, baseTables, isView,
        ask: () => load(`steps/${s.id}/others`), openTable: () => popOut(s), visit,
        isOpen: (k) => opened.has(k), setOpen: (k, yes) => (yes ? opened.add(k) : opened.delete(k)),
      })));
    }
    return li;
  }));
  const chosen = $('steps').children[at];
  if (chosen && (!live || nearEnd || at === list.length - 1)) chosen.scrollIntoView({ block: 'nearest' });
  $('scrub').max = Math.max(0, list.length - 1);
  $('scrub').value = Math.max(0, at);
  $('scrub').setAttribute('aria-valuetext', list[at] ? `Step ${at + 1} of ${list.length}: ${title(list[at])}` : 'No steps');
  $('now').textContent = list[at] ? title(list[at]) : 'Ready when you are';
  $('mood').textContent = mood(list[at]);
  $('pop').hidden = list[at]?.shown === undefined;
  $('pop').textContent = list[at]?.chart ? 'Open the chart' : 'Open the table';
  const inDb = list.reduce((n, s) => n + (s.db ?? 0), 0);
  const sent = list.reduce((n, s) => n + (s.sent?.tokens ?? 0), 0);
  $('save').hidden = !list.length;
  $('totals').textContent = list.length ? `So far: ${count(list.length)} ${list.length === 1 ? 'step' : 'steps'}, ${time(inDb)} in the database, about ${count(sent)} tokens to the AI.` : '';
  if (block) { paint(); renderBlock(); }
  if (!$('usage').hidden) showUsage();
  for (const n of world.nodes) n.label = name(n.id);
  place();
  $('live').setAttribute('aria-pressed', String(live));
  $('play').textContent = playing ? 'Pause' : 'Replay';
  $('play').disabled = !list.length;
  if (list[at]) popUp(chosen, list[at]);
  dirty = true;
}

// The current step comes forward, so that a change is easy to notice.
let popped;
function popUp(li, s) {
  if (popped?.id !== s.id) popped = { id: s.id, at: performance.now() };
  const since = performance.now() - popped.at;
  if (!calm.matches && since < POP_MS) {
    // The list is drawn again when a step changes: go on from the same moment.
    const from = (frames) => ({ frames, timing: { duration: POP_MS, easing: 'cubic-bezier(.2,.8,.3,1)' } });
    for (const [el, { frames, timing }] of [
      [li.firstChild, from([{ transform: 'translateX(60px) scale(.8)', boxShadow: '0 0 0 rgb(23 38 51 / 0)' }, { transform: 'translateX(-14px) scale(1.07)', boxShadow: '0 18px 40px rgb(23 38 51 / .45)', offset: 0.45 }, { transform: 'none' }])],
      [$('now'), from([{ transform: 'scale(.92)', opacity: 0.2 }, { transform: 'scale(1.06)', opacity: 1, offset: 0.45 }, { transform: 'none' }])],
    ]) {
      el.getAnimations().forEach((a) => a.cancel());
      el.animate(frames, timing).currentTime = since;
    }
  }
}

// Live steps are shown one after another, also when they arrive all at once.
let nextStep = 0;
function catchUp() {
  if (nextStep || !live) return;
  const list = shown();
  if (at < 0 || list.length - 1 <= at) { if (at < 0) go(list.length - 1); else renderList(); return; }
  const behind = list.length - 1 - at;
  const early = popped ? popped.at + pace(behind) - performance.now() : 0;
  if (early <= 0) go(at + 1); else renderList();
  if (shown().length - 1 > at) nextStep = setTimeout(() => { nextStep = 0; catchUp(); }, Math.max(80, Math.min(early > 0 ? early : 150, 1300)));
}

// Where the wolf jumped from, and the table a person sent it to.
let cameFrom;
let perch;
let toy; // { id, start } while it flies where a person aimed
let sling; // { x, y, nowX, nowY, target } while a person pulls it back
let act; // { kind, start, say } while it reacts to a click
let clicks = 0;
function tickle() {
  const list = shown();
  const sent = list.reduce((n, s) => n + (s.sent?.tokens ?? 0), 0);
  const inDb = list.reduce((n, s) => n + (s.db ?? 0), 0);
  const lines = ['Ha ha, that tickles!', `Awoooo! ${count(list.length)} ${list.length === 1 ? 'step' : 'steps'} so far.`, 'Wheee! Do that again.',
    'Hee hee, stop it!', `Awoooo! ${time(inDb)} in your database.`, `About ${count(sent)} tokens, and I’m not even dizzy.`];
  act = { kind: REACTIONS[clicks % REACTIONS.length], start: performance.now(), say: lines[clicks % lines.length] };
  clicks++;
  $('hover').hidden = true;
  dirty = true;
}
const home = () => (perch && world.byId.has(perch) ? perch : tableOf(shown()[at]));

function go(i) {
  if (i !== at) {
    cameFrom = at < 0 ? 'sky' : home();
    perch = undefined; toy = undefined; sling = undefined;
    moved = performance.now();
  }
  at = i;
  renderList();
}
function pause() { clearInterval(playing); playing = 0; live = false; }
$('live').addEventListener('click', () => { leave(); pause(); live = true; go(shown().length - 1); });
$('play').addEventListener('click', () => {
  if (playing) { pause(); renderList(); return; }
  leave();
  live = false;
  if (at >= shown().length - 1) go(0);
  playing = setInterval(() => {
    if (at < shown().length - 1) go(at + 1);
    else { pause(); renderList(); }
  }, 1900);
  renderList();
});
for (const id of ['how', 'how-empty']) $(id).addEventListener('click', () => $('help').showModal());
$('scrub').addEventListener('input', (e) => { leave(); pause(); go(Number(e.target.value)); });
$('who').addEventListener('change', (e) => { agent = e.target.value; pause(); live = true; at = -1; go(shown().length - 1); });

function receive(step) {
  const i = all.findIndex((s) => s.id === step.id);
  if (i >= 0) all[i] = step; else all.push(step);
  const id = `${step.client}/${step.session}`;
  if (![...$('who').options].some((o) => o.value === id)) $('who').add(new Option(`${step.client}, ${step.session}`, id));
}

function frame(now) {
  requestAnimationFrame(frame);
  const list = shown();
  const step = list[at];
  const t = calm.matches ? 1 : Math.min(1, (now - moved) / (wolf ? LEAP_MS : TRAVEL_MS));
  const busy = step && (step.state === 'running' || step.state === 'waiting') && !calm.matches;
  if (!fingers.size && Math.abs(spin.x) + Math.abs(spin.y) > 0.0006) {
    turn(spin.x, spin.y);
    spin = { x: spin.x * 0.93, y: spin.y * 0.93 };
  }
  if (act && now - act.start > REACT_MS[act.kind] + 500) { act = undefined; dirty = true; }
  const playing_ = wolf && (toy || act);
  const blink = wolf && !calm.matches && now % 4200 < 140;
  if (blink !== blinked) { blinked = blink; dirty = true; }
  if (!dirty && t >= 1 && !busy && !flight && !playing_) return;
  dirty = t < 1;
  const open = fly(now);
  const jump = leap(t);
  const ease = wolf ? jump.fly : t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;

  const touched = new Map();
  const arcs = [];
  const marks = [];
  const first = Math.max(0, at - TRAIL + 1);
  for (let i = first; i <= at; i++) {
    const s = list[i];
    const color = COLORS[kind(s)];
    const age = (at - i) / TRAIL;
    const now_ = i === at;
    for (const id of tablesFor(s)) touched.set(id, { color, amount: (now_ ? 0.72 * ease : 0.42 * (1 - age)), ring: now_ });
    if (i > first) arcs.push({ from: stop(list[i - 1]), to: stop(s), color, alpha: now_ ? 0.95 : 0.65 * (1 - age), width: now_ ? 3.5 : wolf ? 2.6 : 2, progress: now_ ? ease : 1, dots: wolf });
    if (now_ && tablesFor(s).length > 1) {
      const end = stop(s);
      for (const id of tablesFor(s).slice(0, -1)) {
        const n = world.byId.get(id);
        if (n) arcs.push({ from: end, to: { x: n.x, y: n.h, z: n.z }, color, alpha: 0.55, width: 1.6, progress: Math.max(0, ease * 2 - 1) });
      }
    }
    if (!now_ || t >= 1) marks.push({ at: stop(s), color, label: String(i + 1), step: i, current: now_, above: now_ && wolf && !perch ? 0.8 : 0.16 });
  }
  const target = stop(step);
  const from = at > 0 ? stop(list[at - 1]) : target;
  const p = along(from, target, ease);
  const actor = wolf && step ? wolfActor(now, t, jump, busy, step, blink) : undefined;
  if (sling?.target) arcs.push({ from: spotOn(home()), to: spotOn(sling.target), color: [224, 98, 62], alpha: 0.95, width: 4, progress: 1, dots: true });
  const light = step && !wolf ? { ...(ease < 1 ? p : target), color: COLORS[kind(step)], pulse: busy ? (Math.sin(now / 220) + 1) / 2 : 0 } : null;
  targets = draw(ctx, cam, world, { open, actor, hover: sling?.target ? { type: 'block', id: sling.target } : pointed, touched, arcs, marks: marks.reverse(), light, face: getComputedStyle(document.body).fontFamily }, { width: canvas.clientWidth, height: canvas.clientHeight, bottom: freeBottom });
}

let blinked = false;
const FACE = { stopped: 'oops', waiting: 'ask' };
// Works out where the wolf is in this frame and returns how to draw it.
function wolfActor(now, t, jump, busy, step, blink) {
  const own = home();
  let from = cameFrom === 'sky' ? { ...spotOn(own), y: spotOn(own).y + 4 } : spotOn(cameFrom);
  let to = spotOn(own);
  let part = jump;
  if (toy) {
    const u = calm.matches ? 1 : Math.min(1, (now - toy.start) / 900);
    from = spotOn(toy.from); to = spotOn(toy.id); part = leap(0.24 + 0.76 * u);
    if (u >= 1) { const id = toy.id; toy = undefined; perch = id; setTimeout(() => visit(id)); }
  } else if (perch) part = leap(1);
  const flying = toy || (!perch && t < 1);
  const far = Math.hypot(to.x - from.x, to.z - from.z);
  let at3 = flying ? along(from, to, part.fly) : { ...to };
  if (flying && cameFrom === 'sky' && !toy) at3 = { x: to.x, z: to.z, y: from.y + (to.y - from.y) * part.fly * part.fly };
  const back = far > 0.1 ? { x: (from.x - to.x) / far, z: (from.z - to.z) / far } : { x: 0, z: 0 };
  if (part.pull) at3 = { x: at3.x + back.x * part.pull * 0.8, z: at3.z + back.z * part.pull * 0.8, y: at3.y - part.pull * 0.12 };
  const doing = act && !sling && !flying && react(act.kind, calm.matches ? 0 : Math.min(1, (now - act.start) / REACT_MS[act.kind]));
  const bob = busy ? Math.sin(now / 180) * 0.05 : 0;
  return {
    on: flying ? undefined : own,
    draw(ctx, cam, alpha, lifted = 0) {
      const stack = lifted ? (stackHeight(block?.layers.length ?? leaving?.layers.length ?? 0) - (world.byId.get(own)?.h ?? 0)) * lifted : 0;
      // The point under its paws, on top of the block.
      const [x0, ground, , s] = cam.project(at3.x, at3.y - 0.45 + bob + stack, at3.z);
      const r = Math.max(23, Math.min(62, 0.56 * s));
      let x = x0;
      let y = ground - r * 0.93 - (doing?.hop ?? 0) * r;
      let tilt = doing?.tilt ?? 0;
      if (flying && part.fly > 0 && part.fly < 1 && far > 0.1) {
        const a = along(from, to, Math.min(1, part.fly + 0.02));
        const [nx, ny0] = cam.project(a.x, a.y - 0.45, a.z);
        const ny = ny0 - r * 0.93;
        tilt = Math.max(-0.7, Math.min(0.7, Math.atan2(ny - y, Math.abs(nx - x) + 0.01) * Math.sign(nx - x) * 0.6));
      }
      const base = { x, y };
      if (sling) {
        const dx = sling.nowX - sling.x; const dy = sling.nowY - sling.y;
        const pull = Math.min(110, Math.hypot(dx, dy)) / (Math.hypot(dx, dy) || 1);
        x += dx * pull; y += dy * pull;
      }
      ctx.globalAlpha = alpha;
      if (sling || (part.pull && far > 0.1)) { // the band it is pulled back on
        const o = sling ? base : (() => { const q = cam.project(from.x, from.y - 0.45, from.z); return { x: q[0], y: q[1] - r * 0.93 }; })();
        ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.strokeStyle = '#7a4a2c';
        for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(o.x + side * r * 0.55, o.y + r * 0.95); ctx.lineTo(o.x + side * r * 0.95, o.y - r * 0.1); ctx.stroke(); }
        ctx.lineWidth = 3.5; ctx.strokeStyle = '#e0623e';
        for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(o.x + side * r * 0.95, o.y - r * 0.1); ctx.lineTo(x + side * r * 0.5, y + r * 0.3); ctx.stroke(); }
      }
      if (part.land > 0 && part.land < 1) { // a puff of dust
        ctx.fillStyle = `rgba(255,255,255,${0.8 * (1 - part.land)})`;
        for (const side of [-1, -0.6, 0.6, 1]) { ctx.beginPath(); ctx.arc(x + side * r * (0.8 + part.land * 1.2), y + r * (0.95 - Math.abs(side) * 0.2 * part.land), r * 0.24 * (1 - part.land * 0.5), 0, 7); ctx.fill(); }
      }
      const mood = sling || (flying && part.fly < 1) ? 'wow' : doing ? (calm.matches ? 'laugh' : doing.mood) : perch ? 'happy' : FACE[step.state] ?? 'happy';
      drawWolf(ctx, x, y, r, { tilt, mood, blink, nod: doing?.nod, wag: doing?.wag ?? (busy ? Math.sin(now / 130) : 0), squash: doing?.squash ?? part.squash, look: sling ? Math.sign(sling.x - sling.nowX) : 0 });
      ctx.globalAlpha = 1;
      return { type: 'wolf', x, y, r, speak: doing ? () => speech(act.say, x0, ground, r) : undefined };
    },
  };
}

// A speech bubble above the wolf, or beside it when there is no room.
function speech(say, x, ground, r) {
  ctx.font = `15px ${getComputedStyle(document.body).fontFamily}`;
  const w = ctx.measureText(say).width + 20;
  const above = ground - r * 3.1 - 14 > freeTop;
  const beside = x + r * 0.95 + 12;
  const left = above ? Math.max(6, Math.min(x - w / 2, canvas.clientWidth - w - 6)) : Math.min(beside, canvas.clientWidth - w - 6);
  const top = above ? ground - r * 3.1 - 14 : Math.max(freeTop + 2, ground - r * 1.75);
  const tail = above ? [[x - 7, top + 29], [x, top + 39], [x + 7, top + 29]] : [[left + 1, top + 9], [left - 10, top + 16], [left + 1, top + 21]];
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#172633'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(left, top, w, 30, 12); ctx.fill(); ctx.stroke();
  ctx.beginPath(); tail.forEach(([a, b], k) => (k ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.fill(); ctx.stroke();
  if (above) ctx.fillRect(x - 6, top + 26, 12, 3.2); else ctx.fillRect(left + 0.8, top + 10, 3.2, 10);
  ctx.fillStyle = '#172633'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(say, left + 10, top + 15.5);
}

let freeTop = 0;
let freeBottom = 0;
function place() {
  const stage = canvas.getBoundingClientRect();
  freeTop = document.querySelector('#stage header').getBoundingClientRect().bottom - stage.top;
  freeBottom = $('under').getBoundingClientRect().top - stage.top - 4;
  if (freeBottom - freeTop < 120) freeTop = Math.max(0, freeBottom - 120);
  cam.resize(canvas.clientWidth, canvas.clientHeight, freeTop, freeBottom);
}
function resize() {
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  place();
  dirty = true;
}
function turn(dx, dy) {
  cam.yaw += dx; cam.pitch = Math.min(1.35, Math.max(0.16, cam.pitch + dy)); cam.update(); dirty = true;
}
function zoom(by) { cam.distance = Math.min(world.radius * 6 + 10, Math.max(block ? 2.5 : 5, cam.distance * by)); dirty = true; }

// Where the camera belongs: in front of the open block, or far enough to see all.
function seat() {
  const n = block && world.byId.get(block.id);
  if (!n) return { tx: 0, ty: 0, tz: 0, shift: 0, distance: farAway() };
  const tall = stackHeight(block.layers.length);
  const free = freeBottom - freeTop;
  return { tx: n.x, ty: tall / 2, tz: n.z, shift: -Math.min(130, canvas.clientWidth * 0.17), distance: Math.max(6.5, (cam.focal * tall * cam.cp) / (free * 0.8) + 1) };
}
function takeOff() {
  flight = { start: performance.now(), from: { tx: cam.tx, ty: cam.ty, tz: cam.tz, shift: cam.shift, distance: cam.distance }, to: seat() };
  dirty = true;
}
function fly(now) {
  if (!flight) return block ? [{ ...block, amount: 1 }] : [];
  const t = calm.matches ? 1 : Math.min(1, (now - flight.start) / FLIGHT_MS);
  const e = 1 - (1 - t) ** 3;
  for (const k of Object.keys(flight.to)) cam[k] = flight.from[k] + (flight.to[k] - flight.from[k]) * e;
  const open = [leaving && { ...leaving, amount: 1 - e }, block && { ...block, amount: e }].filter(Boolean);
  if (t >= 1) { flight = undefined; leaving = undefined; dirty = true; return block ? [{ ...block, amount: 1 }] : []; }
  return open;
}

// Marks the columns whose names appear in the AI's queries on this table.
const visits = (id) => shown().map((s, i) => ({ s, i })).filter(({ s }) => s.tables.includes(id) || s.plan?.reads.some((r) => r.table === id));
function paint() {
  const sql = visits(block.id).map(({ s }) => ({ kind: kind(s), text: s.detail && !s.detail.startsWith('{') ? s.detail.replace(/'(?:[^']|'')*'/g, ' ') : '' })).filter((q) => q.text);
  for (const c of block.info.columns) {
    const word = new RegExp(`(^|[^\\w])${c.name.replace(/[^\w]/g, '\\$&')}([^\\w]|$)`, 'i');
    const hits = sql.filter((q) => word.test(q.text) || /\bselect\s+(\w+\.)?\*/i.test(q.text));
    c.used = hits.length;
    c.kind = hits.at(-1)?.kind;
  }
  const room = Math.max(5, Math.min(14, Math.floor((freeBottom - freeTop) * 0.8 / 19)));
  block.layers = layersOf(block.info.columns, room).map((c) => ({
    name: c.name, label: friendlyNames ? friendly(c.name) : c.name, type: c.key ? `${c.type}, unique key` : c.type, link: c.link, goes: c.link && `to ${name(c.link)}`, color: c.used ? COLORS[c.kind] : undefined,
  }));
}
function renderBlock() {
  const incoming = [...new Set([...database.links.filter((l) => l.target === block.id).map((l) => l.source), ...database.uses.filter((u) => u.table === block.id).map((u) => u.view)])].filter((t) => t !== block.id);
  $('block').replaceChildren(...blockView(block.info, { id: block.id, name, title, incoming, visit, friendlyNames, steps: visits(block.id), back: () => { leave(); canvas.focus(); }, toStep: (i) => { leave(); pause(); go(i); } }));
}

let wanted;
async function visit(id) {
  if (block?.id === id) return;
  wanted = id;
  if (!infos.has(id)) {
    try { infos.set(id, await load(`tables/${encodeURIComponent(id)}`)); } catch (e) { $('mood').textContent = `Couldn’t open ${name(id)}. ${e.message}`; return; }
  }
  if (wanted !== id) return; // a later click won
  leaving = block;
  block = { id, info: infos.get(id), layers: [] };
  if (!world.byId.has(id)) pinned.add(id);
  pointed = undefined;
  $('hover').hidden = true;
  remember('mirror-tip', false);
  $('tip').hidden = true;
  tab('block');
  renderList();
  $('block').scrollTop = 0;
  takeOff();
}
function leave() {
  wanted = undefined;
  if (!block) return;
  leaving = block;
  block = undefined;
  pinned.clear();
  tab('steps');
  takeOff();
  renderList();
  if (flight) flight.to = seat();
}

const fingers = new Map();
let pressed;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, e);
  spin = { x: 0, y: 0 };
  pressed = fingers.size === 1 ? { x: e.offsetX, y: e.offsetY } : undefined;
  if (pressed && !block && !toy && pick(targets, e.offsetX, e.offsetY)?.type === 'wolf') {
    perch = home(); // a person takes over: the jump that was running is done
    sling = { x: e.offsetX, y: e.offsetY, nowX: e.offsetX, nowY: e.offsetY };
  } else sling = undefined;
});
for (const end of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(end, (e) => {
    fingers.delete(e.pointerId);
    if (sling) {
      const { target } = sling;
      if (end === 'pointerup' && target) toy = { from: home(), id: target, start: performance.now() };
      else if (end === 'pointerup') tickle();
      sling = undefined; pressed = undefined; dirty = true;
      $('hover').hidden = true;
      return;
    }
    if (end === 'pointerup' && pressed) { spin = { x: 0, y: 0 }; choosePoint(pick(targets, e.offsetX, e.offsetY)); }
    if (calm.matches) spin = { x: 0, y: 0 };
    pressed = undefined;
  });
}
function choosePoint(hit) {
  if (hit?.type === 'block') visit(hit.id);
  else if (hit?.type === 'wolf') tickle();
  else if (hit?.type === 'mark') { pause(); go(hit.step); }
  else if (hit?.type === 'layer') {
    if (hit.link && hit.link !== hit.id) { visit(hit.link); return; }
    const li = [...$('block').querySelectorAll('[data-column]')].find((el) => el.dataset.column === hit.name);
    $('block').querySelector('.found')?.classList.remove('found');
    li?.classList.add('found');
    li?.scrollIntoView({ block: 'nearest' });
  } else if (!hit) leave();
}
function point(hit) {
  if (hit?.type === pointed?.type && hit?.id === pointed?.id && hit?.name === pointed?.name && hit?.step === pointed?.step) return;
  pointed = hit;
  dirty = true;
  canvas.classList.toggle('can-click', Boolean(hit));
}
canvas.addEventListener('pointermove', (e) => {
  const before = fingers.get(e.pointerId);
  if (sling && before) {
    sling.nowX = e.offsetX; sling.nowY = e.offsetY;
    sling.target = aim(sling, { x: e.offsetX, y: e.offsetY }, world.nodes.filter((n) => n.id !== home()).map((n) => ({ id: n.id, x: n.screen[0], y: n.screen[1] })));
    $('hover').hidden = !sling.target;
    if (sling.target) tell({ type: 'aim', id: sling.target });
    dirty = true;
    return;
  }
  if (before) {
    if (pressed && Math.hypot(e.offsetX - pressed.x, e.offsetY - pressed.y) > 5) pressed = undefined;
    if (fingers.size === 1) {
      if (!pressed) { spin = { x: (before.clientX - e.clientX) * 0.006, y: (e.clientY - before.clientY) * 0.005 }; turn(spin.x, spin.y); }
    }
    else {
      const other = [...fingers.values()].find((f) => f.pointerId !== e.pointerId);
      const gap = (f) => Math.hypot(f.clientX - other.clientX, f.clientY - other.clientY);
      zoom(gap(before) / Math.max(1, gap(e)));
    }
    fingers.set(e.pointerId, e);
  }
  const hit = fingers.size ? undefined : pick(targets, e.offsetX, e.offsetY);
  point(hit);
  tell(hit, e);
});
function tell(hit, e) {
  $('hover').hidden = !hit;
  if (!hit) return;
  const n = world.byId.get(hit.id);
  if (hit.type === 'block') $('hover').textContent = `${hit.id}${n.view ? `, a view over ${baseTables(hit.id).length} tables` : `, about ${count(n.rows)} rows`}. Click to open`;
  if (hit.type === 'aim') $('hover').textContent = `Let go to fly to ${name(hit.id)}`;
  if (hit.type === 'wolf') $('hover').textContent = 'Click me, or pull me back and let go';
  if (hit.type === 'mark') $('hover').textContent = title(shown()[hit.step]);
  if (hit.type === 'layer') {
    const c = block?.info.columns.find((x) => x.name === hit.name);
    $('hover').textContent = `${hit.name}${c?.used ? `, in ${count(c.used)} ${c.used === 1 ? 'query' : 'queries'}` : ', not used yet'}${hit.link && hit.link !== hit.id ? `. Click to go to ${name(hit.link)}` : ''}`;
  }
  const half = $('hover').offsetWidth / 2 + 6;
  const x = e ? e.offsetX : n.screen[0];
  $('hover').style.left = `${Math.max(half, Math.min(canvas.clientWidth - half, x))}px`;
  $('hover').style.top = `${Math.max(48, e ? e.offsetY - 6 : n.screen[1])}px`;
}
canvas.addEventListener('pointerleave', () => { $('hover').hidden = true; point(undefined); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.08 : 0.93); }, { passive: false });
canvas.addEventListener('keydown', (e) => {
  if (e.key === '/') { e.preventDefault(); search.focus(); return; }
  const act = { ArrowLeft: () => turn(-0.12, 0), ArrowRight: () => turn(0.12, 0), ArrowUp: () => turn(0, 0.08), ArrowDown: () => turn(0, -0.08), '+': () => zoom(0.9), '=': () => zoom(0.9), '-': () => zoom(1.1) }[e.key];
  if (act) { e.preventDefault(); act(); return; }
  if (/^[np]$/i.test(e.key) && !e.ctrlKey && !e.metaKey && world.nodes.length) {
    const ids = [...world.nodes].filter((n) => n.id !== block?.id).sort((a, b) => a.screen[0] - b.screen[0]).map((n) => n.id);
    const next = (ids.indexOf(pointed?.id) + (/n/i.test(e.key) ? 1 : -1) + ids.length) % ids.length;
    point({ type: 'block', id: ids[Math.max(0, next)] });
    tell(pointed);
  } else if (e.key === 'Enter') {
    const id = pointed?.type === 'block' ? pointed.id : shown()[at] && tablesFor(shown()[at]).at(-1);
    if (id) visit(id);
  } else if (e.key === 'Escape') leave();
});
new ResizeObserver(resize).observe(canvas);

async function load(path) {
  const res = await get(path);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function popOut(s) {
  $('table-title').textContent = title(s);
  $('table-note').textContent = 'Getting it…';
  $('table').replaceChildren();
  $('chart').replaceChildren();
  $('table-box').showModal();
  try {
    const t = await load(`steps/${s.id}/table`);
    $('table-title').textContent = t.title;
    $('table-note').textContent = `${count(t.rows.length)} ${t.rows.length === 1 ? 'row' : 'rows'}${t.more ? ', and there are more' : ''}. The AI didn’t read these rows, only a summary.`;
    const data = t.chart && series(t);
    if (data) $('chart').append(chart({ ...data, value: friendlyNames ? friendly(data.value) : data.value }, t.chart, t.title), ...(data.left ? [h('p', {}, `The chart shows the first ${count(data.points.length)}. The table has the rest.`)] : []));
    else if (t.chart) $('chart').append(h('p', {}, 'There’s no column with numbers to draw.'));
    const numeric = t.columns.map((_, i) => t.rows.some((r) => r[i] !== null) && t.rows.every((r) => r[i] === null || (r[i] !== '' && !Number.isNaN(Number(r[i])))));
    const side = (i) => (numeric[i] ? 'number' : '');
    $('table').replaceChildren(h('thead', {}, h('tr', {}, t.columns.map((c, i) => h('th', { scope: 'col', title: c, className: side(i) }, friendlyNames ? friendly(c) : c)))),
      h('tbody', {}, t.rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { className: side(i) }, v ?? ''))))));
  } catch (e) { $('table-note').textContent = e.message; }
}
$('pop').addEventListener('click', () => popOut(shown()[at]));

$('save').addEventListener('click', () => {
  const link = h('a', { href: URL.createObjectURL(new Blob([report(shown(), { title, name })], { type: 'text/markdown' })), download: `ai-mirror-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
});

// Type a few letters, press Enter, and the camera goes to the table.
const search = $('find-text');
function lookUp() {
  const ids = findTables(search.value, database.tables, name);
  $('found').hidden = !search.value.trim();
  $('found').replaceChildren(...(ids.length ? ids.map((id) => h('li', {}, h('button', { type: 'button', title: id, on: { click: () => pickFound(id) } }, name(id), h('small', {}, id)))) : [h('li', {}, 'No table with that name')]));
  return ids;
}
function pickFound(id) { search.value = ''; $('found').hidden = true; visit(id); canvas.focus(); }
search.addEventListener('input', lookUp);
search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const [first] = lookUp(); if (first) pickFound(first); }
  if (e.key === 'Escape') { search.value = ''; $('found').hidden = true; }
  if (e.key === 'ArrowDown') { e.preventDefault(); $('found').querySelector('button')?.focus(); }
});
$('found').addEventListener('keydown', (e) => {
  const to = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key];
  if (to) { e.preventDefault(); (e.target.closest('li')[to]?.querySelector('button') ?? search).focus(); }
  if (e.key === 'Escape') { $('found').hidden = true; search.focus(); }
});
document.addEventListener('pointerdown', (e) => { if (!$('find').contains(e.target)) $('found').hidden = true; });

let checking;
async function checkHealth() {
  try { $('health').replaceChildren(...healthView(await load('health'), name)); } catch (e) { $('health').replaceChildren(h('p', {}, `Couldn’t check just now. ${e.message}`)); }
}
function showUsage() {
  $('usage').replaceChildren(...usageView(usage(all), { title, toStep: (s) => { agent = ''; $('who').value = ''; tab('steps'); pause(); go(all.indexOf(s)); } }));
}
function tab(which) {
  const health = which === 'health';
  if (which !== 'block' && block) leave();
  $('tab-steps').setAttribute('aria-pressed', String(!health && which !== 'usage'));
  $('tab-usage').setAttribute('aria-pressed', String(which === 'usage'));
  $('usage').hidden = which !== 'usage';
  if (which === 'usage') showUsage();
  $('tab-health').setAttribute('aria-pressed', String(health));
  $('steps-panel').hidden = which !== 'steps'; $('block').hidden = which !== 'block'; $('health').hidden = !health;
  clearInterval(checking);
  if (health) { $('health').replaceChildren(h('p', {}, 'Having a look…')); checkHealth(); checking = setInterval(() => { if (!$('health').querySelector('[open]')) checkHealth(); }, 30_000); }
}
$('tab-steps').addEventListener('click', () => tab('steps'));
$('tab-health').addEventListener('click', () => tab('health'));
$('tab-usage').addEventListener('click', () => tab('usage'));

function switches() {
  $('friendly').checked = friendlyNames; $('real').checked = realTables; $('only').checked = onlyUsed; $('wolf').checked = wolf;
}
$('friendly').addEventListener('change', (e) => { friendlyNames = e.target.checked; remember('mirror-friendly', friendlyNames); renderList(); if (!$('health').hidden) checkHealth(); });
$('real').addEventListener('change', (e) => { realTables = e.target.checked; remember('mirror-real', realTables); moved = performance.now(); renderList(); });
$('only').addEventListener('change', (e) => { onlyUsed = e.target.checked; remember('mirror-only', onlyUsed); renderList(); });
$('wolf').addEventListener('change', (e) => { wolf = e.target.checked; remember('mirror-wolf', wolf); sling = undefined; toy = undefined; perch = undefined; moved = performance.now(); renderList(); });

const get = (path) => fetch(path, { headers: { 'x-mirror-key': key } });

// The demo: a visitor picks a prepared question and watches it being answered.
const visitor = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('');
function demo(questions) {
  $('ask').hidden = false; $('how').hidden = true; $('who').hidden = true; $('empty').replaceChildren();
  const buttons = questions.map((text, question) => h('button', { type: 'button', on: { click: async (e) => {
    leave(); pause(); live = true;
    buttons.forEach((b) => { b.disabled = true; b.setAttribute('aria-pressed', String(b === e.currentTarget)); });
    $('answer').textContent = 'Watch the wolf. The answer will be here.';
    try {
      const res = await fetch('ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, visitor }) });
      const { answer, error } = await res.json();
      $('answer').textContent = answer ?? error;
      if (answer) $('steps-panel').scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
    } catch { $('answer').textContent = 'The server isn’t answering. Try again in a moment.'; }
    buttons.forEach((b) => { b.disabled = false; b.setAttribute('aria-pressed', 'false'); });
  } } }, text));
  $('questions').replaceChildren(...buttons);
}

async function follow() {
  for (;;) {
    try {
      const res = await get(`steps?visitor=${visitor}`);
      if (res.status === 401) { askKey('The key has changed. Pop in the new one and you’re back.'); return; }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      all = [];
      let rest = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (rest + value).split('\n');
        rest = lines.pop();
        const fresh = lines.filter(Boolean).map((l) => JSON.parse(l));
        fresh.forEach(receive);
        if (fresh.length) { if (live) catchUp(); else renderList(); }
      }
    } catch { /* the server restarted or the network dropped */ }
    $('now').textContent = 'Lost the connection';
    $('mood').textContent = 'Hang on, trying again.';
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function askKey(problem = '') {
  sessionStorage.removeItem('mirror-key');
  $('view').hidden = true; $('gate').hidden = false; $('gate-error').textContent = problem; $('key').focus();
}

async function start() {
  let res;
  try { res = await get('graph'); } catch { askKey('The server isn’t answering. Check that it’s running, then try again.'); return; }
  if (res.status === 401) { askKey(!key ? '' : 'That key doesn’t match. Check that it’s the mirror key, not the AI’s key.'); return; }
  const data = await res.json();
  if (!res.ok) { askKey(data.error); return; }
  sessionStorage.setItem('mirror-key', key);
  $('gate').hidden = true; $('view').hidden = false;
  database = data;
  known = new Map(data.tables.map((t) => [t.id, t]));
  if (data.demo) demo(data.demo);
  $('tip').hidden = !choice('mirror-tip', 'yes');
  infos.clear();
  switches();
  inView = '';
  $('ask-http').hidden = !data.connect;
  $('ask-stdio').hidden = data.connect;
  $('command').textContent = `claude mcp add --transport http aimirror ${location.origin}/mcp --header "x-api-key: YOUR_KEY"`;
  resize();
  renderList();
  follow();
}
$('gate').addEventListener('submit', (e) => { e.preventDefault(); key = $('key').value; $('key').value = ''; start(); });

requestAnimationFrame(frame);
start();

import { along, arrange, Camera, choose, draw } from './space.js';

const $ = (id) => document.getElementById(id);
const COLORS = { read: [27, 79, 204], change: [168, 92, 0], waiting: [116, 51, 184], stopped: [176, 22, 58] };
const TRAIL = 9;
const TRAVEL_MS = 700;
const REST = { x: 0, y: 3.4, z: 0 };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let key = decodeURIComponent(location.hash.replace(/^#key=/, '')) || sessionStorage.getItem('mirror-key') || '';
history.replaceState(null, '', location.pathname); // keep the key out of the address bar

const canvas = $('scene');
const ctx = canvas.getContext('2d');
const cam = new Camera();
let database = { tables: [], links: [] };
let world = arrange(database);
let inView = '';
let all = [];
let agent = '';
let at = -1;
let live = true;
let playing = 0;
let moved = performance.now();
let dirty = true;

const shown = () => (agent ? all.filter((s) => `${s.client}/${s.session}` === agent) : all);
const kind = (s) => (s.state === 'stopped' || s.state === 'waiting' ? s.state : s.changes ? 'change' : 'read');

const NAMES = {
  search_schema: 'Finding the right tables', list_tables: 'Seeing which tables you have', check_sql: 'Checking a query before running it', database_doctor: 'Giving your database a check-up',
  check_access: 'Checking what it’s allowed to do', live_activity: 'Seeing what’s running right now', business_knowledge: 'Looking up what your words mean', check_migration: 'Looking over a change to your tables',
};
function title(s) {
  if (s.why) return s.why;
  if (NAMES[s.tool]) return NAMES[s.tool];
  const names = s.tables.map((t) => t.split('.').pop()).slice(0, 3).join(', ');
  return names ? `${s.changes ? 'Changing' : 'Having a look at'} ${names}` : `Using ${s.tool}`;
}
// One line in the voice of a friend: easy-going, or calm when something is
// stopped. It says only what this page knows for certain.
function mood(s) {
  if (!s) return 'All quiet. Ask your AI something and watch it get to work.';
  if (s.state === 'waiting') return 'This one needs your yes or no, over in your AI tool. The change is on hold until then.';
  if (s.state === 'running') return 'On it. Give it a moment.';
  if (s.state === 'stopped') {
    return /read-only transaction/.test(s.message) ? 'Don’t worry, nothing changed. Your AI can only read here.' : 'This one didn’t go through. The reason is in the list.';
  }
  if (s.rows === 0) return 'Done. No rows this time.';
  if (s.rows > 0) return `Done. ${s.rows.toLocaleString()} ${s.rows === 1 ? 'row' : 'rows'}.`;
  return 'Okay, that step’s done.';
}
const STATES = { running: 'on it', done: 'done', stopped: 'stopped', waiting: 'needs a yes or no' };
function facts(s) {
  return [s.tool, STATES[s.state], s.rows !== undefined && `${s.rows} ${s.rows === 1 ? 'row' : 'rows'}`, s.ms !== undefined && (s.ms < 1000 ? `${s.ms} ms` : `${(s.ms / 1000).toFixed(1)} s`)].filter(Boolean).join(', ');
}

// Where the light stops for a step: above the table, or above everything.
function stop(s) {
  const n = s && s.tables.map((t) => world.byId.get(t)).filter(Boolean).pop();
  return n ? { x: n.x, y: n.h + 0.45, z: n.z } : { ...REST, y: Math.min(3.4, 1.4 + world.radius * 0.25) };
}

// Tables stay in view once used, so the scene changes only for a new table.
function focus() {
  const used = [...new Set(shown().slice(-60).flatMap((s) => s.tables))].slice(-40);
  const next = [...used].sort().join('\n');
  if (next === inView && world.nodes.length) return;
  inView = next;
  world = arrange(choose(database, used), world.byId);
  cam.fit(world.radius, canvas.clientWidth, canvas.clientHeight);
  const hidden = database.tables.length - world.nodes.length;
  $('scope').textContent = hidden > 0 ? `Showing ${world.nodes.length} of ${database.tables.length.toLocaleString()} tables: ${used.length ? 'the ones it used, and those linked to them' : 'your biggest ones'}.` : '';
}

function renderList() {
  const list = shown();
  focus();
  $('empty').hidden = list.length > 0;
  $('steps').hidden = !list.length;
  const nearEnd = $('steps').scrollHeight - $('steps').scrollTop - $('steps').clientHeight < 80;
  $('steps').replaceChildren(...list.map((s, i) => {
    const li = document.createElement('li');
    li.className = kind(s);
    const button = document.createElement('button');
    button.type = 'button';
    if (i === at) button.setAttribute('aria-current', 'step');
    const number = document.createElement('b'); number.textContent = i + 1;
    const text = document.createElement('span'); text.textContent = title(s);
    const small = document.createElement('small'); small.textContent = facts(s);
    button.append(number, text, small);
    button.addEventListener('click', () => { pause(); go(i); });
    li.append(button);
    if (i === at) {
      if (s.message) { const p = document.createElement('p'); p.className = 'why-stopped'; p.textContent = s.message; li.append(p); }
      if (s.detail && s.detail !== '{}') { const pre = document.createElement('pre'); pre.textContent = s.detail; li.append(pre); }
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
  $('live').setAttribute('aria-pressed', String(live));
  $('play').textContent = playing ? 'Pause' : 'Replay';
  $('play').disabled = !list.length;
  dirty = true;
}

function go(i) {
  if (i !== at) moved = performance.now();
  at = i;
  renderList();
}
function pause() { clearInterval(playing); playing = 0; live = false; }
$('live').addEventListener('click', () => { pause(); live = true; go(shown().length - 1); });
$('play').addEventListener('click', () => {
  if (playing) { pause(); renderList(); return; }
  live = false;
  if (at >= shown().length - 1) go(0);
  playing = setInterval(() => {
    if (at < shown().length - 1) go(at + 1);
    else { pause(); renderList(); }
  }, 1500);
  renderList();
});
for (const id of ['how', 'how-empty']) $(id).addEventListener('click', () => $('help').showModal());
$('scrub').addEventListener('input', (e) => { pause(); go(Number(e.target.value)); });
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
  const t = calm.matches ? 1 : Math.min(1, (now - moved) / TRAVEL_MS);
  const busy = step && (step.state === 'running' || step.state === 'waiting') && !calm.matches;
  if (!dirty && t >= 1 && !busy) return;
  dirty = t < 1;
  const ease = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;

  const touched = new Map();
  const arcs = [];
  const marks = [];
  const first = Math.max(0, at - TRAIL + 1);
  for (let i = first; i <= at; i++) {
    const s = list[i];
    const color = COLORS[kind(s)];
    const age = (at - i) / TRAIL;
    const now_ = i === at;
    for (const id of s.tables) touched.set(id, { color, amount: (now_ ? 0.72 * ease : 0.42 * (1 - age)), ring: now_ });
    if (i > first) arcs.push({ from: stop(list[i - 1]), to: stop(s), color, alpha: now_ ? 0.95 : 0.65 * (1 - age), width: now_ ? 3.5 : 2, progress: now_ ? ease : 1 });
    if (now_ && s.tables.length > 1) {
      const end = stop(s);
      for (const id of s.tables.slice(0, -1)) {
        const n = world.byId.get(id);
        if (n) arcs.push({ from: end, to: { x: n.x, y: n.h, z: n.z }, color, alpha: 0.55, width: 1.6, progress: Math.max(0, ease * 2 - 1) });
      }
    }
    if (!now_ || t >= 1) marks.push({ at: stop(s), color, label: String(i + 1), current: now_ });
  }
  const target = stop(step);
  const from = at > 0 ? stop(list[at - 1]) : target;
  const p = along(from, target, ease);
  const light = step ? { ...(ease < 1 ? p : target), color: COLORS[kind(step)], pulse: busy ? (Math.sin(now / 220) + 1) / 2 : 0 } : null;
  draw(ctx, cam, world, { touched, arcs, marks: marks.reverse(), light, face: getComputedStyle(document.body).fontFamily }, { width: canvas.clientWidth, height: canvas.clientHeight });
}

function resize() {
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  cam.resize(canvas.clientWidth, canvas.clientHeight);
  dirty = true;
}
function turn(dx, dy) {
  cam.yaw += dx; cam.pitch = Math.min(1.35, Math.max(0.16, cam.pitch + dy)); cam.update(); dirty = true;
}
function zoom(by) { cam.distance = Math.min(world.radius * 6 + 10, Math.max(5, cam.distance * by)); dirty = true; }

const fingers = new Map();
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, e); });
for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, (e) => fingers.delete(e.pointerId));
canvas.addEventListener('pointermove', (e) => {
  const before = fingers.get(e.pointerId);
  if (before) {
    if (fingers.size === 1) turn((before.clientX - e.clientX) * 0.006, (e.clientY - before.clientY) * 0.005);
    else {
      const other = [...fingers.values()].find((f) => f.pointerId !== e.pointerId);
      const gap = (f) => Math.hypot(f.clientX - other.clientX, f.clientY - other.clientY);
      zoom(gap(before) / Math.max(1, gap(e)));
    }
    fingers.set(e.pointerId, e);
  }
  const hit = world.nodes.filter((n) => n.screen && Math.abs(e.offsetX - n.screen[0]) < n.reach && e.offsetY > n.screen[1] - n.reach && e.offsetY < n.bottom + 6)
    .sort((a, b) => a.screen[2] - b.screen[2])[0];
  $('hover').hidden = !hit || fingers.size > 0;
  if (hit) {
    $('hover').textContent = `${hit.id}${hit.view ? ', view' : `, about ${Math.round(hit.rows).toLocaleString()} rows`}`;
    $('hover').style.left = `${hit.screen[0]}px`; $('hover').style.top = `${hit.screen[1]}px`;
  }
});
canvas.addEventListener('pointerleave', () => { $('hover').hidden = true; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.08 : 0.93); }, { passive: false });
canvas.addEventListener('keydown', (e) => {
  const act = { ArrowLeft: () => turn(-0.12, 0), ArrowRight: () => turn(0.12, 0), ArrowUp: () => turn(0, 0.08), ArrowDown: () => turn(0, -0.08), '+': () => zoom(0.9), '=': () => zoom(0.9), '-': () => zoom(1.1) }[e.key];
  if (act) { e.preventDefault(); act(); }
});
new ResizeObserver(resize).observe(canvas);

const get = (path) => fetch(path, { headers: { 'x-mirror-key': key } });

async function follow() {
  for (;;) {
    try {
      const res = await get('steps');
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
        if (fresh.length) { if (live) go(shown().length - 1); else renderList(); }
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
  if (!key) { askKey(); return; }
  let res;
  try { res = await get('graph'); } catch { askKey('The server isn’t answering. Check that it’s running, then try again.'); return; }
  if (res.status === 401) { askKey('That key doesn’t match. Check that it’s the mirror key, not the AI’s key.'); return; }
  const data = await res.json();
  if (!res.ok) { askKey(data.error); return; }
  sessionStorage.setItem('mirror-key', key);
  $('gate').hidden = true; $('view').hidden = false;
  database = data;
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

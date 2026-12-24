import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { QUESTIONS } from '../demo/questions.js';
import { NAME, askDemo, validVisitor } from '../demo/run.js';
import { DEMO } from '../env.js';
import { MIRROR_RESULTS, history, live, loadGraph, tableOf } from './events.js';
import { describe, health, others } from './insight.js';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));

// Separate from MCP_API_KEY on purpose: a person who may watch does not get
// a key that can query the database.
export const mirrorKey = process.env.MIRROR_KEY || randomBytes(16).toString('hex');

function allowed(req, res, next) {
  if (DEMO) return next(); // everything in it is invented
  const given = Buffer.from(String(req.headers['x-mirror-key'] ?? ''));
  const expected = Buffer.from(mirrorKey);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return res.status(401).json({ error: 'Wrong key' });
  return next();
}

// `connect` is true when agents reach this server over HTTP at the same address.
export function mirrorRoutes({ connect = false, createMcpServer } = {}) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    next();
  });
  router.get('/graph', allowed, async (_req, res) => {
    try {
      res.json({ ...(await loadGraph()), connect, demo: DEMO ? QUESTIONS.map((q) => q.ask) : undefined });
    } catch (e) {
      res.status(500).json({ error: `The tables could not be read: ${e.message}` });
    }
  });
  const answer = (work) => async (req, res) => {
    try {
      const data = await work(req);
      if (data) res.json(data); else res.status(404).json({ error: 'That is not here any more.' });
    } catch (e) {
      res.status(500).json({ error: `PostgreSQL said: ${e.message}` });
    }
  };
  const find = (req) => history().find((s) => s.id === Number(req.params.id));
  router.get('/health', allowed, answer(() => health()));
  router.get('/tables/:id', allowed, answer(async (req) => {
    const table = (await loadGraph()).tables.find((t) => t.id === req.params.id);
    return table && describe(table);
  }));
  router.get('/steps/:id/others', allowed, answer((req) => {
    const step = find(req);
    return step && !step.source && others([...new Set([...step.tables, ...(step.plan?.reads ?? []).map((r) => r.table)])]);
  }));
  if (MIRROR_RESULTS) router.get('/steps/:id/table', allowed, answer(async (req) => tableOf(Number(req.params.id))));
  if (DEMO) router.post('/ask', express.json({ limit: '1kb' }), async (req, res) => {
    try {
      const { status, ...body } = await askDemo(createMcpServer, req.body?.question, req.body?.visitor);
      res.status(status).json(body);
    } catch (e) {
      console.error('[demo]', e.message);
      res.status(500).json({ error: 'That did not work. Try another question.' });
    }
  });
  // One JSON object per line. Read with fetch, so the key stays out of the URL.
  router.get('/steps', allowed, (req, res) => {
    res.set('Content-Type', 'application/x-ndjson');
    res.set('X-Accel-Buffering', 'no');
    // In the demo, visitors see their own question and not each other's.
    const visitor = validVisitor(req.query.visitor) ? req.query.visitor : undefined;
    const send = (step) => (!DEMO || step.client !== NAME || step.session === visitor) && res.write(`${JSON.stringify(step)}\n`);
    history().forEach(send);
    res.write('\n');
    live.on('step', send);
    const beat = setInterval(() => res.write('\n'), 20_000);
    res.on('close', () => { clearInterval(beat); live.off('step', send); });
  });
  router.use(express.static(PUBLIC, { index: 'index.html' }));
  return router;
}

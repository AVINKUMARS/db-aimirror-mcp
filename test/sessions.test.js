import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const PORT = 3982;
const post = (body, session) => fetch(`http://127.0.0.1:${PORT}/mcp`, {
  method: 'POST',
  headers: { 'x-api-key': 'k', 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session && { 'mcp-session-id': session }) },
  body: JSON.stringify({ jsonrpc: '2.0', ...body }),
});
const list = async (session) => {
  const res = await post({ id: 2, method: 'tools/list', params: {} }, session);
  await res.text();
  return res.status;
};

test('an unused session is closed, a used one is kept', async () => {
  const server = spawn('node', ['src/server.js'], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, PORT: String(PORT), MCP_API_KEY: 'k', MIRROR: '', SESSION_IDLE_MINUTES: '0.02' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 300; i++) {
      try { await fetch(`http://127.0.0.1:${PORT}/health`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    const open = async () => {
      const res = await post({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      await res.text();
      return res.headers.get('mcp-session-id');
    };
    const [left, used] = [await open(), await open()];
    const watching = new AbortController();
    const stream = await fetch(`http://127.0.0.1:${PORT}/mcp`, { headers: { 'x-api-key': 'k', accept: 'text/event-stream', 'mcp-session-id': used }, signal: watching.signal });
    assert.equal(stream.status, 200);
    await new Promise((r) => setTimeout(r, 2600));
    assert.equal(await list(left), 400);
    assert.equal(await list(used), 200);
    watching.abort();
  } finally { server.kill(); }
});

// TraderBot read-only desk snapshot — the HTTP boundary on a real isolated hub (server/hub.mjs in a scratch runtime, desk on,
// no provider autoconnect): GET only, the existing Host / Origin / cross-site rejection, the single bounded parameter, discovery
// without implicit selection, 404 reasons, simulator rejection by identity, 429 with Retry-After, the unchanged /ws checks,
// no secrets or unrestricted state in a response, quiet telemetry (no log line per request) and a plain PowerShell-style read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';
import { connectWebSocket } from '../server/desk/ws.mjs';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pause = ms => new Promise(r => setTimeout(r, ms));

/** A scratch hub (desk on, no autoconnect, its own runtime and port); stdout is kept to prove nothing is logged per read. */
async function scratchHub() {
  const runtime = await mkdtemp(join(tmpdir(), 'td-snapshot-hub-')), port = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, TRADEDESK_PORT: String(port), TRADEDESK_DESK_RUNTIME: runtime, TRADEDESK_DESK_AUTOCONNECT: '0', TRADEDESK_DAY_KEYFRAMES: '0' };
  const hub = spawn(process.execPath, ['server/hub.mjs'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = ''; hub.stdout.on('data', d => { out += d; }); hub.stderr.on('data', d => { err += d; });
  const exited = new Promise(r => hub.once('exit', code => r(code)));
  const base = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
  for (let i = 0; i < 300; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { await pause(100); } }
  const { readFile } = await import('node:fs/promises');
  const token = await readFile(join(runtime, 'desk', 'control.token'), 'utf8');
  return { runtime, base, host, port, hub, exited, token, stdout: () => out, stderr: () => err, async stop() { await fetch(base + '/api/desk/shutdown', { method: 'POST', headers: { 'x-tradedesk-token': token } }).catch(() => {}); await exited; await rm(runtime, { recursive: true, force: true }); } };
}
/** A raw request with exact headers (fetch rewrites Host). Resolves { status, headers, body }. */
function raw(port, { method = 'GET', path = '/api/desk/snapshot', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, res => { let body = ''; res.on('data', d => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body })); });
    req.on('error', reject); req.end();
  });
}
const json = r => { try { return JSON.parse(r.body); } catch { return null; } };
/** A desk window over the hub's WebSocket (the browser's contract; watch → persisted instrument + subscription when the source runs). */
async function deskWindow(base) {
  const ws = await connectWebSocket(base.replace('http', 'ws') + '/ws');
  const waiting = new Map(); let rid = 0;
  ws.onmessage = text => { const m = JSON.parse(text); if (m.t === 'reply') { waiting.get(m.rid)?.(m); waiting.delete(m.rid); } };
  return { call: (op, fields = {}) => new Promise(res => { const id = ++rid; waiting.set(id, res); ws.send(JSON.stringify({ op, rid: id, ...fields })); }), close: () => ws.close() };
}

test('hub boundary: GET only with Allow, the existing Host / Origin / cross-site policy, one bounded parameter, discovery without selection, 404 reasons, no-store', async () => {
  const h = await scratchHub();
  try {
    const { port, host, base } = h;
    // The plain local read (what Invoke-RestMethod sends: no Origin, no browser headers): discovery.
    const d = await raw(port, { headers: { host } });
    assert.equal(d.status, 200);
    assert.deepEqual([d.headers['content-type'], d.headers['cache-control'], d.headers['x-content-type-options']], ['application/json; charset=utf-8', 'no-store', 'nosniff']);
    const disc = json(d);
    assert.deepEqual([disc.schemaVersion, disc.readOnly, disc.mode, disc.markets, disc.marketCount, disc.truncated, disc.timeZone], [1, true, 'live', [], 0, false, 'America/Chicago']);
    assert.ok(Number.isInteger(disc.generatedAtMs) && disc.generatedAt === new Date(disc.generatedAtMs).toISOString() && disc.capturedAt === new Date(disc.capturedAtMs).toISOString() && disc.ageMs >= 0 && disc.ageMs === disc.generatedAtMs - disc.capturedAtMs);
    assert.deepEqual([disc.feeds.rithmic.state, disc.feeds.schwab.state, disc.feeds.sim.state, typeof disc.hub.pid], ['stopped', 'stopped', 'stopped', 'number']);
    assert.ok(disc.usage.form.includes('?market=') && disc.notes.includes('no-implicit-market-selection'));
    assert.ok(!('mode' in disc.feeds), 'feeds are actual source states, never the health label');
    // Methods: anything but GET is 405 with Allow: GET.
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) { const r = await raw(port, { method, headers: { host } }); assert.equal(r.status, 405, method); assert.equal(r.headers.allow, 'GET', method); }
    // The existing boundary: a wrong Host, a foreign Origin and a cross-site fetch are refused before the route runs; the hub's own origin passes.
    assert.deepEqual([(await raw(port, { headers: { host: 'localhost:' + port } })).status, (await raw(port, { headers: { host: '127.0.0.1:1' } })).status], [400, 400]);
    assert.equal((await raw(port, { headers: { host, origin: 'http://evil.example' } })).status, 403);
    assert.equal((await raw(port, { headers: { host, origin: 'http://localhost:' + port } })).status, 403);
    assert.equal((await raw(port, { headers: { host, 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await raw(port, { headers: { host, origin: base } })).status, 200);
    await pause(1100); // the burst above: let tokens accrue (2/s)
    // The single parameter: repeated, unknown, empty, overlong or malformed → 400 with a fixed reason; an absent live market → 404 market-not-watched.
    const bad = async (q, reason) => { const r = await raw(port, { path: '/api/desk/snapshot?' + q, headers: { host } }); assert.equal(r.status, 400, q); assert.deepEqual(json(r), { error: 'invalid-query', reason }, q); await pause(520); };
    await bad('market=rithmic%7CCME%3AMNQZ6&market=rithmic%7CCME%3ANQZ6', 'repeated-parameter');
    await bad('x=1', 'unknown-parameter');
    await bad('market=', 'malformed-market');
    await bad('market=' + encodeURIComponent('rithmic|CME:' + 'A'.repeat(41)), 'malformed-market');
    await bad('market=' + encodeURIComponent('rithmic|CME:MNQZ6;DROP'), 'malformed-market');
    const rp = await raw(port, { path: '/api/desk/snapshot?market=' + encodeURIComponent('replay-1|CME:MNQZ6'), headers: { host } }); // well-formed, absent: 404 (a present replay is market-not-live: read-model suite)
    assert.deepEqual([rp.status, json(rp).reason], [404, 'market-not-watched']); await pause(520);
    await bad('market=' + encodeURIComponent('..|..'), 'malformed-market');
    const nf = await raw(port, { path: '/api/desk/snapshot?market=rithmic%7CCME%3AMNQZ6', headers: { host } });
    assert.deepEqual([nf.status, json(nf)], [404, { error: 'market-not-watched', reason: 'market-not-watched', market: 'rithmic|CME:MNQZ6' }]);
    assert.equal(nf.headers['cache-control'], 'no-store');
  } finally { await h.stop(); }
});

test('hub markets: a simulator market is rejected by identity and excluded from discovery; a live-source market without data is a truthful 200; no secrets or raw state; /ws checks unchanged', async () => {
  const h = await scratchHub();
  try {
    const { port, host, base } = h;
    const w = await deskWindow(base);
    assert.equal((await w.call('watch', { id: 'sim|CME:ESZ6' })).ok, true); // starts the simulator in this scratch hub (connectOnWatch)
    assert.equal((await w.call('watch', { id: 'rithmic|CME:MNQZ6', depth: true, mbo: true })).ok, true); // rithmic is not running here: the market waits for it
    await pause(700);
    const sim = await raw(port, { path: '/api/desk/snapshot?market=sim%7CCME%3AESZ6', headers: { host } });
    assert.deepEqual([sim.status, json(sim).reason], [404, 'market-not-live']);
    const disc = json(await raw(port, { headers: { host } }));
    assert.deepEqual([disc.markets.map(m => m.id), disc.excluded.simulators, disc.feeds.sim.state], [['rithmic|CME:MNQZ6'], 1, 'connected']);
    assert.deepEqual([disc.markets[0].subscription.state, disc.markets[0].capabilities.trades, disc.markets[0].tickSize, disc.markets[0].snapshotUrl], ['waiting', 'trades', 0.25, '/api/desk/snapshot?market=rithmic%7CCME%3AMNQZ6']);
    const r = await raw(port, { path: disc.markets[0].snapshotUrl, headers: { host } });
    assert.equal(r.status, 200);
    const b = json(r), text = r.body;
    assert.deepEqual([b.market.id, b.market.symbol, b.mode, b.readOnly, b.feeds.rithmic.state, b.subscription.state, b.freshness.status, b.viewBasis, b.matchesActiveWindow, b.activeWindowReason], ['rithmic|CME:MNQZ6', 'MNQZ6', 'live', true, 'stopped', 'waiting', 'unavailable', 'canonical-live-market', null, 'active-view-not-observed']);
    assert.deepEqual([b.sections.price.state, b.sections.price.reason, b.sections.price.data, b.sections.gex.state, b.sections.gex.reason, b.sections.orderFlow.data.signals, b.sections.book.state], ['unavailable', 'not-subscribed', null, 'unavailable', 'not-cached', [], 'unavailable']);
    assert.deepEqual(Object.keys(b.sections), ['price', 'session', 'bars1m', 'bars5m', 'footprint5m', 'orderFlow', 'book', 'gex']);
    assert.deepEqual([b.analysisPreset.id, b.analysisPreset.bars, b.analysisPreset.session.zone], ['traderbot-live-v1', [60, 300], 'America/Chicago']);
    assert.ok(text.length < 64 * 1024 && !/token|password|secret|credential|C:\\\\|runtime\\\\|\\.exe|"tape":\{|"heat"|"columns"|"orders":\[/i.test(text), 'no secrets, paths, tapes, heat or raw orders: ' + text.slice(0, 200));
    assert.equal(json(await raw(port, { path: '/api/desk/metrics', headers: { host } })).snapshotApi.readOnly, true);
    // The /ws upgrade still refuses a foreign Origin (403) and a wrong Host (404); a native client without Origin is accepted (the window above).
    const upgrade = headers => new Promise(res => { const req = httpRequest({ host: '127.0.0.1', port, path: '/ws', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'AAAAAAAAAAAAAAAAAAAAAA==', ...headers } }); req.on('response', r => { res(r.statusCode); req.destroy(); }); req.on('upgrade', () => { res(101); req.destroy(); }); req.on('error', () => res('error')); req.end(); });
    assert.deepEqual([await upgrade({ host, origin: 'http://evil.example' }), await upgrade({ host: 'localhost:' + port }), await upgrade({ host, origin: base })], [403, 404, 101]);
    w.close();
  } finally { await h.stop(); }
});

test('hub budgets and telemetry: 2/s with a burst of 4 → 429 with Retry-After; successful reads log nothing; counters are in /api/desk/metrics', async () => {
  const h = await scratchHub();
  try {
    const { port, host, base } = h;
    await pause(2100); // a full bucket
    const statuses = []; for (let i = 0; i < 8; i++) statuses.push(await raw(port, { headers: { host } }));
    const limited = statuses.filter(r => r.status === 429);
    assert.ok(statuses.slice(0, 4).every(r => r.status === 200) && limited.length >= 3, 'statuses ' + statuses.map(r => r.status).join(','));
    assert.ok(limited.every(r => /^[1-9]\d*$/.test(r.headers['retry-after']) && json(r).reason === 'rate-limited'));
    const linesBefore = h.stdout().split('\n').length, errBefore = h.stderr().length;
    await pause(2100);
    for (let i = 0; i < 6; i++) { assert.equal((await raw(port, { headers: { host } })).status, 200); await pause(520); }
    await pause(200);
    assert.equal(h.stdout().split('\n').length, linesBefore, 'no log line per successful read');
    assert.equal(h.stderr().length, errBefore, 'nothing on stderr');
    assert.ok(!h.stdout().includes('[snapshot]'), 'no snapshot log lines at all');
    const m = json(await raw(port, { path: '/api/desk/metrics', headers: { host } })).snapshotApi;
    assert.deepEqual([m.readOnly, m.requests >= 14, m.ok >= 10, m.rateLimited >= 3, m.internal, m.handle.samples >= 10, typeof m.handle.p95Ms], [true, true, true, true, 0, true, 'number']);
    assert.ok(m.handle.p95Ms < 200, 'p95 handling ' + m.handle.p95Ms + ' ms');
    // The health label is not the feed state: the route never copies it.
    const health = json(await raw(port, { path: '/api/health', headers: { host } }));
    assert.equal(health.mode, 'offline'); // the legacy label (unchanged here); the snapshot's feeds carry the actual source states
    void base;
  } finally { await h.stop(); }
});

test('plain PowerShell read against the isolated hub (Windows only): Invoke-RestMethod with no headers, tokens or browser context', { skip: process.platform !== 'win32' ? 'PowerShell on Windows only' : false }, async () => {
  const h = await scratchHub();
  try {
    // The pipe carries UTF-8: on the OEM code page PowerShell 5.1 would best-fit the decoded arrows of the text fields to control bytes.
    const run = (url, depth = 3) => new Promise((res, rej) => { const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Invoke-RestMethod '${url}' | ConvertTo-Json -Depth ${depth} -Compress`], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; }); p.on('exit', code => (code === 0 ? res(out) : rej(Error(err || 'exit ' + code)))); });
    const d = JSON.parse(await run(h.base + '/api/desk/snapshot', 4));
    assert.deepEqual([d.schemaVersion, d.readOnly, d.mode, Array.isArray(d.markets)], [1, true, 'live', true]);
    await pause(600);
    const w = await deskWindow(h.base); assert.equal((await w.call('watch', { id: 'rithmic|CME:MNQZ6' })).ok, true); w.close(); await pause(300);
    const m = JSON.parse(await run(h.base + '/api/desk/snapshot?market=rithmic%7CCME%3AMNQZ6', 6));
    assert.deepEqual([m.market.id, m.readOnly, m.freshness.status, m.sections.price.state], ['rithmic|CME:MNQZ6', true, 'unavailable', 'unavailable']);
    // Windows PowerShell 5.1 decodes a body whose charset is not declared as Latin-1: the em dash of the freshness basis then arrives as mojibake. The declared charset keeps it.
    assert.ok(m.freshness.basis.includes('\u2014'), 'PowerShell 5.1 decoded the UTF-8 text fields (charset declared): ' + m.freshness.basis.slice(80, 120));
    await assert.rejects(run(h.base + '/api/desk/snapshot?market=sim%7CCME%3AESZ6'), /404/);
  } finally { await h.stop(); }
});

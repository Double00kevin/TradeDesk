// Hub heartbeat watchdog (perf/start-and-live-budgets; docs/DEFINITIONS.md#hub-watchdog; plan batch 4, "Full trading-day
// coverage": a hung hub was not restarted). The supervisor pings the hub every 5 s over IPC; a hub that said it answers
// pings and has answered nothing for 60 s is ended and restarted like an unexpected exit. A hub that is busy but answers
// (late) is never ended; nor one that is stopping, not yet ready, or does not answer pings at all (an older hub).
// Fake hubs (EventEmitters with send/kill) drive the logic on a hand clock; the last tests run real Node hub scripts:
// one whose event loop blocks for good (ended, restarted, with the notice), one with repeated multi-second stalls (kept).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Supervisor, HEARTBEAT_EVERY_MS, HUNG_AFTER_MS, STOP_FILE, STATE_FILE } from '../scripts/desk/supervisor.mjs';
import { connectSupervisor, readRestartNotice, restartNoticeText } from '../server/desk/supervised.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const T0 = Date.UTC(2026, 9, 1, 13, 0, 0); // in the past: stop files written now are newer than the fake hub start

async function rig() {
  const deskDir = await mkdtemp(join(tmpdir(), 'td-wd-'));
  const lines = [], hubs = [], timers = [];
  let now = T0, pid = 2000;
  const s = new Supervisor({
    repo, deskDir, node: 'node', env: {}, pollMs: 1e9, heartbeatEveryMs: 0, // ticks driven by hand: s.checkHeartbeat()
    now: () => now, log: l => lines.push(l),
    setTimer: (fn, ms) => { const t = { fn, ms, at: now + ms }; timers.push(t); return t; }, clearTimer: t => { if (t) t.cancelled = true; },
    spawn: () => {
      const h = Object.assign(new EventEmitter(), { pid: ++pid, connected: true, sent: [], killed: [] });
      h.send = m => { h.sent.push(m); if (h.autoAnswer) queueMicrotask(() => h.emit('message', { t: 'pong', id: m.id })); };
      h.kill = sig => { h.killed.push(sig); };
      hubs.push(h); return h;
    },
  });
  const api = {
    s, deskDir, lines, hubs, timers,
    advance: ms => { now += ms; }, hub: () => hubs.at(-1),
    ready: (fields = { heartbeat: 1 }, h = api.hub()) => h.emit('message', { t: 'ready', pid: h.pid, ...fields }),
    pong: (h = api.hub()) => h.emit('message', { t: 'pong', id: h.sent.at(-1)?.id }),
    /** Heartbeat ticks every 5 s for `ms`, answering when answer(tickIndex) is true. Returns the tick results. */
    run: (ms, answer = () => false) => { const out = []; for (let i = 0; i * HEARTBEAT_EVERY_MS < ms; i++) { now += HEARTBEAT_EVERY_MS; const r = s.checkHeartbeat(); out.push(r); if (r === 'ping' && answer(i)) api.pong(); } return out; },
    fire: () => { const t = timers.filter(x => !x.cancelled && !x.done).at(-1); assert.ok(t, 'a restart is pending'); t.done = true; now = Math.max(now, t.at); t.fn(); return t.ms; },
    done: () => rm(deskDir, { recursive: true, force: true }),
  };
  return api;
}

test('definitions: a ping every 5 s, a hub silent for 60 s is hung', () => {
  assert.equal(HEARTBEAT_EVERY_MS, 5000); assert.equal(HUNG_AFTER_MS, 60000);
});

test('a hub that stops answering is ended after 60 s without an answer and restarted after 5 s, with the cause logged and passed on', async () => {
  const r = await rig();
  try {
    r.s.start(); r.ready();
    r.hub().emit('message', { t: 'metrics', atMs: T0, heapUsed: 900 * 1048576, rss: 1400 * 1048576, postGcHeap: 700 * 1048576 });
    // Answers for a minute, then nothing.
    assert.ok(r.run(60e3, () => true).every(x => x === 'ping'));
    assert.equal(r.hub().sent.length, 12); assert.deepEqual(Object.keys(r.hub().sent[0]), ['t', 'id', 'atMs']); assert.equal(r.hub().sent[0].t, 'ping');
    const ticks = r.run(60e3);
    assert.equal(ticks.filter(x => x === 'hung').length, 1, ticks.join());
    assert.equal(ticks.at(-1), 'hung', 'ended on the tick that reaches 60 s of silence, not before');
    assert.deepEqual(r.hub().killed, ['SIGKILL']);
    assert.match(r.lines.find(l => l.includes('HAS NOT ANSWERED')), /^\[supervisor\] hub pid 2001 HAS NOT ANSWERED ITS HEARTBEAT for 60 s \(since \d\d:\d\d:\d\d; last answer \d\d:\d\d:\d\d; last hub figures \(\d\d:\d\d:\d\d\): heap 900 MB, RSS 1,400 MB, post-GC heap 700 MB\): its event loop no longer runs; ending it to restart it$/);
    assert.equal(r.s.checkHeartbeat(), 'ending', 'no second kill while the end is under way');
    r.hub().emit('exit', null, 'SIGKILL');
    assert.match(r.lines.find(l => l.includes('ENDED BY THE SUPERVISOR')), /hub pid 2001 ENDED BY THE SUPERVISOR \(no heartbeat answer for 60 s\) at \d\d:\d\d:\d\d: signal SIGKILL after 120 s/);
    assert.equal(r.s.state, 'restarting');
    assert.equal(r.fire(), 5000);
    assert.equal(r.hubs.length, 2);
    const st = JSON.parse(await readFile(join(r.deskDir, STATE_FILE), 'utf8'));
    assert.equal(st.restarts.length, 1); assert.equal(st.restarts[0].cause, 'hung'); assert.equal(st.restarts[0].silentMs, 60000);
    // The new hub is watched from its own 'ready' (silence before it does not count).
    assert.equal(r.s.checkHeartbeat(), 'not-watched');
    r.ready(); assert.equal(r.s.checkHeartbeat(), 'ping');
  } finally { await r.done(); }
});

test('busy but answering is never ended: answers 55 s apart, a multi-second stall each time, for an hour', async () => {
  const r = await rig();
  try {
    r.s.start(); r.ready();
    // An answer only every 11th tick (55 s): the hub is slow, never silent for 60 s.
    const ticks = r.run(3600e3, i => i % 11 === 10);
    assert.ok(!ticks.includes('hung'), 'never ended');
    assert.deepEqual(r.hub().killed, []);
    assert.equal(r.lines.filter(l => /HAS NOT ANSWERED/.test(l)).length, 0);
  } finally { await r.done(); }
});

test('not watched: before ready, a hub that does not answer pings, a stopping hub, a closed channel, a stop file', async () => {
  for (const how of ['before-ready', 'old-hub', 'stopping', 'channel', 'stop-file', 'signalled']) {
    const r = await rig();
    try {
      r.s.start();
      if (how !== 'before-ready') r.ready(how === 'old-hub' ? {} : { heartbeat: 1 });
      if (how === 'stopping') r.hub().emit('message', { t: 'stopping', id: 'abc-12345' });
      if (how === 'channel') r.hub().connected = false;
      if (how === 'stop-file') await writeFile(join(r.deskDir, STOP_FILE), 'stop');
      if (how === 'signalled') r.s.signalled = true;
      const ticks = r.run(10 * 60e3);
      assert.ok(!ticks.includes('hung'), how + ': ' + ticks[0]);
      assert.deepEqual(r.hub().killed, [], how);
      if (how !== 'channel' && how !== 'before-ready' && how !== 'old-hub') assert.equal(r.hub().sent.length, 0, how + ': no pings either');
    } finally { await r.done(); }
  }
});

test('hub side: answers each ping from its event loop and says so in ready; restart notice for a hung hub', async () => {
  const proc = Object.assign(new EventEmitter(), { pid: 77, connected: true, out: [], send(m) { this.out.push(m); }, channel: { unref() {} } });
  const link = connectSupervisor({ proc, metrics: { brief: () => ({ heapUsed: 1 }) }, everyMs: 1e9 });
  link.ready();
  assert.deepEqual(proc.out[0], { t: 'ready', pid: 77, heartbeat: 1 });
  proc.emit('message', { t: 'ping', id: 5, atMs: 1 }); proc.emit('message', { t: 'other' });
  assert.deepEqual(proc.out.filter(m => m.t === 'pong'), [{ t: 'pong', id: 5 }]);
  link.stop();
  const at = new Date(2026, 9, 23, 9, 41, 0).getTime();
  const n = readRestartNotice({ TRADEDESK_RESTART_NOTICE: JSON.stringify({ exitedAtMs: at, code: null, signal: 'SIGKILL', report: null, restarts: 1, cause: 'hung', silentMs: 61000 }) });
  assert.equal(n.text, 'restarted at 09:41 after the hub stopped answering its heartbeat for 61 s (ended by the supervisor)');
  assert.equal(restartNoticeText({ exitedAtMs: at, report: null }), 'restarted after an unexpected exit at 09:41 (report: none written)');
});

/** The real supervisor over a tiny hub script (real Node, real IPC), fast heartbeat; resolves once `until` matches the log. */
async function realRun(hubSource, { until, timeoutMs = 30000, hungAfterMs = 1500, waitMs = 0 }) {
  const deskDir = await mkdtemp(join(tmpdir(), 'td-wd-real-'));
  const script = join(deskDir, 'fake-hub.mjs'); await writeFile(script, hubSource);
  const lines = [];
  const s = new Supervisor({ repo, deskDir, hubScript: script, delays: [100, 100, 100], log: l => lines.push(l), heartbeatEveryMs: 100, hungAfterMs, env: { ...process.env, TRADEDESK_RESTART_NOTICE: '' } });
  s.start();
  const deadline = Date.now() + timeoutMs;
  while ((!until || !lines.some(l => until.test(l))) && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  if (waitMs) await new Promise(r => setTimeout(r, waitMs));
  return { s, deskDir, lines };
}
// A hub that answers pings like server/desk/supervised.mjs and logs its restart notice.
const HUB = "import { connectSupervisor, readRestartNotice } from " + JSON.stringify(new URL('../server/desk/supervised.mjs', import.meta.url).href) + ";"
  + "const link = connectSupervisor({ metrics: { brief: () => ({ heapUsed: 1, rss: 2 }) } }); const n = readRestartNotice(); if (n) console.error('NOTICE ' + n.text);"
  + "setInterval(() => {}, 1000); link.ready();";

test('real Node: a hub whose event loop blocks for good is ended and restarted; the new hub gets the notice', { timeout: 60000 }, async () => {
  const src = HUB + "if (!process.env.TRADEDESK_RESTART_NOTICE) setTimeout(() => { for (;;) {} }, 300);"; // the first hub hangs
  const { s, deskDir, lines } = await realRun(src, { until: /hub started \(pid \d+.*after an unexpected exit/ });
  try {
    assert.ok(lines.some(l => /HAS NOT ANSWERED ITS HEARTBEAT for \d+ s/.test(l)), lines.join('\n'));
    assert.ok(lines.some(l => /ENDED BY THE SUPERVISOR \(no heartbeat answer for \d+ s\).*signal SIGKILL/.test(l)), lines.join('\n'));
    const end = Date.now() + 10000; let err = '';
    while (Date.now() < end && !/NOTICE/.test(err)) { await new Promise(r => setTimeout(r, 100)); err = await readFile(join(deskDir, 'server.err.log'), 'utf8').catch(() => ''); }
    assert.match(err, /NOTICE restarted at \d\d:\d\d after the hub stopped answering its heartbeat for \d+ s \(ended by the supervisor\)/);
  } finally { s.signal('SIGTERM'); await s.done; await rm(deskDir, { recursive: true, force: true }); }
});

test('real Node: a hub with repeated 1.2 s stalls (busy, answering) is kept running', { timeout: 60000 }, async () => {
  const src = HUB + "setInterval(() => { const t = Date.now(); while (Date.now() - t < 1200); }, 300);";
  const { s, deskDir, lines } = await realRun(src, { until: null, timeoutMs: 6000, hungAfterMs: 4000 });
  try {
    assert.equal(s.state, 'running', lines.join('\n'));
    assert.ok(!lines.some(l => /HAS NOT ANSWERED|ENDED BY THE SUPERVISOR|EXITED/.test(l)), lines.join('\n'));
    assert.equal(lines.filter(l => /hub started/.test(l)).length, 1);
  } finally { s.signal('SIGTERM'); await s.done; await rm(deskDir, { recursive: true, force: true }); }
});

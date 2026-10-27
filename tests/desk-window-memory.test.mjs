// Wave 1 (October 27, 2026): a desk window's JS heap reported to the hub once a minute — the October 26 crash report's "bounded,
// measured check of the desk page's memory in Kevin's own window" (Kevin's Chrome held 9.07 GB at the crash; how much was the
// desk page was unknown). Offline: the hub handler is driven through DeskService.clientMessage with a fake connection, the
// browser side with a fake performance / window; no desk, browser or provider is started. Expected values are written by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { windowMemoryText, windowHeapOver, WINDOW_HEAP_BUDGET, WINDOW_MEMORY_EVERY_MS, WINDOW_MEMORY_LOG_MS } from '../src/core/window-memory.mjs';
import { windowReports } from '../server/desk/observability.mjs';
import { DeskService } from '../server/desk/service.mjs';

const MB = 1048576, GB = 1024 * MB, T0 = Date.UTC(2026, 9, 27, 14, 0);

test('wording: used, peak, growth per hour since the connection, the budget, OVER', () => {
  // 482 → 512 MB over 2.5 h: (512 − 482) / 2.5 = +12 MB/h.
  assert.equal(windowMemoryText({ label: 'main', used: 512 * MB, peak: 530 * MB, first: 482 * MB, since: T0 - 2.5 * 3600e3 }, T0), 'window main heap 512 MB (peak 530 MB; +12 MB/h over 2.5 h; budget 1,024 MB)');
  // Under 15 minutes: no growth figure yet; peak defaults to used.
  assert.equal(windowMemoryText({ label: 'main', used: 400 * MB, first: 400 * MB, since: T0 - 10 * 60e3 }, T0), 'window main heap 400 MB (peak 400 MB; budget 1,024 MB)');
  // A child over its 512 MB budget; shrinking since its first report.
  const child = { label: 'child', used: 600 * MB, peak: 700 * MB, first: 650 * MB, since: T0 - 3600e3 };
  assert.equal(windowMemoryText(child, T0), 'window child heap 600 MB (peak 700 MB; -50 MB/h over 1 h; budget 512 MB — OVER)');
  assert.equal(windowHeapOver(child), true); assert.equal(windowHeapOver({ label: 'main', used: 1024 * MB }), false); assert.equal(windowHeapOver({ label: 'main', used: 1024 * MB + 1 }), true);
  assert.equal(windowMemoryText(null), 'window ? heap: no report'); assert.equal(windowMemoryText({ label: 'main' }), 'window main heap: no report');
  assert.deepEqual([WINDOW_HEAP_BUDGET.main, WINDOW_HEAP_BUDGET.child, WINDOW_MEMORY_EVERY_MS, WINDOW_MEMORY_LOG_MS], [GB, 512 * MB, 60_000, 30 * 60_000]);
});

test('hub: a report is kept on the connection, logged once per 30 min, answered only when asked, and bad figures are ignored', async () => {
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  const out = [], client = { send: v => out.push(v), watching: new Set(), stale: new Set() };
  const logged = [], log = console.log; console.log = (...a) => logged.push(a.join(' '));
  try {
    await desk.clientMessage(client, JSON.stringify({ op: 'window-memory', label: 'main', used: 400 * MB, total: 500 * MB, limit: 4 * GB }));
    assert.deepEqual([client.memory.label, client.memory.used, client.memory.total, client.memory.limit, client.memory.peak, client.memory.first], ['main', 400 * MB, 500 * MB, 4 * GB, 400 * MB, 400 * MB]);
    assert.ok(Math.abs(client.memory.since - Date.now()) < 5000 && client.memory.at === client.memory.since);
    assert.deepEqual(out, [], 'fire-and-forget: no reply without a request id');
    assert.deepEqual(logged, ['[desk] window main heap 400 MB (peak 400 MB; budget 1,024 MB)']);
    // A second report: peak keeps the maximum, used follows; not logged again inside 30 minutes; a request id gets a reply.
    await desk.clientMessage(client, JSON.stringify({ op: 'window-memory', rid: 7, label: 'main', used: 450 * MB, total: 500 * MB, limit: 4 * GB }));
    await desk.clientMessage(client, JSON.stringify({ op: 'window-memory', label: 'main', used: 420 * MB, total: 500 * MB, limit: 4 * GB }));
    assert.deepEqual([client.memory.used, client.memory.peak, client.memory.first, logged.length], [420 * MB, 450 * MB, 400 * MB, 1]);
    assert.deepEqual(out, [{ t: 'reply', rid: 7, ok: true }]);
    // 30 minutes later (the log stamp moved back): logged again, with the growth.
    client.memory.loggedAt -= WINDOW_MEMORY_LOG_MS; client.memory.since -= 3600e3;
    await desk.clientMessage(client, JSON.stringify({ op: 'window-memory', label: 'main', used: 430 * MB, total: 500 * MB, limit: 4 * GB }));
    assert.equal(logged.at(-1), '[desk] window main heap 430 MB (peak 450 MB; +30 MB/h over 1 h; budget 1,024 MB)');
    // Bad or absent figures: ignored (the connection keeps its last report); an unknown label reads as main.
    await desk.clientMessage(client, JSON.stringify({ op: 'window-memory', label: 'main', used: 'x' }));
    await desk.clientMessage(client, JSON.stringify({ op: 'window-memory', label: 'main', used: -1 }));
    assert.equal(client.memory.used, 430 * MB);
    const other = { send: () => {}, watching: new Set(), stale: new Set() };
    await desk.clientMessage(other, JSON.stringify({ op: 'window-memory', label: 'popout-3', used: 10 * MB }));
    assert.deepEqual([other.memory.label, other.memory.total, other.memory.limit], ['main', null, null]);
    // The observability report lists the windows with plain fields only; connections without a report (and non-objects) are skipped.
    const reports = windowReports(new Set([1, { watching: new Set() }, client, other]));
    assert.deepEqual(reports.map(r => [r.label, r.used, r.peak]), [['main', 430 * MB, 450 * MB], ['main', 10 * MB, 10 * MB]]);
    assert.deepEqual(Object.keys(reports[0]).sort(), ['at', 'first', 'label', 'limit', 'peak', 'since', 'total', 'used']);
  } finally { console.log = log; }
});

test('browser: performance.memory as plain numbers; reports at once and every minute; nothing where the browser has no figure', async () => {
  const { windowMemory, startWindowMemoryReport } = await import('../src/desk/window-memory.ts');
  assert.deepEqual(windowMemory({ memory: { usedJSHeapSize: 10, totalJSHeapSize: 20, jsHeapSizeLimit: 30 } }), { used: 10, total: 20, limit: 30 });
  assert.equal(windowMemory({}), null); assert.equal(windowMemory({ memory: { usedJSHeapSize: NaN } }), null);
  assert.deepEqual(windowMemory({ memory: { usedJSHeapSize: 5 } }), { used: 5, total: -1, limit: -1 });
  const sent = [], timers = [], win = { setInterval: (fn, ms) => { timers.push({ fn, ms }); return 42; }, clearInterval: id => timers.push({ cleared: id }) };
  const stop = startWindowMemoryReport({ send: v => { sent.push(v); return true; } }, 'main', win, { memory: { usedJSHeapSize: 10, totalJSHeapSize: 20, jsHeapSizeLimit: 30 } });
  assert.deepEqual(sent, [{ op: 'window-memory', label: 'main', used: 10, total: 20, limit: 30 }]);
  assert.deepEqual([timers[0].ms, timers.length], [60_000, 1]);
  timers[0].fn(); assert.equal(sent.length, 2);
  stop(); assert.deepEqual(timers[1], { cleared: 42 });
  const none = []; startWindowMemoryReport({ send: v => { none.push(v); return true; } }, 'main', win, {}); assert.deepEqual(none, []);
});

test('Diagnostics: one "Window heap" row per reported window, bad when over the budget', async () => {
  const { serverRows } = await import('../src/desk/panels/misc-panels.ts');
  const windows = [{ label: 'main', used: 512 * MB, peak: 530 * MB, first: 482 * MB, since: Date.now() - 2.5 * 3600e3 }, { label: 'child', used: 600 * MB, peak: 600 * MB, first: 600 * MB, since: Date.now() }];
  const rows = serverRows({ process: {}, memory: {}, eventLoop: {}, sources: {}, logs: {}, windows }).filter(r => r.label === 'Window heap');
  assert.equal(rows.length, 2);
  assert.match(rows[0].value, /^window main heap 512 MB \(peak 530 MB; \+12 MB\/h over 2\.5 h; budget 1,024 MB\)$/); assert.equal(rows[0].level, 'ok');
  assert.equal(rows[1].value, 'window child heap 600 MB (peak 600 MB; budget 512 MB — OVER)'); assert.equal(rows[1].level, 'bad');
  assert.equal(serverRows({ process: {}, memory: {}, eventLoop: {}, sources: {}, logs: {} }).some(r => r.label === 'Window heap'), false);
});

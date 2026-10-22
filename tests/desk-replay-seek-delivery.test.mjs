// A seek's delivery to a window is not held behind earlier snapshots (fix/seek-delivery, October 22). On the desk, after a
// cold 12-instrument full-day seek, the seeks that followed on the same replay were ready on the hub in 2 s but reached
// the browser 4–6 minutes later: the hub's flush marked every watched market stale whenever the window's socket held more
// than its 32 MB backlog, even markets with nothing to send, so a set of snapshots larger than the backlog together
// re-sent itself without end (some markets starved) and the next seek's snapshots queued behind that loop. The first two
// tests model a window's socket with large snapshots (20 MB each) draining 5 MB per flush, on a paused replay of two
// instruments; both fail with the flush change reverted. The third: a window's large snapshots are built one after
// another, and one whose market a seek replaced is dropped for the new market's (fails with the sendSnapshot change reverted).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { temp, recordLines, deskFor, shutdown, handLines, H13, T0, A, B } from './helpers/replay-fixtures.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { Market } from '../server/desk/market.mjs';
import { largeSnapshot } from '../server/desk/snapshot-text.mjs';

const SNAPSHOT_BYTES = 20 * 1024 * 1024, DRAIN_PER_FLUSH = 5 * 1024 * 1024;

/** A window whose socket buffers what it is sent (a snapshot counts SNAPSHOT_BYTES) and drains DRAIN_PER_FLUSH per flush. */
function slowWindow(desk, ids) {
  let buffered = 0; const snapshots = [];
  const ws = { get bufferedAmount() { return buffered; }, send(text) { const m = JSON.parse(text); if (m.t === 'snapshot') { snapshots.push({ id: m.id, clockUs: m.at?.clockUs ?? null }); buffered += SNAPSHOT_BYTES; } else buffered += text.length; }, close() {}, onmessage: null, onclose: null };
  const c = desk.attach(ws);
  for (const [i, id] of ids.entries()) c.ws.onmessage(JSON.stringify({ op: 'watch', id, rid: i + 1 }));
  const flush = () => { buffered = Math.max(0, buffered - DRAIN_PER_FLUSH); desk.flush(); };
  return { snapshots, flush, flushes: n => { for (let i = 0; i < n; i++) flush(); } };
}

test('seeks that follow a seek are delivered at once: a backlogged window gets each market\'s snapshot once, not again and again', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), handLines());
    const desk = deskFor(runtime), o = await desk.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + 3600e6 });
    await new Promise(r => setTimeout(r, 0)); // the watch replies' snapshots
    const w = slowWindow(desk, o.ids);
    // Settled after the open, nothing more is sent to a window of a paused replay however long it stays backlogged.
    const settled = label => { w.flushes(40); const n = w.snapshots.length; w.flushes(200); assert.equal(w.snapshots.length, n, label + ': no snapshot re-sent while nothing changed (' + (w.snapshots.length - n) + ' more in 200 flushes)'); return n; };
    const opened = settled('open');

    // First seek: every market delivered at its clock, then nothing re-sent.
    const t1 = T0 + 2e6 + 1;
    await desk.controlReplay({ id: o.ids[0], action: 'seek', value: t1 });
    const afterFirst = settled('first seek'), first = w.snapshots.slice(opened, afterFirst);
    for (const id of o.ids) assert.equal(first.filter(x => x.id === id).length, 1, id + ' once after the first seek: ' + JSON.stringify(first));
    assert.ok(first.every(x => x.clockUs === t1));

    // The seek that follows (back into the replayed range): delivered in the next flush, each market once, at its clock.
    const t2 = T0 + 1e6;
    await desk.controlReplay({ id: o.ids[0], action: 'seek', value: t2 });
    let flushes = 0; const at = () => o.ids.every(id => w.snapshots.slice(afterFirst).some(x => x.id === id && x.clockUs === t2));
    while (!at() && flushes < 400) { w.flush(); flushes++; }
    assert.ok(at(), 'every market delivered at the second seek\'s clock');
    assert.ok(flushes <= 2, 'delivered within 2 flushes (took ' + flushes + ')');
    const afterSecond = settled('second seek'), second = w.snapshots.slice(afterFirst, afterSecond);
    for (const id of o.ids) assert.equal(second.filter(x => x.id === id).length, 1, id + ' once after the second seek: ' + JSON.stringify(second));
    await shutdown(desk);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a backlogged window still ends with every market at the replay clock after a step (snapshots wait for the socket, none is lost)', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), handLines());
    const desk = deskFor(runtime), o = await desk.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + 3600e6 });
    await new Promise(r => setTimeout(r, 0));
    const w = slowWindow(desk, o.ids);
    w.flushes(40);
    const before = w.snapshots.length;
    // Step the replay (applies a line) while the socket is backlogged by the seek's snapshots.
    await desk.controlReplay({ id: o.ids[0], action: 'seek', value: T0 + 1e6 });
    w.flush(); // the seek's snapshots: 40 MB buffered
    await desk.controlReplay({ id: o.ids[0], action: 'step', value: { events: 1 } });
    w.flushes(40);
    const last = new Map(); for (const x of w.snapshots.slice(before)) last.set(x.id, x.clockUs);
    const s = desk.replays.get(o.ids[0].split('|')[0]).session;
    for (const id of o.ids) assert.equal(last.get(id), s.clockUs, id + ': the window ends with a snapshot at the replay clock');
    await shutdown(desk);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

/** A market with a 100,000-print tape (a large snapshot: built in pieces). */
function bigMarket(id, key, base) {
  const m = new Market(key); m.source = 'rithmic'; m.id = id;
  for (let i = 0; i < 100_000; i++) m.apply(['T', key, 'U', base + i * 1000, 6000 + (i % 40) * 0.25, 1 + (i % 5), i % 2 ? 'B' : 'S', '', '', '', base + i * 1000 + 10, 0, 0, 0]);
  m.flush();
  return m;
}

test('a window\'s large snapshots are built one after another, and one whose market a seek replaced is dropped for the new market\'s', async () => {
  const d = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  d.snapshotSliceMs = 0; // pieces on any machine speed
  const base = Date.parse('2026-10-20T13:30:00Z') * 1000;
  const x = bigMarket('replay-9|CME:ESZ6', 'CME:ESZ6', base), y = bigMarket('replay-9|CME:NQZ6', 'CME:NQZ6', base + 7);
  assert.ok(largeSnapshot(x) && largeSnapshot(y));
  d.markets.set(x.id, x); d.markets.set(y.id, y);
  const got = []; const c = d.attach({ bufferedAmount: 0, send(text) { const m = JSON.parse(text); if (m.t === 'snapshot') got.push({ id: m.id, n: m.tapeLength, text }); }, close() {}, onmessage: null, onclose: null });
  for (const id of [x.id, y.id]) { c.watching.add(id); let set = d.watchers.get(id); if (!set) d.watchers.set(id, set = new Set()); set.add(c); }
  // Both captured at the same flush; the second is built only once the first is sent.
  d.resnapshot(x); d.resnapshot(y); d.flush();
  assert.equal(c.holding.size, 2);
  let firstSentWhileSecondUnbuilt = null;
  while (d.snapshotsPending()) { await new Promise(r => setImmediate(r)); if (got.length === 1 && firstSentWhileSecondUnbuilt === null) firstSentWhileSecondUnbuilt = c.holding.has(y.id); }
  assert.deepEqual(got.map(g => g.id), [x.id, y.id], 'in the order they were asked for');
  assert.equal(firstSentWhileSecondUnbuilt, true, 'the first is sent before the second is built');
  // A resnapshot of both, then (before the builds run) a seek replaces x's market: x's capture is dropped, the new market's sent.
  got.length = 0;
  d.resnapshot(x); d.resnapshot(y); d.flush();
  const x2 = bigMarket(x.id, 'CME:ESZ6', base + 13); x2.apply(['T', 'CME:ESZ6', 'U', base + 2e11, 6001, 1, 'B', '', '', '', base + 2e11, 0, 0, 0]); x2.flush();
  d.markets.set(x.id, x2); d.resnapshot(x2);
  for (let i = 0; i < 2000 && (d.snapshotsPending() || c.stale.size); i++) { await new Promise(r => setImmediate(r)); d.flush(); }
  const xs = got.filter(g => g.id === x.id);
  assert.equal(xs.length, 1, 'one snapshot of x: the new market\'s');
  assert.equal(xs[0].n, x2.tape.length);
  assert.equal(xs[0].text, JSON.stringify(d.snapshotMessage(x2)));
  assert.equal(got.filter(g => g.id === y.id).length, 1);
});

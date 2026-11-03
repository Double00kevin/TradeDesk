// Server residuals batch (October 22, branch fix/server-residuals): hand-worked expected values for each server-side item
// other batches left (docs/handoff/2026-10-22-server-residuals.md). Offline and synthetic: no provider is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Market, priceGrid } from '../server/desk/market.mjs';
import { serverCalendar, calendarIdentity } from '../server/desk/exchange-calendar.mjs';
import { REPLAY_ENGINE_VERSION, REPLAY_ENGINE_SOURCES } from '../server/desk/keyframes.mjs';
import { GexService, fopCaptureKey } from '../server/desk/gex.mjs';
import { normaliseChain, usEquityDayRow, SchwabHoursProvider } from '../server/desk/schwab.mjs';
import { heatLevelSource, HeatCursor } from '../src/core/heatmap.mjs';
import { projectColumn, readHeatSettings, heatLegend } from '../src/core/heat-view.mjs';
import { packChain, unpackChain, chainContracts, PACK_FIELDS } from '../src/core/gex.mjs';
import { Calendar } from '../src/core/calendar.mjs';
import { tickTable, ticksBetween } from '../src/core/reference.mjs';
import { tapeRows, metaText } from '../src/core/tapeflow.mjs';
import { Tape } from '../src/core/tape.mjs';
import { recordLines, deskWithoutKeyframes, shutdown, temp, trade } from './helpers/replay-fixtures.mjs';
import { DeskService } from '../server/desk/service.mjs';

const { MarketStore } = await import('../src/desk/store.ts');
const utc = (...a) => Date.UTC(...a) * 1000; // µs
const ES = 'CME:ESZ6';

// ---- (2) the exchange calendar on the server ---------------------------------------------------------------------------
test('server calendar: a Thanksgiving print at 18:00 CT stays in the session that opened Wednesday 17:00 CT (no rollover); its exchange volume stays current', () => {
  // CME equity 2026-11-26 is merged into trade date 11-27: trading halts 12:00 CT, reopens 17:00 CT, all of it one session.
  // Hand-worked (CST = UTC−6 after Nov 1): the session opened Wed 11-25 17:00 CT = 23:00 UTC. Weekday table: a new session
  // at Thu 11-26 17:00 CT = 23:00 UTC.
  const m = new Market(ES);
  m.apply(trade(ES, utc(2026, 10, 26, 16), 6000, 1, 'B')); // Thu 10:00 CT
  m.apply(['TV', ES, 1234, utc(2026, 10, 26, 17)]); // exchange volume stamped Thu 11:00 CT
  m.apply(trade(ES, utc(2026, 10, 27, 0), 6001, 2, 'S')); // Thu 18:00 CT, after the holiday reopen
  assert.equal(m.sessionStart, utc(2026, 10, 25, 23));
  assert.equal(m.sessionIndex, 0, 'no rollover inside the merged holiday session');
  assert.equal(m.summary().volume, 3);
  assert.equal(m.stats.exchangeVolume, 1234, 'the provider value of the same (merged) session is current');
  assert.deepEqual(m.stats.notCurrent, []);
  // A normal Wednesday → Thursday boundary still rolls: 11-24 18:00 CT is the session opened 11-24 17:00 CT.
  const n = new Market(ES);
  n.apply(trade(ES, utc(2026, 10, 24, 16), 6000, 1, 'B')); n.apply(trade(ES, utc(2026, 10, 25, 0), 6001, 1, 'B'));
  assert.equal(n.sessionStart, utc(2026, 10, 24, 23)); assert.equal(n.sessionIndex, 1);
});

test('server calendar: alert segment resets follow it (alerts.mjs installs it on its own), and the engine sources include the calendar rules', () => {
  const code = "const s = await import('./src/core/session.mjs'); await import('./server/desk/alerts.mjs'); console.log(s.segmentStart('CME', Date.UTC(2026, 10, 27, 0)) === Date.UTC(2026, 10, 25, 23), s.sessionCalendar() ? s.sessionCalendar().version : null);";
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'true 3', r.stderr);
  assert.ok(REPLAY_ENGINE_SOURCES.includes('server/desk/exchange-calendar.mjs') && REPLAY_ENGINE_SOURCES.includes('src/core/calendar.mjs'));
  assert.ok(REPLAY_ENGINE_VERSION >= 11);
});

test('server calendar identity: version + SHA-256 of the table text in keyframe contexts; a durable checkpoint built under another table (or before) is rebuilt', async () => {
  const text = readFileSync(join(import.meta.dirname, '..', 'data', 'calendar', 'exchange-calendar.v1.json'), 'utf8').replace(/\r\n/g, '\n');
  const sha = createHash('sha256').update(text).digest('hex'), cal = serverCalendar();
  assert.deepEqual(calendarIdentity(0, 1), { version: 3, sha256: sha, live: null });
  const runtime = await temp();
  try {
    const t0 = utc(2026, 9, 6, 13, 10);
    await recordLines(join(runtime, 'live-store'), [[t0, trade(ES, t0, 6000, 1, 'B')], [t0 + 60e6, trade(ES, t0 + 60e6, 6000.25, 2, 'S')]]);
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [ES], fromUs: utc(2026, 9, 6, 13), toUs: utc(2026, 9, 6, 14) }), r = d.replays.get(o.group);
    assert.deepEqual(d.keyframeContextFor(r, ES).calendar, { version: 3, sha256: sha, live: null });
    await d.controlReplay({ id: o.id, action: 'seek', value: t0 + 90e6 });
    await d.writeDurableCheckpoint(r);
    const saved = (await d.savedReplays()).find(x => x.group === o.group);
    assert.ok(await d.readDurableCheckpoint(saved), 'same table: used');
    const real = cal.sha256; cal.sha256 = 'edited';
    try { await assert.rejects(d.readDurableCheckpoint(saved), /exchange calendar changed since the checkpoint was written \(v3 → v3, table text differs\)/); }
    finally { cal.sha256 = real; }
    const { gzipSync, gunzipSync } = await import('node:zlib'), v8 = await import('node:v8'), fs = await import('node:fs/promises');
    const cp = v8.deserialize(gunzipSync(await fs.readFile(d.checkpointPath(o.group)))); delete cp.calendar;
    await fs.writeFile(d.checkpointPath(o.group), gzipSync(v8.serialize(cp)));
    await assert.rejects(d.readDurableCheckpoint(saved), /before the server used the exchange calendar/);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('server calendar: a process that may not read data/ (permission-restricted acceptance hub) runs on the weekday table and says so', () => {
  const root = join(import.meta.dirname, '..');
  const code = "const { serverCalendar, calendarIdentity, calendarText } = await import('./server/desk/exchange-calendar.mjs'); await import('./server/desk/market.mjs'); const s = await import('./src/core/session.mjs'); console.log(JSON.stringify([s.sessionCalendar(), calendarIdentity(0, 1), calendarText()]));";
  const r = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + join(root, 'server'), '--allow-fs-read=' + join(root, 'src'), '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' });
  const [cal, id, text] = JSON.parse(r.stdout.trim() || 'null') ?? [];
  assert.equal(cal, null, r.stderr); assert.deepEqual(id, { version: null, sha256: null, live: null });
  assert.equal(text, 'exchange calendar not loaded (ERR_ACCESS_DENIED): weekday session table only');
});

// ---- (1) heat columns record which levels came from MBP and which from MBO ---------------------------------------------
/** A market with an MBP image (bids 100–102, asks 103–105) and MBO orders beyond it (bid 95, ask 110) plus inside it. */
function bookMarket(mboReady = true) {
  const m = new Market(ES); m.inst = { ...m.inst, tickSize: 1, priceDecimals: 0 };
  m.apply(['QI', ES, 0, 1, [[102, 5, 1, 0], [101, 6, 1, 0], [100, 7, 1, 0]], [[103, 4, 1, 0], [104, 3, 1, 0], [105, 2, 1, 0]]]);
  if (mboReady) {
    for (const [id, side, px, size] of [['a', 'B', 95, 20], ['b', 'B', 101, 9], ['c', 'A', 110, 30]]) m.apply(['D', ES, 'I', side, px, size, id, '1', null, 1, 'I']);
    m.apply(['DE', ES, 0]);
  }
  m.lastTick = 102;
  return m;
}
test('heat source: each column carries the MBP range; levels outside it came from MBO (heatLevelSource); the chart projection can keep one book', () => {
  const m = bookMarket(), col = m.sampleHeat(1000);
  assert.deepEqual(col.m, [100, 105]);
  const levels = new HeatCursor().apply(col);
  // 95 and 110 from MBO (beyond 100…105); 101 is inside the MBP range, so its size is MBP's 6 (not MBO's 9).
  assert.deepEqual([...levels].sort((a, b) => a[0] - b[0]), [[95, [20, 0]], [100, [7, 0]], [101, [6, 0]], [102, [5, 0]], [103, [0, 4]], [104, [0, 3]], [105, [0, 2]], [110, [0, 30]]]);
  assert.deepEqual([95, 100, 105, 110].map(t => heatLevelSource(col, t)), ['mbo', 'mbp', 'mbp', 'mbo']);
  assert.deepEqual(m.coarse.columns.at(-1).m, [100, 105], 'the coarse column records the same range');
  const s = readHeatSettings({ book: 'mbo' }).settings;
  assert.deepEqual(projectColumn(levels, s, col).rows.map(r => r[0]).sort((a, b) => a - b), [95, 110]);
  assert.deepEqual(projectColumn(levels, readHeatSettings({ book: 'mbp' }).settings, col).rows.map(r => r[0]).sort((a, b) => a - b), [100, 101, 102, 103, 104, 105]);
  assert.equal(readHeatSettings({ book: 'nonsense' }).settings.book, 'all');
  assert.ok(heatLegend(s, null, null).some(l => l.startsWith('book: market-by-order levels only')));
  // No MBO in use: no m (every level MBP); a column without m projects as MBP.
  const p = bookMarket(false), c2 = p.sampleHeat(1000);
  assert.equal(c2.m, undefined); assert.equal(heatLevelSource(c2, 95), 'mbp');
  // An MBP side empty: no level counts as MBP.
  assert.equal(heatLevelSource({ m: [null, 105] }, 101), 'mbo');
  // The browser's own coarse columns carry the range of the column that triggered them.
  const st = new MarketStore('sim|' + ES);
  st.snapshot({ inst: m.inst, tape: new Tape(4).encode(), tapeLength: 0, book: { bids: [], asks: [], state: 'ready' }, bbo: {}, stats: {}, mbo: { levels: [], state: 'ready' }, heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 }, history: 'none', sessionStart: 0, signals: [] });
  st.tick({ heat: [col], heatFrom: 0 });
  assert.deepEqual(st.coarse.at(-1).m, [100, 105]);
});

// ---- (7) DOM: price-book updates only after the image; exact rebuild end --------------------------------------------------
test('DOM: level updates before the image are dropped and counted; a feed gap rebuilds both books and ends exactly at the new image', () => {
  const m = new Market(ES); m.inst = { ...m.inst, tickSize: 1, priceDecimals: 0 };
  m.awaitBookImage('subscribe'); // live subscription (DeskService.subscribe)
  m.apply(['Q', ES, 'B', 99, 8, 1, 0, 'S', 'U', 1]); m.apply(['Q', ES, 'A', 101, 3, 1, 0, 'S', 'U', 1]);
  assert.deepEqual([m.book.state, m.book.bids.size, m.counters.droppedBeforeImage], ['empty', 0, 2]);
  m.apply(['QI', ES, 0, 5, [[100, 5, 1, 0]], [[101, 4, 1, 0]]]);
  assert.deepEqual(m.bookRebuilt, { reason: 'subscribe', fromUs: null, toUs: 5, dropped: 2 });
  m.apply(['Q', ES, 'B', 99, 8, 1, 0, 'S', 'U', 6]);
  assert.deepEqual([m.book.state, [...m.book.bids].sort()], ['ready', [[100, 5], [99, 8]].sort()]);
  // MBO: order x 100×5 resting before the gap.
  m.apply(['D', ES, 'I', 'B', 100, 5, 'x', '1', null, 6, 'I']); m.apply(['DE', ES, 0]);
  m.flush();
  m.stats.lastTime = 7;
  m.apply(['GAP', ES, 3, 'output-backpressure']);
  assert.deepEqual([m.book.state, m.mbo.state, m.counters.gaps], ['rebuilding', 'rebuilding', 1]);
  const during = m.flush(); // the state change alone is sent
  assert.deepEqual([during.bookState, during.mboState, during.trades], ['rebuilding', 'rebuilding', null]);
  m.apply(['Q', ES, 'A', 102, 9, 1, 0, 'S', 'U', 8]); // shed-era update: dropped
  // The rebuild image: MBO x now 7, y 101×3 (before this batch the image entries were ignored after a gap); then the MBP image.
  m.apply(['D', ES, 'I', 'B', 100, 7, 'x', '1', null, 9, 'I']); m.apply(['D', ES, 'I', 'B', 101, 3, 'y', '2', null, 9, 'I']); m.apply(['DE', ES, 0]);
  assert.deepEqual([m.mbo.state, m.mbo.bidSize.get(100), m.mbo.bidSize.get(101)], ['ready', 7, 3]);
  // x is the same resting order (same id, price, priority): it keeps its first-seen time 6; its size changed, so updated = 9.
  assert.deepEqual([m.mbo.orders.get('x').born, m.mbo.orders.get('x').updated, m.mbo.orders.get('x').peak, m.mbo.orders.get('y').born], [6, 9, 7, 9]);
  m.apply(['QI', ES, 0, 10, [[100, 6, 1, 0]], [[102, 2, 1, 0]]]);
  assert.deepEqual(m.bookRebuilt, { reason: 'feed gap', fromUs: 7, toUs: 10, dropped: 3 });
  const after = m.flush();
  assert.equal(after.bookState, 'ready'); assert.ok(after.book.some(r => r[1] === 102 && r[2] === 2), 'the ready state comes with the image levels');
  assert.equal(m.flush(), null, 'nothing more to send');
  // The browser: rebuilding from the hub's state, cleared exactly by 'ready'; the 1 Hz gap count no longer sets it afterwards.
  const s = new MarketStore('sim|' + ES);
  s.snapshot({ inst: m.inst, tape: new Tape(4).encode(), tapeLength: 0, book: { bids: [], asks: [], state: 'ready' }, bbo: {}, stats: {}, mbo: { levels: [], state: 'ready' }, heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 }, history: 'none', sessionStart: 0, signals: [] });
  s.noteSourceGaps(0);
  s.tick({ bookState: 'rebuilding', mboState: 'rebuilding' }); assert.equal(s.rebuilding, 'waiting for the new book image');
  s.tick({ book: [[0, 100, 6, 1]], bookState: 'ready', mboState: 'ready' }); assert.equal(s.rebuilding, null);
  s.noteSourceGaps(1); assert.equal(s.rebuilding, null, 'the late 1 Hz count does not reopen a rebuild the hub already ended');
});

test('DOM in replay: a recorded GAP drops the same updates as live until the recorded image', async () => {
  const runtime = await temp();
  try {
    const t0 = utc(2026, 9, 6, 13, 10), lines = [
      [t0, ['QI', ES, 0, t0, [[6000, 5, 1, 0]], [[6000.25, 4, 1, 0]]]], [t0 + 1e6, ['Q', ES, 'B', 5999.75, 8, 1, 0, 'S', 'U', t0 + 1e6]],
      [t0 + 2e6, ['GAP', ES, 2, 'output-backpressure']], [t0 + 3e6, ['Q', ES, 'B', 5999.5, 1, 1, 0, 'S', 'U', t0 + 3e6]],
      [t0 + 4e6, ['QI', ES, 0, t0 + 4e6, [[6000, 2, 1, 0]], [[6000.25, 9, 1, 0]]]], [t0 + 5e6, ['Q', ES, 'A', 6000.5, 3, 1, 0, 'S', 'U', t0 + 5e6]]];
    await recordLines(join(runtime, 'live-store'), lines);
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [ES], fromUs: utc(2026, 9, 6, 13), toUs: utc(2026, 9, 6, 14) });
    await d.controlReplay({ id: o.id, action: 'seek', value: t0 + 3.5e6 });
    const m = d.markets.get(o.id);
    assert.deepEqual([m.book.state, m.counters.droppedBeforeImage, m.book.bids.get(23999)], ['rebuilding', 1, 8]); // 5999.75 = tick 23999 (stale level still shown, greyed)
    await d.controlReplay({ id: o.id, action: 'seek', value: t0 + 6e6 });
    const live = new Market(ES); for (const [, l] of lines) live.apply(l); // the same lines applied to a live market
    assert.deepEqual([m.book.state, [...m.book.bids], [...m.book.asks].sort()], ['ready', [[24000, 2]], [[24001, 9], [24002, 3]]]);
    assert.deepEqual([live.book.state, [...live.book.bids], [...live.book.asks].sort(), live.counters.droppedBeforeImage, live.bookRebuilt], [m.book.state, [...m.book.bids], [...m.book.asks].sort(), m.counters.droppedBeforeImage, m.bookRebuilt]);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- (6) tape: order ids, receive time and condition text reach the browser -------------------------------------------------
test('tape: each print keeps its aggressor/passive order ids, receive time and condition text; flushed, snapshotted, moved by history inserts, kept through checkpoints', () => {
  const m = new Market(ES), t0 = utc(2026, 9, 6, 14);
  m.apply(['T', ES, 'U', t0, 6000, 2, 'B', 'A1', 'P1', '', t0 + 900, 0, 0, 0]);
  m.apply(['TC', ES, 'U', t0 + 1e6, 6000.25, 1, 'S', '', 'P2', 'spread leg', t0 + 1e6 + 700, 0, 0, 0]);
  m.apply(['T', ES, 'U', t0 + 2e6, 6000.5, 1, '', '', '', '', 0, 0, 0, 0]); // nothing supplied: no entry
  assert.deepEqual([...m.tape.meta], [[0, ['A1', 'P1', t0 + 900, '']], [1, ['', 'P2', t0 + 1e6 + 700, 'spread leg']]]);
  const f = m.flush();
  assert.deepEqual(f.meta, [[0, 'A1', 'P1', t0 + 900, ''], [1, '', 'P2', t0 + 1e6 + 700, 'spread leg']]);
  assert.deepEqual(m.snapshot().tapeNotes.meta, [...m.tape.meta]);
  // A back-filled print before them shifts every index by one (history window at tape start).
  m.sawHistoryMarker = true; m.openHistoryWindow(0, 9);
  m.apply(['T', ES, 'H', t0 - 5e6, 5999.75, 4, 'S', '', '', '', t0 - 5e6, 0, 0, 9]); m.mergeHistory(9, 0);
  assert.deepEqual([...m.tape.meta.keys()], [1, 2]); assert.equal(m.tape.meta.get(1)[0], 'A1');
  // Checkpoint copy and restore keep them (metaDigest compares them, as stateDigest compares the rest).
  const back = Market.restore(m.checkpoint().value);
  assert.equal(back.metaDigest(), m.metaDigest()); assert.equal(back.stateDigest(), m.stateDigest());
  // Kept for the most recent prints only.
  const t = new Tape(8); for (let i = 0; i < 5; i++) { t.push(i, 1, 1, 1); t.setMeta(i, 'a' + i, '', i, '', 3); }
  assert.deepEqual([...t.meta.keys()], [2, 3, 4]);
  // The browser: snapshot + tick, tape rows and the detail text.
  const s = new MarketStore('sim|' + ES), snap = m.snapshot();
  s.snapshot({ ...snap, tape: m.tape.encode(0, 2) });
  s.tick({ from: 2, trades: m.tape.encode(2, 4), prevTime: m.tape.time[1], prevTick: m.tape.tick[1], meta: [[3, 'A9', '', t0 + 3e6, '']] });
  assert.deepEqual(s.tape.meta.get(1), ['A1', 'P1', t0 + 900, '']); assert.deepEqual(s.tape.meta.get(3), ['A9', '', t0 + 3e6, '']);
  const { rows } = tapeRows(s.tape, s.tape.length, { group: 'raw', count: 10 });
  assert.deepEqual(rows.find(r => r.first === 2).meta, ['', 'P2', t0 + 1e6 + 700, 'spread leg']);
  assert.equal(metaText(rows.find(r => r.first === 2).meta, us => 'T' + (us - t0)), 'aggressor order — · passive order P2 · received T1000700 · condition "spread leg"');
  assert.equal(metaText(null), 'order ids / receive time: not supplied (or older than the prints kept)');
});

// ---- (8) variable ticks ---------------------------------------------------------------------------------------------------
test('price grid: one increment keeps exactly the smallest tick (fixed-tick digests unchanged); bands get a common grid and go on the instrument for band-aware tick counts', () => {
  assert.deepEqual(priceGrid([[null, '', null, '', 0.25, 2]]), { tick: 0.25, increments: null });
  assert.deepEqual(priceGrid([[0, '>=', 1, '<', 1 / 64, 6], [1, '>=', null, '', 1 / 64, 6]]), { tick: 1 / 64, increments: null }, 'two bands, one increment: not variable');
  // 0.05 below 3.00 and 0.10 above: 0.10 is a multiple of 0.05 → the grid stays 0.05 (the value used before).
  const g = priceGrid([[0, '>=', 3, '<', 0.05, 2], [3, '>=', null, '', 0.1, 2]]);
  assert.equal(g.tick, 0.05); assert.equal(g.increments.length, 2);
  // 0.005 and 1/64 = 0.015625: neither divides the other; gcd on 6 places = 625e-6 (5000 and 15625 millionths).
  assert.equal(priceGrid([[0, '>=', 0.05, '<', 0.005, 3], [0.05, '>=', null, '', 0.015625, 6]]).tick, 0.000625);
  assert.equal(priceGrid([]), null);
  // Market: INC with two increments → inst.increments; tickTable reads them; a fixed-tick INC leaves inst without the key.
  const m = new Market('CME:OZNZ6');
  assert.equal(m.setIncrements([[0, '>=', 3, '<', 0.05, 2], [3, '>=', null, '', 0.1, 2]]), true);
  const bands = tickTable(m.inst);
  assert.equal(bands.length, 2);
  assert.equal(ticksBetween(bands, 2.9, 3.2), 4, '2.90→3.00 two 0.05 ticks, 3.00→3.20 two 0.10 ticks');
  assert.equal(m.tick(3.2), 64, 'engine index on the 0.05 grid');
  const es = new Market(ES), before = es.inst;
  assert.equal(es.setIncrements([[null, '', null, '', 0.25, 2]]), false); assert.equal(es.inst, before, 'unchanged object');
  assert.equal('increments' in es.inst, false);
  m.setReference({ description: 'x', tick: m.inst.tickSize }); assert.equal(m.inst.increments.length, 2, 'reference data keeps the bands');
});

// ---- (3) Schwab /markets live hours in the calendar hook --------------------------------------------------------------------
const nyIso = (date, hh, mm) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), hh + 5, mm)).toISOString(); // EST (UTC−5) dates only
test('Schwab hours → exchange calendar: US equity day rows from /markets, answered for today … +1 year from fetched days only', async () => {
  const hoursOf = (date, isOpen, reg, post) => ({ equity: { EQ: { date, isOpen, name: 'equity', sessions: { ...(reg ? { regular: [reg] } : {}), ...(post ? { post: [post] } : {}) } } } });
  const span = (d, a, b) => [Date.parse(nyIso(d, ...a)), Date.parse(nyIso(d, ...b))];
  // Day after Thanksgiving 2026: regular 09:30–13:00 ET, post to 17:00 ET (hand-worked from NYSE's rule).
  assert.deepEqual(usEquityDayRow(hoursOf('2026-11-27', true, span('2026-11-27', [9, 30], [13, 0]), span('2026-11-27', [13, 0], [17, 0])), '2026-11-27'),
    { basis: 'schwab-markets', verified: true, name: 'Schwab market hours', note: 'GET /markets equity hours for 2026-11-27', status: 'early-close', close: '13:00', postClose: '17:00' });
  assert.equal(usEquityDayRow(hoursOf('2026-12-01', true, span('2026-12-01', [9, 30], [16, 0])), '2026-12-01'), null, 'normal hours');
  assert.equal(usEquityDayRow(hoursOf('2026-12-25', false), '2026-12-25').status, 'closed');
  assert.equal(usEquityDayRow(hoursOf('2026-12-26', false), '2026-12-26'), null, 'a Saturday: the weekend rule');
  assert.equal(usEquityDayRow(hoursOf('2026-12-02', true), '2026-12-03'), undefined, 'another date: no answer');
  // Provider over a stand-in MarketCalendar (no network): unfetched → undefined + queued; fetched → the row; past dates never asked.
  const now = Date.parse('2026-11-20T15:00:00Z'), days = new Map(), asked = [];
  const mc = { now: () => now, inRange: d => d >= '2026-11-20' && d <= '2027-11-20', cached: d => days.get(d) || null, day: async d => { asked.push(d); const v = { date: d, hours: hoursOf(d, true, span(d, [9, 30], [13, 0]), span(d, [13, 0], [17, 0])) }; days.set(d, v); return v; } };
  const changes = [], p = new SchwabHoursProvider(mc, { perMinute: 2, onChange: (d, row) => changes.push([d, row.status]), setTimer: () => {} });
  assert.equal(p.hoursFor('us-equities', '2026-12-31'), undefined, 'inactive');
  p.start();
  assert.equal(p.hoursFor('us-equities', '2026-12-31'), undefined); // queued and fetched in the background
  assert.equal(p.hoursFor('cme-equity', '2026-12-31'), undefined, 'futures groups keep the table');
  p.want('2026-12-30', '2026-12-29');
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(asked, ['2026-12-31', '2026-12-30'], 'at most perMinute requests a minute');
  assert.deepEqual(changes, [['2026-12-31', 'early-close'], ['2026-12-30', 'early-close']]);
  // Installed in a calendar: 2026-12-31 (a normal day in the table) gets Schwab's early close; a past date keeps the table.
  const table = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'data', 'calendar', 'exchange-calendar.v1.json'), 'utf8'));
  const cal = new Calendar(table); cal.now = () => now; cal.setLiveHours(p);
  const day = cal.daySchedule('US', null, '2026-12-31');
  assert.equal(day.status, 'early close'); assert.equal(day.close, Date.parse('2026-12-31T22:00:00Z'), 'post close 17:00 ET');
  assert.deepEqual(day.rth, [Date.parse('2026-12-31T14:30:00Z'), Date.parse('2026-12-31T18:00:00Z')]);
  assert.equal(cal.daySchedule('US', null, '2026-11-19').status, 'normal', 'a past date: the table only');
  assert.equal(cal.near('cme-equity', Date.parse('2026-12-10T12:00:00Z')), false, 'the provider does not cover futures: the cheap test stays');
  p.stop(); assert.equal(p.hoursFor('us-equities', '2026-12-31'), undefined);
});

test('Schwab hours: the desk installs the provider while Schwab is connected and reports what it answered', async () => {
  const runtime = await temp();
  const d = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }), cal = serverCalendar().calendar, hours = d.sources.get('schwab').hours;
  d.useSchwabHours(true); assert.equal(cal.live, hours);
  hours.answers.set('2026-12-31', { status: 'early-close', close: '13:00' });
  assert.deepEqual(d.calendarStatus().live, { source: 'schwab', group: 'us-equities', rows: { '2026-12-31': { status: 'early-close', close: '13:00' } } });
  d.useSchwabHours(false); assert.equal(cal.live, null); assert.equal(d.calendarStatus().live, null);
  // Through the source status, as the hub sees it.
  d.sourceState('schwab', ['S', 'connected', 'login-complete', 'schwab-stream']); assert.equal(cal.live, hours);
  d.sourceState('schwab', ['S', 'stopped', 'operator-stop', 'schwab']); assert.equal(cal.live, null);
  await rm(runtime, { recursive: true, force: true });
});

// ---- (4) chain captures: mark, Schwab's quote time, futures-option chains -----------------------------------------------------
test('chain captures keep the contract mark and Schwab\'s quote time; futures-option chains go into the same store (E28 reads them)', async () => {
  const payload = { symbol: 'SPY', underlyingPrice: 580, underlying: { last: 580.1, quoteTime: 1792600000123 }, callExpDateMap: { '2026-10-23:1': { '580.0': [{ putCall: 'CALL', symbol: 'SPY   261023C00580000', strikePrice: 580, gamma: 0.02, openInterest: 1000, multiplier: 100, markPrice: 2.35, bidPrice: 2.3, askPrice: 2.4, quoteTimeInLong: 1792600000456 }] } }, putExpDateMap: {} };
  const chain = normaliseChain(payload, 'SPY', 1792600001000);
  assert.deepEqual([chain.quoteTime, chain.quoteTimeBasis, chain.contracts[0].mark, chain.contracts[0].quote_time], [1792600000123, 'underlying quoteTime', 2.35, 1792600000456]);
  const packed = packChain({ source: 'schwab', underlying: 'SPY', spot: 580, capturedAt: chain.capturedAt, quoteTime: chain.quoteTime, contracts: chainContracts(chain) });
  assert.ok(PACK_FIELDS.includes('mark') && PACK_FIELDS.includes('quoteTime'));
  const back = unpackChain(JSON.parse(JSON.stringify(packed)));
  assert.deepEqual([back.capturedAt, back.quoteTime, back.contracts[0].mark, back.contracts[0].quoteTime], [1792600001000, 1792600000123, 2.35, 1792600000456]);
  // Without the underlying's time: the newest contract quote time, labelled.
  assert.equal(normaliseChain({ ...payload, underlying: { last: 580.1 } }, 'SPY', 1).quoteTimeBasis, 'newest contract quoteTimeInLong');
  // Futures options: captured at most once a minute per future and source, under their own key; the heatmap of a future
  // without an ETF (CL) reads them with no ratio. Spot 70; call 70 gamma 0.05 OI 100 mult 1000 → +0.05×100×1000×70² = 24,500,000.
  const runtime = await mkdtemp(join(tmpdir(), 'td-fop-'));
  try {
    const service = { runtime, settings: {}, sources: new Map(), sourceStatus: {}, markets: new Map() };
    const gex = new GexService(service), id = 'rithmic|NYMEX:CLZ6', t = Date.parse('2026-10-21T15:00:00Z'); // a past day (the heatmap never reads past now)
    const fop = at => packChain({ source: 'cme', underlying: 'CLZ6', spot: 70, capturedAt: at, standardMultiplier: 1000, underlyingPointValue: 1000, contracts: [{ symbol: 'LOZ6 C7000', expiration: '2026-11-17', settlement: 'P', putCall: 'CALL', strike: 70, multiplier: 1000, gamma: 0.05, iv: 0.3, openInterest: 100, volume: 5, bid: 1.2, ask: 1.3 }] });
    gex.captureFop(id, 'cme', fop(t)); gex.captureFop(id, 'cme', fop(t + 30e3)); gex.captureFop(id, 'cme', fop(t + 61e3));
    gex.captureFop('replay-1|NYMEX:CLZ6', 'cme', fop(t + 200e3)); // replay: never captured
    await new Promise(r => setTimeout(r, 50));
    assert.equal(fopCaptureKey('cme', 'CLZ6'), 'CME-CLZ6');
    assert.deepEqual(await gex.captures.times('CME-CLZ6', '2026-10-21'), [t, t + 61e3]);
    const h = await gex.heatmapFor(id, { from: Date.parse('2026-10-21T14:55:00Z'), until: t + 120e3 });
    assert.equal(h.captureKey, 'CME-CLZ6'); assert.equal(h.fop, 'cme'); assert.equal(h.captures, 2);
    const filled = h.buckets.filter(b => b.capturedAt != null);
    assert.deepEqual(filled.map(b => b.capturedAt), [t + 61e3], 'one 5-minute bucket, its last capture');
    assert.equal(filled[0].ratio, null);
    assert.deepEqual(filled[0].tiles.map(x => [x.strike, x.price, x.value]), [[70, 70, 24500000]]);
    const c = await gex.chainFor(id, t + 30e3);
    assert.equal(c.chain.capturedAt, t); assert.equal(c.ratio, 1); assert.equal(c.captureKey, 'CME-CLZ6');
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- (5) the live option subset is released with the last gamma view --------------------------------------------------------
test('live option subset: released when the last gamma view on its symbol closes; a reopened view re-subscribes from the cached chain', async () => {
  const watched = new Set(), released = [];
  const schwab = { streaming: () => true, watchOptions(ks) { for (const k of ks) watched.add(k); return sub => { for (const k of sub) { watched.delete(k); released.push(k); } }; } };
  const service = { settings: { schwab: { optionStream: { strikes: 1 } } }, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map() };
  // A few days out: today's expiry has expired after 16:00 New York, and the subset skips expired contracts.
  const gex = new GexService(service), now = Date.now(), exp = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(now + 3 * 86400e3));
  const sym = pc => 'SPY   ' + exp.slice(2).replace(/-/g, '') + pc + '00580000';
  const chain = { underlying: 'SPY', spot: 580, contracts: ['C', 'P'].map(pc => ({ symbol: sym(pc), expiration_date: exp, put_call: pc === 'C' ? 'CALL' : 'PUT', strike: 580, multiplier: 100 })) };
  gex.chains.set('SPY', { chain, at: now, selected: { contracts: [] } });
  gex.liveOptions('SPY', { chain, at: now });
  assert.equal(watched.size, 2);
  const a = { send() {} }, b = { send() {} };
  gex.add(a, 'schwab|US:SPY', 'auto'); gex.add(b, 'rithmic|CME:ESZ6', 'auto'); // ES also uses SPY's chain
  gex.remove(a, 'schwab|US:SPY'); assert.equal(watched.size, 2, 'ES still uses SPY');
  gex.remove(b, 'rithmic|CME:ESZ6'); assert.equal(watched.size, 0); assert.equal(gex.live.has('SPY'), false); assert.equal(released.length, 2);
  await gex.chain('SPY'); // a view opens again: the cached chain (younger than chainMaxAge) re-subscribes the subset
  assert.equal(watched.size, 2);
});

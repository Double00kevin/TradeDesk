// acceptance/looks: the looks suite's table and report (scripts/acceptance/checks/looks.mjs), the harness-side numbers it prints
// (regime reading, unfinished-auction levels, Stop Spotter events, confluence members, TPO letters per price) and the TPO letters
// judgement of LOOK-TPO-SPLIT (charts2: what was drawn, not the setting — run-191533).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, looksMarkdown, pickScan, pickNow, sameItem, sessionPick, paceViewLines, confluencePick, freeLinkGroup, linkedCharts, specText, paceSpacing, swingSpacing, priceFitStep, drawingPriceRange, uaFrame, domWindow, framedPhase, scanLocated, phaseOfTimes,
  barsInView, clearSpot, around, uaInFrame, domImportantViews, regimeHoverTargets, regimeTable, stripCellText, framedTimes, framedTimesText, rankText } from '../scripts/acceptance/checks/looks.mjs';
import { tpoLettersDrawn } from '../scripts/acceptance/checks/charts2.mjs';
import { ROWS } from '../scripts/acceptance/matrix.mjs';
import { regimeMinutes, unfinished, confluenceTd, onTradingDate, ReloadReading, WallReading, RollingMedian, bookReadings } from '../scripts/acceptance/lib/expect-studies.mjs';
import { stopSpotterOf, restarts } from '../scripts/acceptance/checks/studies.mjs';
import { tpoProfile, sessionStartUs, zoneTime, tradingPhase } from '../scripts/acceptance/lib/expect.mjs';

const cells = list => new Map(list.map(([t, b, a, u = 0]) => [t, [b, a, u]]));
const bar = (o, h, l, c, x = {}) => ({ start: 0, open: o, high: h, low: l, close: c, volume: 1, buy: 0, sell: 0, trades: 1, cells: new Map(), ...x });

test('looks table: one screenshot name per look, every row a matrix row, the manual step names the screenshot', () => {
  const ids = new Set(), files = new Set(), rowIds = new Set(ROWS.map(r => r[0]));
  for (const l of LOOKS) {
    assert.ok(!ids.has(l.id), 'duplicate look ' + l.id); ids.add(l.id);
    assert.match(l.file, /^looks-[A-Za-z0-9.<>-]+\.png$/); assert.ok(!files.has(l.file)); files.add(l.file);
    assert.ok(l.lookFor.length >= 1 && typeof l.fn === 'function' && l.what);
    for (const r of l.rows) assert.ok(rowIds.has(r), l.id + ': ' + r + ' is not a matrix row');
    const stem = l.file.replace(/<n>-<setting>\.png$/, '').replace(/\.png$/, '');
    for (const r of l.rows) { const row = ROWS.find(x => x[0] === r); if (/^See /.test(row[4])) continue; assert.ok(row[4].includes(stem), r + ': manual step "' + row[4] + '" should name ' + stem); }
  }
  for (const r of ['F07.01', 'F07.04', 'F09.06', 'F13.03', 'E15', 'F13.05', 'F08.07', 'E11', 'E04', 'E08', 'E10', 'E18', 'E20', 'Flow: Stop Spotter', 'Flow: Delta % Highlight', 'Flow: On Candle Stats', 'Flow: Annotations Overlay', 'Flow: Text on Chart', 'DOM: Volume', 'Named: Unfinished Auction Tracker', 'Watchlist and confluence'])
    assert.ok(LOOKS.some(l => l.rows.includes(r)), r + ' has a look');
});

test('looks.md: LOOK entries with screenshot, look-for and numbers; a failed setup says so; container runs are not acceptance', () => {
  const ctx = { label: 'container', day: '2026-10-12', source: 'sim', atUs: zoneTime({ y: 2026, m: 10, d: 12, h: 11, mi: 58 }), primary: 'CME:ESZ6' };
  const md = looksMarkdown(ctx, [{ id: 'LOOK F07.01', rows: ['F07.01'], status: 'LOOK', screenshot: 'screens/looks-F07.01-drawings.png', view: 'v', lookFor: ['a "quote"'], numbers: ['n 1'] },
    { id: 'LOOK E04', rows: ['E04'], status: 'FAIL', error: 'Error: boom\n at x' }]);
  assert.match(md, /NOT ACCEPTANCE/); assert.match(md, /11:58:00 CT/);
  assert.match(md, /## F07\.01 — F07\.01\n\n!\[screens\/looks-F07\.01-drawings\.png\]\(screens\/looks-F07\.01-drawings\.png\)/);
  assert.match(md, /- \*\*Numbers \(harness\):\*\*\n  - n 1/); assert.match(md, /\*\*Status:\*\* LOOK — the PM decides/);
  assert.match(md, /## E04 — E04\n\n\*\*FAIL — the view could not be set up \(no screenshot\):\*\* `Error: boom`/);
  assert.doesNotMatch(md, /Status:\*\* PASS/);
});

test('LOOK-TPO-SPLIT judges the drawn letters: letters set but blocks drawn (rows < 9 px, run-191533) is not letters', () => {
  assert.equal(tpoLettersDrawn({ settings: { display: 'letters' }, shown: 'blocks' }, { tickPx: 4 }), false);
  assert.equal(tpoLettersDrawn({ settings: { display: 'letters' }, shown: 'letters' }, { tickPx: 12 }), true);
  assert.equal(tpoLettersDrawn({ settings: { display: 'blocks' }, shown: 'blocks' }, { tickPx: 12 }), false);
  // The letters the look prints per price: the period indices at each price (A = the first period).
  const H = zoneTime({ y: 2026, m: 10, d: 12, h: 8, mi: 30 }), row = (sec, price) => ({ t: H + sec * 1e6, price, size: 1, side: 1 });
  const p = tpoProfile([row(0, 1), row(30, 1.25), row(601, 1), row(1300, 1)], 0.25, { fromUs: H, periodSec: 600 });
  assert.deepEqual([...p.byTick], [[4, [0, 1, 2]], [5, [0]]]);
});

test('TD Regime reading (DEFINITIONS#td-liquidity-regime validation): Stressed twice → regime Stressed; one Normal minute keeps it', () => {
  const samples = [], bars = [], m0 = Math.floor(zoneTime({ y: 2026, m: 10, d: 12, h: 10, mi: 0 }) / 60e6);
  const minute = (m, depth, upd, range) => { for (let k = 0; k < 60; k++) samples.push({ t: (m * 60e6 + k * 1e6) / 1000, levels: new Map([[100, [depth / 2, 0]], [101, [0, depth / 2]]]), e: upd }); bars.push({ start: m * 60e6, trades: 1, high: 20000 + range, low: 20000 }); };
  for (let i = 0; i < 10; i++) minute(m0 + i, 2000, 400, 6);
  minute(m0 + 10, 900, 1000, 8); minute(m0 + 11, 900, 1000, 8); minute(m0 + 12, 2000, 400, 6);
  const r = regimeMinutes(samples, new Set(), bars, (m0 + 13) * 60e6);
  assert.equal(r.length, 13);
  assert.ok(r.slice(0, 10).every(x => x.cls === 'warming'), 'fewer than 10 earlier minutes: warming up (C8)');
  assert.deepEqual(r.slice(10).map(x => [x.cls, x.regime]), [['Stressed', null], ['Stressed', 'Stressed'], ['Normal', 'Stressed']]);
  assert.equal(r[10].d, 0.45); assert.equal(r[10].u, 2.5); assert.ok(Math.abs(r[10].v - 8 / 6) < 1e-12);
  // A restart (a book image in minute 11) clears the trailing minutes: that minute is "no data", the next ones warm up again.
  const rs = new Set([samples.findIndex(x => x.t * 1000 >= (m0 + 11) * 60e6)]);
  assert.deepEqual(regimeMinutes(samples, rs, bars, (m0 + 13) * 60e6).slice(10).map(x => x.cls), ['Stressed', 'no data', 'warming']);
  // td-regime v2: the restart clears the current regime (none until confirmed again); the last confirmed one stays as history.
  const g = regimeMinutes(samples, new Set([samples.findIndex(x => x.t * 1000 >= (m0 + 12) * 60e6)]), bars, (m0 + 13) * 60e6);
  assert.deepEqual(g.slice(11).map(x => [x.cls, x.regime, x.lastConfirmed]), [['Stressed', 'Stressed', 'Stressed'], ['no data', null, 'Stressed']]);
  // No book samples: range only.
  assert.deepEqual(regimeMinutes([], new Set(), bars, (m0 + 13) * 60e6).slice(10).map(x => x.cls), ['Normal', 'Normal', 'Normal']);
});

test('TD Regime reading: a feed gap — its minutes are "no data", the trailing medians use only the minutes wholly after it (≥ 10, else warming)', () => {
  // ESZ6 2026-10-12 shape (fix/regime-median): no samples from 11:32:30 to 11:34:20 (the next sample restarts, C7). The baseline at
  // 11:48 is 11:35–11:47 (13 ranges, median 3), not 11:34–11:47 (with the partial post-gap minute's 6: 14 ranges, median 3.5).
  const MIN = 60e3, m0 = Math.floor(zoneTime({ y: 2026, m: 10, d: 12, h: 11, mi: 0 }) / 60e6), at = m => (m0 + m) * MIN;
  const ranges = new Map([...Array.from({ length: 33 }, (_, m) => [m, 4]), [34, 6], ...[2, 4, 3, 2, 5, 3, 4, 2, 3, 4, 5, 3, 4].map((r, i) => [35 + i, r]), ...Array.from({ length: 10 }, (_, i) => [48 + i, 5])]);
  const samples = [], bars = [];
  for (let t = at(0); t <= at(58); t += 1000) if (t <= at(32) + 30000 || t >= at(34) + 20000) samples.push({ t, levels: new Map([[100, [1000, 0]], [101, [0, 1000]]]), e: 400 });
  for (const [m, r] of ranges) bars.push({ start: at(m) * 1000, trades: 2, high: 1000 + r, low: 1000 });
  const rs = restarts(samples); assert.deepEqual([...rs].map(i => samples[i].t), [at(34) + 20000]);
  const r = new Map(regimeMinutes(samples, rs, bars, at(58) * 1000).map(x => [Math.round(x.minute / 60e6) - m0, x]));
  assert.equal(r.get(31).cls, 'Normal');
  assert.deepEqual([r.get(32).cls, r.has(33), r.get(34).cls], ['no data', false, 'no data']); // the minute the gap began in and the one revealing it
  for (let m = 35; m <= 44; m++) assert.equal(r.get(m).cls, 'warming', m + ': fewer than 10 minutes after the gap');
  assert.deepEqual([r.get(45).cls, r.get(45).v], ['Active', 5 / 3]); // 11:35–11:44: median 3
  assert.equal(r.get(48).v, 5 / 3); assert.equal(r.get(48).cls, 'Active'); assert.equal(r.get(48).d, 1); assert.equal(r.get(48).u, 1);
  assert.ok(Math.abs(r.get(49).v - 5 / 3.5) < 1e-12); // 11:35–11:48: 14 ranges, the even count's two middle values 3 and 4
  // A stale book (no updates for ≥ 5 s) from 11:20:57: the run's minutes are "no data", the minute before keeps its class.
  const stale = samples.map(x => (x.t > at(20) + 57000 && x.t < at(21) + 9000 ? { ...x, e: 0 } : x)), rs2 = restarts(stale);
  const r2 = new Map(regimeMinutes(stale, rs2, bars, at(30) * 1000).map(x => [Math.round(x.minute / 60e6) - m0, x]));
  assert.deepEqual([r2.get(19).cls, r2.get(20).cls, r2.get(21).cls, r2.get(22).cls], ['Normal', 'Normal', 'no data', 'warming']); // 11:20 was complete before the stale run reached 5 s
});

test('printed levels and events: unfinished extremes with the repairing bar, Stop Spotter events with pools, confluence members', () => {
  const ua = [bar(100, 105, 101, 104, { cells: cells([[105, 3, 2], [101, 1, 0]]) }), bar(104, 106, 103, 105, { cells: cells([[106, 0, 1]]) })];
  assert.deepEqual(unfinished(ua, 1)._levels, [{ kind: 'high', tick: 105, at: 0, repairedAt: 1 }]);
  const t0 = zoneTime({ y: 2026, m: 10, d: 12, h: 10, mi: 0 }), rows = [{ t: t0, tick: 5020 }, { t: t0 + 1e6, tick: 5000 }];
  const sizes = [...Array.from({ length: 18 }, (_, i) => 10 + i), 250, 300], sweeps = sizes.map((s, i) => ({ time: t0 + (2 + i) * 1e6, side: -1, from: 5005, to: 5003, size: s }));
  sweeps.push({ time: t0 + 60e6, side: 1, from: 5019, to: 5022, size: 380 });
  const ev = stopSpotterOf(rows, sweeps, [{ start: t0, high: 5020, low: 5000 }, { start: t0 + 60e6, high: 5022, low: 5019 }], sessionStartUs, {})._events.filter(e => e.qualifies);
  assert.deepEqual(ev.map(e => [e.side, e.from, e.to, e.size, e.pools, e.p95, e.bar]), [[1, 5019, 5022, 380, [5020], 250, 1]]);
  const s0 = sessionStartUs(zoneTime({ y: 2026, m: 10, d: 12, h: 9, mi: 0 })), at = onTradingDate(s0, 8, 30);
  const c = confluenceTd([bar(20000, 20000, 20000, 20000, { start: at, cells: cells([[20000, 1, 1]]) })], sessionStartUs);
  assert.deepEqual(c._members[0].map(m => m.type).sort(), ['dpoc', 'ibHigh', 'ibLow', 'vwap']);
  assert.equal(c._clusters.length, 1); assert.deepEqual([c._clusters[0].price, c._clusters[0].score, c._clusters[0].confirmed], [20000, 4, false]); // every band at the newest bar (looks prints them all)
});

test('RollingMedian: the median of what was added and not removed (odd, even, empty)', () => {
  const m = new RollingMedian(10); assert.equal(m.median(), null);
  for (const v of [5, 1, 9, 3]) m.add(v); assert.equal(m.median(), 4);
  m.add(7); assert.equal(m.median(), 5); m.remove(9); m.remove(1); assert.equal(m.median(), 5);
  for (let i = 0; i < 1000; i++) m.add(2); assert.equal(m.median(), 2);
});

test('TD Reload reading (DEFINITIONS#td-reload validation): removal 110 (consumed 20), reload, removal 100, reload → band at 13.0 s; a book image at 11 s → none', () => {
  const T0 = 1_000_000_000; // ms
  const bidAt = s => s < 0.4 ? 150 : s < 2.0 ? 40 : s < 10.0 ? 120 : s < 13.0 ? 20 : 90;
  const run = imageAt => {
    const samples = [], rs = new Set();
    for (let i = 0; i <= 80; i++) { const s = i * 0.2; samples.push({ t: T0 + Math.round(s * 1000), levels: new Map([[5000, [bidAt(s + 1e-9), 0]], [5001, [0, 30]]]) }); if (imageAt != null && Math.abs(s - imageAt) < 1e-9) rs.add(i); }
    const rows = [{ t: (T0 + 300) * 1000, tick: 5000, size: 20, side: -1 }];
    return bookReadings(samples, rs, rows, { reload: { threshold: 90 } }).reload;
  };
  const r = run(null);
  assert.equal(r.removals, 2); assert.equal(r.reloads, 2);
  assert.deepEqual(r.bands.map(b => [b.side, b.tick, b.from - T0, b.reloads, b.pulled, b.consumed, b.end]), [[0, 5000, 13000, 2, 90 + 100, 20, null]]);
  assert.equal(run(11).bands.length, 0);
  // Through: a print 2 ticks below the bid band ends it at the next sample.
  const rl = new ReloadReading({ threshold: 90 }); const lv = s => new Map([[5000, [bidAt(s + 1e-9), 0]], [5001, [0, 30]]]);
  for (let i = 0; i <= 70; i++) { const s = i * 0.2; if (i === 68) rl.trade((T0 + 13500) * 1000, 4998, 1); rl.sample(T0 + Math.round(s * 1000), lv(s)); }
  assert.deepEqual(rl.result().bands.map(b => [b.end, b.endAt - T0]), [['through', 13600]]);
  // Auto threshold: warming up for 60 s, then max(20, 3 × median of the monitored sizes).
  const ra = new ReloadReading(); for (let i = 0; i <= 61 * 4; i++) ra.sample(T0 + i * 250, new Map([[5000, [40, 0]], [5001, [0, 30]]]));
  assert.equal(ra.result().threshold, 3 * 35);
});

test('TD Wall reading (DEFINITIONS#td-wall validation): confirmed at 10 s, absorbed 160 / 260 not pulled, held when best bid reaches 5004; variant pulled', () => {
  const T0 = 2_000_000_000, book = (w, best = 5003) => { const m = new Map(); for (let k = best; k >= 4994; k--) if (k !== 5000) m.set(k, [40, 0]); m.set(5000, [w, 0]); m.set(best + 1, [0, 40]); return m; };
  const feed = (wl, script, trades = []) => { let j = 0; for (const [s, w, best] of script) { for (; j < trades.length && trades[j][0] <= (T0 + s * 1000) * 1000; j++) wl.trade(trades[j][0], 5000, trades[j][1], -1); wl.sample(T0 + s * 1000, book(w, best)); } return wl.result(); };
  const script = []; for (let s = 0; s <= 30; s++) script.push([s, s < 13 ? 260 : 100, s >= 25 ? 5004 : 5003]);
  const tr = [[(T0 + 11500) * 1000, 90], [(T0 + 12500) * 1000, 70], [(T0 + 20500) * 1000, 50]];
  const r = feed(new WallReading(), script, tr), w = r.walls.find(x => x.state === 'confirmed');
  assert.equal(r.thr[0], 200);
  assert.deepEqual([w.side, w.tick, w.first - T0, w.conf - T0, w.peak, w.traded, w.end, w.endAt - T0], [0, 5000, 0, 10000, 260, 210, 'held', 25000]);
  assert.ok(Math.abs(160 / 260 - 0.615) < 1e-3);
  // Displayed 260 → 100 with 160 traded in that second is not pulled; 260 → 40 with 20 traded is.
  const v = []; for (let s = 0; s <= 14; s++) v.push([s, s < 12 ? 260 : 40, 5003]);
  const p = feed(new WallReading(), v, [[(T0 + 11500) * 1000, 20]]).walls.find(x => x.state === 'confirmed');
  assert.deepEqual([p.end, p.endAt - T0], ['pulled', 12000]);
  // A restart: the confirmed wall ends "gap" (a new candidate starts at the restart's second); a candidate is dropped.
  const g = new WallReading(); for (let s = 0; s <= 12; s++) g.sample(T0 + s * 1000, book(260)); g.sample(T0 + 20000, book(260), true);
  assert.deepEqual(g.result().walls.map(x => [x.state, x.end, x.first - T0]), [['confirmed', 'gap', 0], ['candidate', null, 20000]]);
  const c = new WallReading(); for (let s = 0; s <= 5; s++) c.sample(T0 + s * 1000, book(260)); c.sample(T0 + 9500, book(260), true);
  assert.deepEqual(c.result().walls, []);
});

// ---- session preference of the book / confluence views (review of 2026-10-23: F13.05 framed a wall at 16:16 CT, after the close) ----
const CT = (d, h, mi = 0, s = 0) => zoneTime({ y: 2026, m: 10, d, h, mi, s }); // October 2026: 23 Fri, 24 Sat, 25 Sun
const ms = us => us / 1000;

test('tradingPhase: CME 17:00 → 16:00 CT with 16:00–17:00 closed and RTH 08:30–15:00; grains break and close; Eurex; weekend', () => {
  const ph = (key, us) => tradingPhase(key, us);
  assert.equal(ph('CME:ESZ6', CT(23, 16, 16)), 'closed'); // the reviewed wall: after the 16:00 close
  assert.equal(ph('CME:ESZ6', CT(23, 15, 59, 59)), 'post'); // post-RTH (Globex "Post" 15:00–16:00 CT), still the session
  assert.equal(ph('CME:ESZ6', CT(23, 11, 58)), 'rth');
  assert.equal(ph('CME:ESZ6', CT(23, 8, 29)), 'overnight'); assert.equal(ph('CME:ESZ6', CT(23, 8, 30)), 'rth'); assert.equal(ph('CME:ESZ6', CT(23, 15, 0)), 'post'); assert.equal(ph('CME:ESZ6', CT(23, 14, 59, 59)), 'rth'); assert.equal(ph('CME:ESZ6', CT(23, 15, 2)), 'post');
  assert.equal(ph('CME:NQZ6', CT(22, 16, 59)), 'closed'); assert.equal(ph('CME:NQZ6', CT(22, 17, 0)), 'overnight'); // Thursday's maintenance window, then the reopen
  assert.equal(ph('CME:ESZ6', CT(24, 12, 0)), 'closed'); assert.equal(ph('CME:ESZ6', CT(25, 16, 59)), 'closed'); assert.equal(ph('CME:ESZ6', CT(25, 17, 0)), 'overnight'); // weekend, Sunday open
  assert.equal(ph('CBOT:ZNZ6', CT(23, 16, 30)), 'closed'); assert.equal(ph('NYMEX:CLZ6', CT(23, 14, 0)), 'post'); assert.equal(ph('NYMEX:CLZ6', CT(23, 7, 0)), 'overnight'); assert.equal(ph('NYMEX:CLZ6', CT(23, 9, 0)), 'rth');
  assert.equal(ph('CBOT:ZCZ6', CT(23, 13, 25)), 'closed'); assert.equal(ph('CBOT:ZCZ6', CT(23, 7, 50)), 'closed'); assert.equal(ph('CBOT:ZCZ6', CT(23, 9, 0)), 'rth'); assert.equal(ph('CBOT:ZCZ6', CT(22, 20, 0)), 'overnight');
  assert.equal(ph('CBOT:YMZ6', CT(23, 9, 0)), 'rth'); // CME equity hours
  const berlin = (h, mi = 0) => zoneTime({ y: 2026, m: 10, d: 23, h, mi }, 'Europe/Berlin');
  assert.equal(ph('EUREX:FDAXZ6', berlin(0, 30)), 'closed'); assert.equal(ph('EUREX:FDAXZ6', berlin(8)), 'overnight'); assert.equal(ph('EUREX:FDAXZ6', berlin(10)), 'rth'); assert.equal(ph('EUREX:FDAXZ6', berlin(22, 5)), 'closed'); assert.equal(ph('EUREX:FDAXZ6', berlin(18)), 'post');
  assert.equal(ph('CME:ESZ6', CT(25, 18, 0)), 'overnight'); assert.equal(ph('CME:ESZ6', CT(22, 17, 30)), 'overnight'); // Sunday / weekday evening: before the next RTH
});

test('day-scan picks prefer RTH, then the overnight session; a post-close one only as a stated fallback', () => {
  const wall = (conf, endAt = null, x = {}) => ({ side: 0, tick: 26000, first: conf - 10e3, conf, state: 'confirmed', end: endAt == null ? null : 'held', endAt, peak: 500, traded: 0, ...x });
  const sc = walls => ({ wall: { walls }, reload: { bands: [] } });
  // F13.05 on 2026-10-23: the newest active wall confirmed at 16:16 CT — an RTH one (older) is framed instead.
  const rth = wall(ms(CT(23, 14, 0)), ms(CT(23, 14, 5))), post = wall(ms(CT(23, 16, 16)), null, { tick: 26010 }), night = wall(ms(CT(22, 20, 0)), ms(CT(22, 20, 3)), { tick: 25990 });
  assert.deepEqual(pickScan('wallActive', sc([night, rth, post]), 'CME:ESZ6'), { item: rth, phase: 'rth' });
  assert.deepEqual(pickScan('wallActive', sc([night, post]), 'CME:ESZ6'), { item: night, phase: 'overnight' });
  assert.deepEqual(pickScan('wallActive', sc([post]), 'CME:ESZ6'), { item: post, phase: 'closed' }); // findBook: only after every instrument has none inside hours, stated
  // A wall that starts in hours but runs into the close counts as outside (its end / seek clock is in the maintenance window).
  assert.equal(pickScan('wallActive', sc([wall(ms(CT(23, 15, 59, 55)), ms(CT(23, 16, 0, 30)))]), 'CME:ESZ6').phase, 'closed');
  // 'wall': ended walls preferred within the same phase; an RTH confirmed-active one beats an ended post-close one.
  const endedPost = wall(ms(CT(23, 16, 20)), ms(CT(23, 16, 21)), { tick: 26020 }), activeRth = wall(ms(CT(23, 13, 0)), null, { tick: 26030 }), endedRth = wall(ms(CT(23, 12, 0)), ms(CT(23, 12, 1)), { tick: 26040 });
  assert.equal(pickScan('wall', sc([activeRth, endedPost]), 'CME:ESZ6').item, activeRth);
  assert.equal(pickScan('wall', sc([endedRth, activeRth, endedPost]), 'CME:ESZ6').item, endedRth);
  // Reload: a band whose seek clock (end + 2 min) falls after the close loses to an older RTH band.
  const band = (from, endAt, tick) => ({ side: 1, tick, from, last: endAt, reloads: 2, pulled: 0, consumed: 0, end: 'inactive', endAt });
  const late = band(ms(CT(23, 15, 57)), ms(CT(23, 15, 59)), 1), early = band(ms(CT(23, 10, 0)), ms(CT(23, 10, 2)), 2);
  assert.deepEqual(pickScan('reload', { reload: { bands: [early, late] }, wall: { walls: [] } }, 'CME:ESZ6'), { item: early, phase: 'rth' });
  // At a clock (page columns): RTH preferred too, but no seek-clock condition — the late band alone is inside the session there.
  assert.deepEqual(pickNow('reload', { reload: { bands: [early, late] }, wall: { walls: [] } }, 'CME:ESZ6'), { item: early, phase: 'rth' });
  assert.deepEqual(pickNow('reload', { reload: { bands: [late] }, wall: { walls: [] } }, 'CME:ESZ6'), { item: late, phase: 'post' }); // 15:57–15:59 CT: the post-RTH segment
  assert.equal(pickScan('reload', { reload: { bands: [late] }, wall: { walls: [] } }, 'CME:ESZ6').phase, 'closed');
  assert.equal(sessionPick([], 'CME:ESZ6', () => []), null);
  // The page-column reading at the sought clock: the scan's wall (same side and price, start within 5 s), not merely the newest.
  const f = sc([wall(rth.conf + 3000, null), wall(rth.conf + 60e3, null, { tick: 26100 })]);
  assert.equal(sameItem('wallActive', f, rth).conf, rth.conf + 3000); assert.equal(sameItem('wallActive', sc([wall(rth.conf + 9000)]), rth), null);
});

test('E08 numbers: every expected event on the bars in view, oldest first (no newest-14 cut)', () => {
  const t0 = CT(23, 10, 0), bars = Array.from({ length: 40 }, (_, i) => ({ start: t0 + i * 300e6 })), vis = Array.from({ length: 30 }, (_, i) => i + 5);
  const events = Array.from({ length: 40 }, (_, i) => ({ t: t0 + i * 300e6 + 1e6, kind: i % 3 === 0 ? 'accel' : i % 3 === 1 ? 'slowdown' : 'exhaustion', d: 1, I: 1.5 }));
  const sym = e => e.kind === 'accel' ? (e.d > 0 ? '▲' : '▼') : e.kind === 'slowdown' ? '◇' : '✕';
  const lines = paceViewLines(events, bars, vis, sym);
  assert.equal(lines.length, 1 + 30); assert.match(lines[0], /Bars in view: 10:25 – 12:50 CT \(30 bars\)\..*: 30:$/);
  assert.match(lines[1], /^· ✕ on the 10:25 bar — exhaustion event 10:25:01, I 1\.50$/); assert.match(lines[2], /^· ▲ on the 10:30 bar — accel up event/); assert.match(lines.at(-1), /^· ◇ on the 12:50 bar/);
  assert.deepEqual(paceViewLines([], bars, vis, sym), ['Bars in view: 10:25 – 12:50 CT (30 bars). Expected marks on them (DEFINITIONS td-pace steps 4–6), every one, oldest first: none.']);
});

test('confluence day scan: defaults first, newest bar with a band inside trading hours; a post-close band only as a stated fallback', () => {
  const one = (start, k) => bar(k, k, k, k, { start, cells: cells([[k, 1, 1]]) });
  // Primary: one print after the close (16:10 CT: VWAP = developing POC → a band at tolerance 12 / 2 types only). Other: an IB-window bar (08:45 CT: IB H / L, VWAP, dev POC → a band at the defaults).
  const post = { key: 'CME:ESZ6', bars: [one(CT(22, 16, 10), 26000)] }, ib = { key: 'CME:NQZ6', bars: [one(CT(23, 8, 45), 99000), one(CT(23, 8, 46), 99001)] };
  const r = confluencePick([post, ib], sessionStartUs);
  assert.deepEqual([r.key, r.i, r.phase, r.settings, r.fallback], ['CME:NQZ6', 1, 'rth', 'defaults (tolerance 4, 3 types)', undefined]);
  assert.match(r.log[0], /^CME:ESZ6 whole day, defaults \(tolerance 4, 3 types\): 0 of 1 one-minute bars with a band$/);
  assert.match(r.log[1], /tolerance 12, 2 types: 1 of 1 .* 16:10 CT \(OUTSIDE trading hours\)$/);
  const fb = confluencePick([post], sessionStartUs);
  assert.deepEqual([fb.key, fb.i, fb.phase], ['CME:ESZ6', 0, 'closed']); assert.match(fb.fallback, /^FALLBACK: no confluence band inside trading hours on any instrument/);
  assert.ok(confluencePick([{ key: 'CME:ESZ6', bars: [] }], sessionStartUs).none);
});

// ---- round-3 screenshot review (2026-10-23 replay, 11:58 CT) -------------------------------------------------------------------
test('post-RTH ranks with the overnight session (picks unchanged) and is named so; a scan pick is only where to look', () => {
  // F13.03: page reading ended 14:59:59 [RTH], replay at 15:02 → the framed view is in the post-RTH segment, not "overnight".
  const band = { side: 1, tick: 26000, from: ms(CT(23, 14, 58)), endAt: ms(CT(23, 14, 59, 59)), reloads: 2, pulled: 0, consumed: 137, end: 'through' };
  assert.equal(phaseOfTimes('CME:ESZ6', [band.from, band.endAt]), 'rth');
  assert.equal(framedPhase('reload', 'CME:ESZ6', band, CT(23, 15, 2)), 'post');
  assert.equal(framedPhase('reload', 'CME:ESZ6', band, CT(23, 14, 59, 59)), 'rth');
  const night = { ...band, from: ms(CT(23, 3, 0)), endAt: ms(CT(23, 3, 1)) }, post = { ...band, from: ms(CT(23, 15, 20)), endAt: ms(CT(23, 15, 21)) };
  assert.deepEqual(sessionPick([night, post], 'CME:ESZ6', x => [x.from, x.endAt]), { item: post, phase: 'post' }); // same rank: the newest
  const L = { px: (key, k) => (k * 0.25).toFixed(2) };
  const t = scanLocated(L, 'CME:ESZ6', 'band', { ...band, consumed: 203, endAt: ms(CT(23, 15, 0)) });
  assert.match(t, /^Day scan \(synthetic 250 ms sampling — only locates it; judge the page reading\) located CME:ESZ6 ask band 6500\.00 confirmed 14:58:00 CT \[RTH\]$/);
  assert.doesNotMatch(t, /consumed|ended|203/); // the scan's own counts are not repeated beside the page reading's
  assert.match(scanLocated(L, 'CME:ESZ6', 'wall', { side: 0, tick: 26000, first: ms(CT(23, 15, 1)), conf: null }), /bid wall 6500\.00 first seen 15:01:00 CT \[post-RTH session segment\]$/);
});

test('E18: the look\'s link group holds no other chart of the market, so its 1-minute chart supplies the pools (R12)', () => {
  const P = (kind, link, marketId, spec = null, id = kind + link + marketId) => ({ id, kind, link, marketId, spec });
  // Round 3: a 5-minute ESZ6 chart linked blue came first in the group.
  const ws = [P('chart', 'none', 'm1', { kind: 'time', seconds: 300 }), P('chart', 'blue', 'm1', { kind: 'time', seconds: 300 }, 'old5m'), P('chart', 'red', 'm2', { kind: 'time', seconds: 60 })];
  assert.equal(freeLinkGroup(ws, 'm1'), 'green'); // red and blue are used by some panel
  assert.equal(freeLinkGroup([], 'm1'), 'red');
  const all = ['red', 'green', 'blue', 'yellow', 'purple', 'orange'];
  assert.equal(freeLinkGroup(all.map(g => P('stats', g, 'm9')), 'm1'), 'red'); // every group used, none by a chart of m1
  assert.equal(freeLinkGroup(all.map(g => P('chart', g, 'm1', { kind: 'time', seconds: 60 })), 'm1'), null);
  // linkedCharts mirrors mbo-panel linkedChartSpecs: workspace order, charts of the market in the group.
  const look = [...ws, P('chart', 'green', 'm1', { kind: 'time', seconds: 60 }, 'look1m'), P('mbo', 'green', 'm1')];
  assert.deepEqual(linkedCharts(look, 'green', 'm1').map(p => p.id), ['look1m']);
  assert.deepEqual(linkedCharts([...ws, ...look], 'blue', 'm1').map(p => p.id), ['old5m', 'old5m']);
  assert.deepEqual(linkedCharts(look, 'none', 'm1'), []);
  assert.deepEqual(['1m', '5m', '1h', '30s', '500T', '1000V', '4R'], [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'time', seconds: 3600 }, { kind: 'time', seconds: 30 }, { kind: 'tick', count: 500 }, { kind: 'volume', size: 1000 }, { kind: 'range', ticks: 4 }].map(specText));
});

test('E18: pools follow the bars of the chart that supplies them (a 5-minute swing high is not a 1-minute one)', () => {
  // Swing Points L 2 / R 2: a swing high at the middle bar of five. On 1-minute bars the 10:02 bar's high 110 is a swing; on
  // 5-minute bars (one bar) there is none — the same sweep through 110 is a pool only with the 1-minute chart.
  const t0 = CT(23, 10, 0), mk = (i, h) => bar(100, h, 99, 100, { start: t0 + i * 60e6 });
  const b1 = [mk(0, 101), mk(1, 102), mk(2, 110), mk(3, 102), mk(4, 101), mk(5, 101), mk(6, 101)];
  const rows = [{ t: t0 + 1e6, tick: 100 }, { t: t0 + 6 * 60e6, tick: 100 }]; // (session high 100: not a pool for the sweep)
  const sizes = Array.from({ length: 20 }, (_, i) => ({ time: t0 + 6 * 60e6 + i * 1e6, side: -1, from: 100, to: 99, size: 5 }));
  const sw = { time: t0 + 6 * 60e6 + 30e6, side: 1, from: 109, to: 111, size: 50 };
  const with1 = stopSpotterOf(rows, [...sizes, sw], b1, sessionStartUs, {})._events.filter(e => e.time === sw.time);
  const b5 = [bar(100, 110, 99, 100, { start: t0 }), bar(100, 101, 99, 100, { start: t0 + 300e6 })];
  const with5 = stopSpotterOf(rows, [...sizes, sw], b5, sessionStartUs, {})._events.filter(e => e.time === sw.time);
  assert.deepEqual(with1.map(e => [e.pools, e.qualifies]), [[[110], true]]); // a "swing high" entry with the 1-minute chart
  assert.deepEqual(with5, []); // none with the 5-minute chart's bars
});

test('E08 view: ≥ 40 px per bar, about 25 bars across the plot', () => {
  assert.equal(paceSpacing(800), 40); assert.equal(paceSpacing(1800), 72); assert.equal(paceSpacing(1000), 40);
  assert.ok(Math.floor(1800 / paceSpacing(1800)) === 25 && Math.floor(800 / paceSpacing(800)) === 20);
});

test('E04 view: the completed leg and the newest bar fit at ≤ 14 px, never below the minimum', () => {
  assert.equal(swingSpacing(1400, 60), 14); assert.equal(swingSpacing(1400, 136), 10); assert.equal(swingSpacing(300, 400), 3);
  for (const [w, n] of [[1400, 60], [1400, 136], [900, 200]]) { const s = swingSpacing(w, n); if (s > 3) assert.ok(s * n <= w); }
});

test('fitPrice steps: zoom in on a compressed axis, out for levels above it, then centre — converging on a model of the chart', () => {
  // The chart (chart.ts wheel over the price axis): tickPx × exp(−deltaY / 400), the tick under the pointer kept; ↑ / ↓ a tenth of the plot.
  const run = (top, bottom, lo, hi, H = 600) => {
    let v = { top, bottom, tickPx: H / (top - bottom) }, k = 0;
    for (; k < 60; k++) {
      const s = priceFitStep(v, lo, hi); if (s.done) break;
      if (s.wheel != null) { const a = s.anchor ?? (v.top + v.bottom) / 2, ya = (v.top - a) * v.tickPx, px = v.tickPx * Math.exp(-s.wheel / 400); v = { tickPx: px, top: a + ya / px, bottom: a + ya / px - H / px }; }
      else { const d = (s.key === 'ArrowUp' ? 0.1 : -0.1) * (v.top - v.bottom); v = { ...v, top: v.top + d, bottom: v.bottom + d }; }
    }
    return { v, k };
  };
  // ua-tracker: 400 ticks shown, levels 26000 … 26012 → zoomed in (about 1.4 × 14 ticks).
  let { v, k } = run(26200, 25800, 26000, 26012); assert.ok(k < 60); assert.ok(v.top >= 26013 && v.bottom <= 25999); assert.ok((v.top - v.bottom) / 14 <= 2 && (v.top - v.bottom) / 14 >= 1.25);
  // F07.01: the 261.8 % level far above the plot → zoomed out until every level is in.
  ({ v, k } = run(26050, 26000, 26005, 26140)); assert.ok(k < 60 && v.top >= 26141 && v.bottom <= 26004);
  // Range wholly off the plot (dom-important PDL far below).
  ({ v, k } = run(26050, 26000, 25700, 25720)); assert.ok(k < 60 && v.top >= 25721 && v.bottom <= 25699);
  assert.deepEqual(priceFitStep({ top: 110, bottom: 90, tickPx: 30 }, 96, 104), { done: true }); // 20 ticks for 10: kept
});

test('F07.01: the price range of every drawn level includes the 261.8 % projection, the channel line and the rays at the right edge', () => {
  const want = { hline: [[3, 195]], fib: [[10, 110], [14, 130]], fibext: [[30, 108], [33, 140], [36, 125]], channel: [[24, 156], [28, 173], [26, 190]], ray: [[42, 156], [44, 173]], fan: [[42, 108], [44, 140]], hray: [[1, 104]] };
  const r = drawingPriceRange(want, 47);
  const fe = r.levels.find(x => x[0] === 'fibext 261.8 %'); assert.ok(Math.abs(fe[1] - (125 + 32 * 2.618)) < 1e-9);
  assert.equal(r.hi, Math.ceil(125 + 32 * 2.618)); // 209 > the horizontal line at 195
  assert.equal(r.levels.find(x => x[0] === 'channel C-line at B')[1], 173 + (190 - (156 + 173) / 2));
  assert.equal(r.levels.find(x => x[0] === 'fan 1 at the right edge')[1], 108 + 32 * (47 - 42) / 2);
  assert.equal(r.lo, 104);
});

test('ua-tracker frame: the levels near the bars in view, not an open level far away', () => {
  const bars = Array.from({ length: 10 }, (_, i) => bar(0, 1005 + (i % 3), 1000 - (i % 2), 0));
  const lv = [{ kind: 'high', tick: 1006, at: 6, repairedAt: 8 }, { kind: 'low', tick: 999, at: 7, repairedAt: null }, { kind: 'high', tick: 1100, at: 1, repairedAt: null }, { kind: 'low', tick: 1001, at: 2, repairedAt: 3 }, { kind: 'high', tick: 1009, at: 4, repairedAt: null }];
  const f = uaFrame(lv, bars, [5, 6, 7, 8, 9]);
  assert.deepEqual(f.framed.map(x => x.tick), [1006, 999, 1009]); // 1001 repaired before the view; 1100 open but 93 ticks away
  assert.deepEqual(f.outside.map(x => x.tick), [1100]); assert.deepEqual([f.lo, f.hi, f.barsLo, f.barsHi], [997, 1011, 999, 1007]); // bars 999–1007 and levels 999–1009, ± 2
  assert.deepEqual([uaFrame([lv[2]], bars, [5, 6, 7, 8, 9]).lo, uaFrame([lv[2]], bars, [5, 6, 7, 8, 9]).hi], [997, 1009]); // no level near: the bars alone
  assert.deepEqual(uaFrame(lv, bars, []).framed, []);
});

test('dom-important: the DOM window holding the most levels (ties nearest the last price)', () => {
  assert.deepEqual(domWindow([100, 129, 105, 112, 300], 30, 110), { centre: 115, count: 4, from: 100, to: 129 });
  assert.deepEqual(domWindow([100, 200], 30, 190), { centre: 200, count: 1, from: 200, to: 200 });
  assert.equal(domWindow([], 30), null);
});

// ---- round 7 review (fix/looks-r7) -------------------------------------------------------------------------------------------
test('bars in view: a partly visible first / last bar counts when its centre is inside the plot (candle-stats 11:44, E08 11:34)', () => {
  const xOf = i => -20 + 10 * i; // 10 px per bar: bar 2's centre at the left edge 0, bar 9's at 70 (right edge 72: half of it cut)
  assert.deepEqual(barsInView(10, xOf, 10, 0, 72), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(barsInView(10, xOf, 10, 0, 72, { whole: true }), [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(barsInView(10, i => 1000 + i, 1, 0, 72), []); // nothing in view
});

test('hover spot: the crosshair price tag clear of the last / ask tags, the time tag clear of the labels and the caption', () => {
  assert.deepEqual(around(5, 3, 8), [5, 6, 4, 7, 3, 8]); assert.deepEqual(around(2, 0, 2), [2, 1, 0]);
  const yOf = k => (200 - k) * 4, tags = [100, 116]; // last-price tag at 175, ask tag stacked under it
  const s = clearSpot({ ticks: around(175, 150, 199), yOf, tags, plotH: 200, xs: [[5, 300], [6, 330], [4, 260], [7, 360]], plotW: 400, labelXs: [100, 200, 300] });
  assert.equal(s.tick, 181); assert.equal(s.y, 76); assert.ok(s.clearY); // 175 … 170 are within 24 px of a tag (180: y 80, 20 px): 181 (y 76) is the first clear
  assert.equal(clearSpot({ ticks: around(175, 150, 199), yOf, tags, plotH: 200, gap: 18 }).tick, 180);
  assert.equal(s.bar, 7); assert.ok(s.clearX); // 300 / 330 / 260 overlap the 300 label; 360 does not and its tag ends at 392 ≤ 400
  const crowded = clearSpot({ ticks: [175, 176], yOf, tags, plotH: 200, xs: [[1, 110], [2, 205], [3, 385]], plotW: 400, labelXs: [100, 120, 200] });
  assert.equal(crowded.clearY, false); assert.equal(crowded.tick, 176); // nothing clear: the farthest from the tags
  assert.equal(crowded.clearX, false); assert.equal(crowded.bar, 2); // 110 overlaps two labels, 205 one; 385 runs into the caption
  assert.equal(clearSpot({ ticks: [500], yOf, plotH: 200, xs: [[1, 395]], plotW: 400 }).tick, null); // off the plot; the tag would reach the caption
});

test('ua-tracker: every level inside the plotted price range is on the picture (no cap), only truly off-picture ones outside', () => {
  const touching = Array.from({ length: 25 }, (_, i) => ({ kind: i % 2 ? 'low' : 'high', tick: 995 + i, at: i, repairedAt: null }));
  const { inFrame, outside } = uaInFrame(touching, 997.4, 1015.8); // the plot as drawn: 997.4 … 1015.8 ticks
  assert.equal(inFrame.length, 18); assert.deepEqual([inFrame[0].tick, inFrame.at(-1).tick], [998, 1015]);
  assert.deepEqual(outside.map(x => x.tick), [995, 996, 997, 1016, 1017, 1018, 1019]);
  assert.equal(uaInFrame(touching, 990, 1100).outside.length, 0);
});

test('dom-important: the DOM view holds a prior-session level and a current one, else a second view for the prior levels', () => {
  const lv = [['H', 120], ['L', 100], ['ONH', 118], ['PDH', 160], ['PDL', 90]];
  const one = domImportantViews(lv, 26, 110);
  assert.equal(one.length, 1); assert.deepEqual([one[0].from, one[0].to, one[0].count], [90, 100, 2]); // not 100 … 120 (3 levels, all current)
  assert.match(one[0].why, /prior-session and current/);
  const two = domImportantViews([['H', 120], ['L', 100], ['PDH', 300], ['PDC', 310]], 30, 110);
  assert.equal(two.length, 2); assert.deepEqual([two[0].centre, two[0].count], [110, 2]); assert.deepEqual([two[1].centre, two[1].count], [305, 2]);
  assert.match(two[1].why, /prior-session levels/);
  const none = domImportantViews([['H', 120], ['L', 100]], 30, 110); assert.equal(none.length, 1); assert.match(none[0].why, /no prior-session level/);
  assert.deepEqual(domImportantViews([], 30), []);
  assert.equal(domWindow([100, 120], 30, 110, w => w.includes(500)), null);
});

test('E20: hover targets (provisional, confirmed, warm-up after the gap) and a row for every strip cell', () => {
  const M = 60e3, cells = [[0, 0, 'warming'], [M, 10, 'Thin', 'unconfirmed'], [2 * M, 20, 'Thin', 'current'], [3 * M, 30, 'no data'], [4 * M, 40, 'no data'],
    [5 * M, 50, 'warming'], [6 * M, 60, 'warming'], [7 * M, 70, 'warming'], [8 * M, 80, 'Normal', 'unconfirmed']];
  assert.deepEqual(regimeHoverTargets(cells), { provisional: 8 * M, confirmed: 2 * M, warm: 6 * M });
  assert.deepEqual(regimeHoverTargets(cells.slice(0, 3)), { provisional: M, confirmed: 2 * M, warm: null });
  assert.equal(regimeHoverTargets([[0, 0, 'no data']]).warm, null); // a gap with no warm-up after it
  assert.match(stripCellText(cells[1]), /faint: provisional/); assert.match(stripCellText(cells[2]), /strong: regime Thin current/); assert.match(stripCellText(cells[3]), /hatched/);
  const desk = [{ start: 0, status: 'warming' }, { start: M, status: 'ok', cls: 'Thin', regime: null }, { start: 2 * M, status: 'ok', cls: 'Thin', regime: 'Thin' }, { start: 8 * M, status: 'ok', cls: 'Normal', regime: null }];
  const harness = [{ minute: M * 1000, cls: 'Normal', regime: null }, { minute: 2 * M * 1000, cls: 'Thin', regime: 'Thin' }, { minute: 8 * M * 1000, cls: 'Normal', regime: null }];
  const t = regimeTable(cells, desk, harness, M);
  assert.equal(t.length, cells.length); assert.deepEqual(t.map(x => x.minute), cells.map(c => c[0])); // every strip minute, gap and warm-up included
  assert.equal(t[0].covered, false); // before the harness's first heat sample: not re-derived
  assert.deepEqual(t.filter(x => x.differ).map(x => x.minute), [M]); // Thin vs Normal
  assert.equal(t[3].desk, null); assert.equal(t[3].covered, false); // no desk minute, no harness minute
  assert.deepEqual(regimeTable(null, desk, harness, M).map(x => x.minute), [0, M, 2 * M, 8 * M]); // strip not read: the desk's minutes
  // The harness's first covered minute cannot confirm a regime yet: only its class is compared.
  const first = regimeTable([[M, 10, 'Thin', 'current']], [{ start: M, status: 'ok', cls: 'Thin', regime: 'Thin' }], [{ minute: M * 1000, cls: 'Thin', regime: null }], M);
  assert.deepEqual([first[0].covered, first[0].regimeCompared, first[0].differ], [true, false, false]);
});

test('E20: the harness reads the minute that the data clock has completed (11:57 at 11:58:00)', () => {
  const at = CT(23, 11, 58), min = m => CT(23, 11, m);
  const samples = []; for (let t = ms(min(20)); t < ms(at); t += 1000) samples.push({ t, levels: new Map([[100, [50, 0]], [101, [0, 50]]]), e: 2 });
  const bars = Array.from({ length: 38 }, (_, i) => ({ ...bar(100, 102, 100, 101), start: min(20 + i) }));
  const rows = regimeMinutes(samples, new Set(), bars, at);
  assert.equal(ms(rows.at(-1).minute), ms(min(57)));
  assert.equal(ms(regimeMinutes(samples, new Set(), bars, at - 1).at(-1).minute), ms(min(56))); // the last print's time (11:57:59.x) would leave 11:57 out
});

test('F13.03: each framed time with its own phase — an RTH band seen at a post-RTH seek clock', () => {
  const band = { side: 1, tick: 26000, from: ms(CT(23, 14, 59, 58)), endAt: ms(CT(23, 14, 59, 59)), reloads: 2, end: 'through' };
  const items = framedTimes('reload', 'CME:ESZ6', band, CT(23, 15, 2));
  assert.deepEqual(items.map(x => [x.what, x.phase]), [['start', 'rth'], ['end', 'rth'], ['replay clock', 'post']]);
  assert.equal(framedTimesText(items), 'start 14:59:58 CT (RTH), end 14:59:59 CT (RTH), replay clock 15:02:00 CT (post-RTH session segment)');
  assert.deepEqual(framedTimes('wall', 'CME:ESZ6', { first: ms(CT(23, 10)), conf: null, endAt: null }, null).map(x => x.what), ['start']); // a candidate: first seen; no end
  assert.match(rankText('post', true), /^ranked post-RTH session segment: the latest of its start, end and seek clock lies there/);
  assert.match(rankText('rth', false), /start and end all inside regular trading hours/);
});

test('E10: a second view for a wall that ended held or broken (pulled / active ones are not it)', () => {
  const wall = (conf, end, tick) => ({ side: 0, tick, first: conf - 10e3, conf, state: 'confirmed', end, endAt: end ? conf + 5e3 : null });
  const pulled = wall(ms(CT(23, 11, 0)), 'pulled', 1), held = wall(ms(CT(23, 10, 0)), 'held', 2), broken = wall(ms(CT(23, 9, 0)), 'broken', 3), active = wall(ms(CT(23, 11, 30)), null, 4);
  const f = walls => ({ wall: { walls }, reload: { bands: [] } });
  assert.equal(pickNow('wall', f([broken, held, pulled]), 'CME:ESZ6').item, pulled); // the first screenshot: newest ended
  assert.equal(pickNow('wallHeldBroken', f([broken, held, pulled, active]), 'CME:ESZ6').item, held);
  assert.equal(pickScan('wallHeldBroken', f([broken, pulled]), 'CME:ESZ6').item, broken);
  assert.equal(pickScan('wallHeldBroken', f([pulled, active]), 'CME:ESZ6'), null);
});

// ---- looks round 8 review, open item 2: E10's held band style — a search for a wall that ended held --------------------------
test('pickNow / pickScan "wallHeld": only a confirmed wall that ended held, by session preference; none when the day has none', () => {
  const wall = (conf, endAt, end, x = {}) => ({ side: 0, tick: 26000, first: conf - 10e3, conf, state: 'confirmed', end, endAt, peak: 500, traded: 0, ...x });
  const sc = walls => ({ wall: { walls }, reload: { bands: [] } });
  const heldRth = wall(ms(CT(23, 12, 0)), ms(CT(23, 12, 1)), 'held'), brokenRth = wall(ms(CT(23, 13, 0)), ms(CT(23, 13, 1)), 'broken', { tick: 26010 });
  const heldNight = wall(ms(CT(22, 20, 0)), ms(CT(22, 20, 3)), 'held', { tick: 25990 }), heldPost = wall(ms(CT(23, 16, 20)), ms(CT(23, 16, 21)), 'held', { tick: 26020 });
  const pulled = wall(ms(CT(23, 14, 0)), ms(CT(23, 14, 1)), 'pulled', { tick: 26030 }), candidate = { ...wall(ms(CT(23, 14, 30)), ms(CT(23, 14, 31)), 'held', { tick: 26040 }), state: 'candidate' };
  // The newest held wall inside RTH wins over an older one; broken / pulled / candidate ones never qualify.
  assert.deepEqual(pickScan('wallHeld', sc([heldNight, heldRth, brokenRth, pulled, candidate, heldPost]), 'CME:ESZ6'), { item: heldRth, phase: 'rth' });
  assert.deepEqual(pickNow('wallHeld', sc([heldNight, heldRth, brokenRth, pulled, candidate, heldPost]), 'CME:ESZ6'), { item: heldRth, phase: 'rth' });
  // No RTH one: the overnight one, then (stated fallback, findBook) the post-close one.
  assert.deepEqual(pickScan('wallHeld', sc([heldNight, brokenRth, heldPost]), 'CME:ESZ6'), { item: heldNight, phase: 'overnight' });
  assert.deepEqual(pickScan('wallHeld', sc([brokenRth, heldPost]), 'CME:ESZ6'), { item: heldPost, phase: 'closed' });
  // Only broken / pulled walls on the day: nothing — wallLook then states that no held wall exists.
  assert.equal(pickScan('wallHeld', sc([brokenRth, pulled]), 'CME:ESZ6'), null);
  assert.equal(pickNow('wallHeld', sc([brokenRth, pulled, candidate]), 'CME:ESZ6'), null);
  // 'wallHeldBroken' (the second screenshot) still takes either; 'wallHeld' is the narrower search.
  assert.equal(pickScan('wallHeldBroken', sc([brokenRth, pulled]), 'CME:ESZ6').item, brokenRth);
});

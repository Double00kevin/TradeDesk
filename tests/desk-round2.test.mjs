// Round 2 fixes (2026-10-11), checked against hand-worked values: per-instrument drawings,
// linked crosshair broadcast, COT unknown on bars without ticks, session-anchored HTF boxes,
// study settings validation, inside spread sampling, fired-alert history reload and
// date-only option expiries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { Tape } from '../src/core/tape.mjs';
import { Market } from '../server/desk/market.mjs';
import { AlertEngine, readLogTail } from '../server/desk/alerts.mjs';
import { parseExpiry, daysBetween } from '../server/desk/gex.mjs';
import { sessionStart } from '../src/core/session.mjs';
const { swapDrawings } = await import('../src/desk/chart/types.ts');
const { STUDY_DEFS, studySettings, studyFormValues, addStudy } = await import('../src/desk/chart/study-defs.ts');
const { barStats, higherTimeframe, sessionBucket } = await import('../src/desk/studies.ts');
const { Bar } = await import('../src/desk/bars.ts');
const { DeskContext } = await import('../src/desk/context.ts');

const us = iso => Date.parse(iso) * 1000;
const line = id => ({ id, type: 'hline', points: [{ time: 0, tick: 1 }], color: '#fff', width: 1, dash: 0 });

test('drawings stay with their instrument when a chart switches symbols', () => {
  const byMarket = {};
  // Chart shows NQ with two lines; switching to ES stores them under NQ and shows ES's (none yet).
  let shown = swapDrawings(byMarket, [line('a'), line('b')], 'CME:NQZ6', 'CME:ESZ6');
  assert.deepEqual(shown, []); assert.deepEqual(Object.keys(byMarket), ['CME:NQZ6']);
  // Draw one ES line, switch back: NQ's two return, ES's one is stored.
  shown = swapDrawings(byMarket, [line('c')], 'CME:ESZ6', 'CME:NQZ6');
  assert.deepEqual(shown.map(d => d.id), ['a', 'b']); assert.deepEqual(byMarket['CME:ESZ6'].map(d => d.id), ['c']); assert.equal(byMarket['CME:NQZ6'], undefined);
  // Same instrument (e.g. a re-link to the same symbol): nothing moves. Empty lists are not stored.
  assert.equal(swapDrawings(byMarket, shown, 'CME:NQZ6', 'CME:NQZ6'), shown);
  swapDrawings(byMarket, [], 'CME:NQZ6', null); assert.equal('CME:NQZ6' in byMarket, false);
});

test('linked crosshair: time reaches the other charts of the same link group only', () => {
  const ctx = new DeskContext({}, {});
  const got = { a: [], b: [], c: [] }, a = t => got.a.push(t), b = t => got.b.push(t), c = t => got.c.push(t);
  ctx.joinCrosshair('green', a); const offB = ctx.joinCrosshair('green', b); ctx.joinCrosshair('red', c);
  ctx.setCrosshair('green', 123, a);            // chart a hovers: b sees it, a (the sender) and red's c do not
  assert.deepEqual(got, { a: [], b: [123], c: [] });
  ctx.setCrosshair('green', null, a);           // a's cursor leaves
  assert.deepEqual(got.b, [123, null]);
  offB(); ctx.setCrosshair('green', 5, a); assert.deepEqual(got.b, [123, null]);
  ctx.joinCrosshair('none', c); ctx.setCrosshair('none', 9); assert.deepEqual(got.c, []); // 'none' never links
});

test('stats: close-of-trade is unknown (null) for a bar without tick data, computed with ticks', () => {
  const history = new Bar(); history.add(1, 100, 5, 1); history.add(2, 102, 3, -1); history.first = -1; // minute history: no tape
  const st = barStats(history);
  assert.deepEqual([st.cotHigh, st.cotLow, st.volume, st.delta], [null, null, 8, 2]);
  // With ticks: prints 100 (+5 buy), 102 (−3 sell), 101 (+4 buy). High 102 first made at print 2:
  // COT high = −3 + 4 = 1. Low 100 made at print 1: COT low = 5 − 3 + 4 = 6.
  const t = new Tape(4); t.push(1, 100, 5, 1); t.push(2, 102, 3, -1); t.push(3, 101, 4, 1);
  const bar = new Bar(); for (let i = 0; i < 3; i++) bar.add(t.time[i], t.tick[i], t.size[i], t.side[i]); bar.first = 0; bar.last = 2;
  const s2 = barStats(bar, t); assert.deepEqual([s2.cotHigh, s2.cotLow], [1, 6]);
});

test('higher-timeframe boxes are anchored to the session open, not UTC', () => {
  const sessionOfMs = t => sessionStart('CME', t / 1000);
  // CME session opens 17:00 CDT = 22:00Z (Wed 2026-10-07). 4-hour boxes: 22:00Z, 02:00Z, 06:00Z …
  assert.equal(sessionBucket(us('2026-10-07T23:30:00Z'), 14400, sessionOfMs), us('2026-10-07T22:00:00Z'));
  assert.equal(sessionBucket(us('2026-10-08T02:00:00Z'), 14400, sessionOfMs), us('2026-10-08T02:00:00Z'));
  assert.equal(sessionBucket(us('2026-10-08T05:59:00Z'), 14400, sessionOfMs), us('2026-10-08T02:00:00Z'));
  // UTC anchoring would have put 23:30Z in a 20:00Z box that straddles the 16:00–17:00 CT break.
  // A bar from the previous session (20:30Z = 15:30 CT) never shares a box with the new session.
  assert.equal(sessionBucket(us('2026-10-07T20:30:00Z'), 14400, sessionOfMs), us('2026-10-07T18:00:00Z'));
  // 'Trading session (day)': one box per session.
  assert.equal(sessionBucket(us('2026-10-08T15:00:00Z'), 86400, sessionOfMs), us('2026-10-07T22:00:00Z'));
  const mk = (iso, o, h, l, c) => { const b = new Bar(); b.start = us(iso); b.add(us(iso), o, 1, 1); b.add(us(iso), h, 1, 1); b.add(us(iso), l, 1, -1); b.add(us(iso), c, 1, -1); return b; };
  const bars = [mk('2026-10-07T20:30:00Z', 10, 12, 9, 11), mk('2026-10-07T22:00:00Z', 11, 14, 10, 13), mk('2026-10-08T01:00:00Z', 13, 15, 12, 12), mk('2026-10-08T02:00:00Z', 12, 13, 8, 9)];
  const boxes = higherTimeframe(bars, 14400, t => sessionBucket(t, 14400, sessionOfMs));
  assert.deepEqual(boxes.map(x => [x.first, x.last, x.open, x.high, x.low, x.close]), [[0, 0, 10, 12, 9, 11], [1, 2, 11, 15, 10, 12], [3, 3, 12, 13, 8, 9]]);
});

test('study settings: clamped, defaulted and validated; several EMAs allowed, one VWAP', () => {
  assert.deepEqual(studySettings('ema', { length: 0, color: '#29b6f6' }), { length: 1, color: '#29b6f6' });
  assert.deepEqual(studySettings('ema', { length: 5000, color: 'red' }), { length: 1000, color: '' }); // unknown color → theme default
  assert.deepEqual(studySettings('sma', { length: '', color: '' }), { length: 50, color: '' });       // blank → documented default
  assert.deepEqual(studySettings('ema', { length: 20.6, color: '' }), { length: 21, color: '' });
  assert.deepEqual(studySettings('vwap', { band1: 2, band2: 0, showBands: true }), { bands: [2], showBands: true });
  assert.deepEqual(studySettings('vwap', { band1: 3, band2: 1, showBands: false }), { bands: [1, 3], showBands: false });
  assert.deepEqual(studyFormValues('vwap', { bands: [1, 2] }), { band1: 1, band2: 2, showBands: true });
  assert.deepEqual(studySettings('htf', { seconds: '14400' }), { seconds: 14400, mode: 'boxes', limit: 0, extendPrior: false }); // step 4 added the HTF mode / limit / prior fields (their defaults)
  assert.deepEqual(studySettings('htf', { seconds: '999' }), { seconds: 3600, mode: 'boxes', limit: 0, extendPrior: false });
  let studies = addStudy([], 'ema', 'e1'); studies = addStudy(studies, 'ema', 'e2'); studies = addStudy(studies, 'vwap', 'v1'); studies = addStudy(studies, 'vwap', 'v2');
  assert.deepEqual(studies.map(s => [s.id, s.type]), [['e1', 'ema'], ['e2', 'ema'], ['v1', 'vwap']]);
  assert.deepEqual(studies[0].settings, STUDY_DEFS.ema.defaults);
});

test('inside spread is sampled with each heat column; unknown when a side is missing', () => {
  const m = new Market('CME:ESZ6');
  m.apply(['QI', 0, 0, 0, [[6500, 10, 2], [6499.75, 5, 1]], [[6500.50, 7, 1]]]);
  m.apply(['T', 0, '', us('2026-10-07T14:00:00Z'), 6500.25, 1, 'B', '', '', '', 0]);
  let col = m.sampleHeat(1000);
  assert.equal(col.s, 2); // best ask 6500.50 − best bid 6500.00 = 0.50 = 2 ticks
  m.apply(['BB', 0, 'B', 6500.25, 4, 0, 0, 0, 'U']); m.apply(['BB', 0, 'A', 6500.50, 4, 0, 0, 0, 'U']);
  col = m.sampleHeat(1300); assert.equal(col.s, 1); // BBO wins over the book image
  m.apply(['BB', 0, 'A', null]); m.book.asks.clear();
  col = m.sampleHeat(1600); assert.equal(col.s, null);
});

test('fired alerts: history is reloaded from the log after a restart (last 300; damaged lines skipped)', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-alerts-')); await mkdir(join(runtime, 'desk'), { recursive: true });
  const ev = i => JSON.stringify({ id: 'e' + i, rule: 'r1', kind: 'price', market: 'sim|CME:ESZ6', time: i, firedAt: i, tick: 1, price: '1', message: 'm' + i, note: '' });
  const lines = []; for (let i = 0; i < 305; i++) lines.push(ev(i)); lines.splice(100, 0, '{"broken'); lines.push('');
  await writeFile(join(runtime, 'desk', 'alerts-log.ndjson'), lines.join('\n'));
  const engine = new AlertEngine(runtime); await engine.load();
  assert.equal(engine.log.length, 300); assert.equal(engine.log[0].id, 'e5'); assert.equal(engine.log[299].id, 'e304');
  assert.deepEqual(await readLogTail(join(runtime, 'none.ndjson')), []); // no log yet
  // Only the tail is read: with a small window the first, cut line is dropped, not mis-parsed.
  const tail = await readLogTail(join(runtime, 'desk', 'alerts-log.ndjson'), 300, 1000);
  assert.ok(tail.length > 0 && tail.every(e => e.id && e.rule)); assert.equal(tail[tail.length - 1].id, 'e304');
});

test('option expiry: a date-only expiration stays date-only for days-to-expiry; the model time is a stated assumption', () => {
  const d = parseExpiry('20261016');
  assert.deepEqual([d.date, d.timeKnown, d.ms], ['2026-10-16', false, Date.parse('2026-10-16T20:00:00Z')]); // 15:00 CDT, labelled as assumed
  const t = parseExpiry('20261016', '15:15:00');
  assert.deepEqual([t.timeKnown, t.ms], [true, Date.parse('2026-10-16T20:15:00Z')]);
  assert.equal(parseExpiry('20261340'), null);
  // Days to expiry count dates: Sunday 2026-10-11 → Friday 2026-10-16 = 5, whatever the hour.
  assert.deepEqual([daysBetween('2026-10-11', '2026-10-16'), daysBetween('2026-10-16', '2026-10-16')], [5, 0]);
});

test('coarse heat history is causal: a batch of fine columns never leaks later samples into earlier coarse columns', async () => {
  // GPT's reproduction: one batch with (time ms, spread ticks, book speed) = (1000,1,10), (3000,2,20), (5000,9,90).
  const { MarketStore } = await import('../src/desk/store.ts');
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const m = new Market('CME:ESZ6'), s = new MarketStore('sim|CME:ESZ6'); s.snapshot(m.snapshot());
  const col = (t, k, sp, e) => ({ t, k, r: k ? [100, 5, 0] : [], e, s: sp });
  s.tick({ from: 0, heatFrom: 0, heat: [col(1000, 1, 1, 10), col(3000, 0, 2, 20), col(5000, 0, 9, 90)] });
  assert.deepEqual(s.fine.map(c => c.s), [1, 2, 9]);
  assert.deepEqual(s.coarse.map(c => [c.t, c.s, c.e]), [[1000, 1, 10], [3000, 2, 20], [5000, 9, 90]]); // was [9,9,9]
  // The chart's per-bar mean over the coarse history (viewport older than the fine window): bars at 0.5 s, 2.5 s, 4.5 s.
  s.fine = [{ t: 9000, k: 1, r: [], s: 4 }]; // fine history starts later than the bars, so coarse is used
  const bars = [{ start: 500e3 }, { start: 2500e3 }, { start: 4500e3 }];
  assert.deepEqual(Chart.prototype.heatMean.call({ store: s, bars }, 0, 2, 's'), [1, 2, 9]);
});

test('study editor save: blank optional fields really clear their overrides (form getter → validation → save)', async () => {
  const { form } = await import('../src/desk/ui.ts');
  const { applyStudyForm, studyFormFields } = await import('../src/desk/chart/study-defs.ts');
  // Minimal document: enough for the real form() builder and getter.
  const mk = tag => { const el = { tag, children: [], style: {}, attrs: {}, value: '', checked: false, className: '', append(...c) { this.children.push(...c); }, setAttribute(k, v) { this.attrs[k] = v; if (k === 'value') this.value = v; if (k === 'type') this.type = v; }, addEventListener() {} }; return el; };
  const doc = { createElement: mk, createTextNode: t => ({ text: t }) };
  const inputs = el => el.tag === 'input' ? [el] : (el.children || []).flatMap(inputs);
  const fields = studyFormFields('imbtracker'); // exactly what the editor builds
  const old = { ratio: 7, minVolume: 100, stack: 5, note: 'kept' };
  const f = form(fields, studyFormValues('imbtracker', old), doc), [ratio, minVolume, stack] = inputs(f.el);
  assert.deepEqual([ratio.value, minVolume.value, stack.value], ['7', '100', '5']);
  ratio.value = ''; minVolume.value = '  '; stack.value = '';
  const values = f.get();
  // endAtReset (step 3, F09.08): the tracker's End at the session reset toggle, off unless chosen.
  assert.deepEqual(values, { ratio: null, minVolume: null, stack: null, endAtReset: false }); // blank is "not set", not 0
  assert.deepEqual(applyStudyForm('imbtracker', old, values), { note: 'kept', endAtReset: false }); // overrides removed → footprint settings apply
  ratio.value = '3.5'; stack.value = '99';
  assert.deepEqual(applyStudyForm('imbtracker', old, f.get()), { note: 'kept', ratio: 3.5, stack: 10, endAtReset: false }); // clamped to the field limit
  // A non-optional number left blank takes its documented default.
  const e = form(studyFormFields('ema'), studyFormValues('ema', { length: 34 }), doc); inputs(e.el)[0].value = '';
  assert.equal(applyStudyForm('ema', { length: 34 }, e.get()).length, 20); // EMA's documented default length
});

test('option expiry parsing rejects impossible dates and times and keeps supplied seconds', () => {
  assert.equal(parseExpiry('20260230'), null);               // no rollover into March
  assert.equal(parseExpiry('20250229'), null);               // 2025 is not a leap year
  assert.equal(parseExpiry('20280229').date, '2028-02-29');  // 2028 is
  assert.equal(parseExpiry('20261016', '15:15:30Z').ms, Date.UTC(2026, 9, 16, 15, 15, 30));
  assert.equal(parseExpiry('20261016', '15:15:30.250Z').ms, Date.UTC(2026, 9, 16, 15, 15, 30, 250));
  assert.equal(parseExpiry('20261016', '15:15:30').ms, Date.parse('2026-10-16T20:15:30Z')); // Chicago, CDT
  assert.equal(parseExpiry('20261016', '24:00'), null); assert.equal(parseExpiry('20261016', '12:61'), null);
});

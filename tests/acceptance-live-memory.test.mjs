// fix/live-harness-oom: platform-live PLL-WATCHLIST / PLL-SCANNER ran the harness out of its 4 GB heap on the desk during
// live hours — liveTotals held every TYPES record of the session (BB lines included) and ran tapeFrom three times over it.
// The streamed computation (forEachRecord + TapeBuilder, one pass for the three ± 3 s cut-offs) must give exactly what the
// old definition gave; the old definition is run here from the frozen reader of commit 4cfc951 (tests/helpers/reference-4cfc951).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { forEachRecord, readRecords, tapeFrom, TapeBuilder } from '../scripts/acceptance/lib/recording.mjs';
import { sessionStartUs, sessionTotals } from '../scripts/acceptance/lib/expect.mjs';
import { liveTotals } from '../scripts/acceptance/checks/platform.mjs';
import { makeFixture } from '../scripts/acceptance/make-fixture.mjs';
import * as OLD from './helpers/reference-4cfc951/recording.mjs';

const TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'];
/** liveTotals exactly as it was (platform.mjs at 4cfc951), on the frozen reader. */
async function oldLiveTotals(S, key, atUs) {
  const all = (await OLD.readRecords(S.store, { source: S.liveSource, key, fromUs: sessionStartUs(atUs) - 6 * 3600e6, toUs: atUs + 5e6, types: TYPES })).records;
  let from = 0; for (let i = 0; i < all.length; i++) if (all[i][1] === 'HTO' && all[i][3] === 'subscribe' && all[i][0] <= atUs) from = i;
  const records = all.slice(from);
  const at = t => { const tape = OLD.tapeFrom(records, t, { source: S.liveSource }); return { ...sessionTotals(tape.rows, sessionStartUs(atUs)), lastPrice: tape.rows.at(-1)?.price ?? null }; };
  return { minus: at(atUs - 3e6), at: at(atUs), plus: at(atUs + 3e6) };
}

function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
const K = 'CME:ESZ6';
const T = (recv, src, price, size, side, { cb = 'U', cond = '', req = 0, type = 'T' } = {}) => [recv, type, K, cb, src, price, size, side, 'A', 'P', cond, recv, 0, 0, req];
/**
 * A live-like day for one instrument (source rithmic): several subscribe windows (request ids reused) with newest-first
 * history overlapping the live tape, gap windows ended by HTF, late / image / size-0 prints, corrections, BB, and MBO / MBP
 * depth lines (D, Q, QE) between them; receive time steps back now and then (clock adjustments). Returns the records in
 * recorded order.
 */
function liveDay(seed, { fromUs, toUs, prints = 6000, depthPerPrint = 6 }) {
  const R = rng(seed), out = [], step = (toUs - fromUs) / prints;
  let recv = fromUs, price = 6000, req = 20, live = [];
  const window = (reason, id) => {
    out.push([recv, 'HTO', K, reason, Math.floor((recv - 3600e6) / 1e6), id]);
    // history: some of the tape again (held), plus prints the tape lacks; newest first as Rithmic sends it
    const hist = live.filter(() => R() < 0.4).map(r => ({ src: r[4], price: r[5], size: r[6], side: r[7] }));
    for (let k = 0; k < 20; k++) hist.push({ src: recv - Math.floor(R() * 600e6), price: 6000 + Math.floor(R() * 20) * 0.25, size: 1 + Math.floor(R() * 4), side: R() < 0.5 ? 'B' : 'S' });
    hist.sort((a, b) => b.src - a.src);
    const at = out.length, rows = hist.map(h => T(recv + 1, h.src, h.price, h.size, h.side, { cb: 'H', req: id }));
    return { at, rows, id, reason };
  };
  let pending = null;
  for (let i = 0; i < prints; i++) {
    recv += Math.max(1, Math.floor(step * (0.5 + R())));
    if (R() < 0.002) recv -= Math.floor(R() * 2e6); // receive clock steps back
    if (i === 50 || R() < 0.001) { pending = window('subscribe', R() < 0.5 ? 11 : req++); }
    else if (!pending && R() < 0.001) pending = window('gap', req++);
    if (pending && R() < 0.05) { // the window's rows and its end arrive
      for (const r of pending.rows) { r[0] = recv; out.push(r); }
      out.push(pending.reason === 'gap' && R() < 0.5 ? [recv, 'HTF', K, pending.id, 'timeout'] : [recv, 'HTE', pending.id, K, 0]);
      pending = null;
    }
    price += (R() < 0.5 ? -1 : 1) * 0.25;
    const late = R() < 0.03 ? -Math.floor(R() * 5e6) : 0, roll = R();
    const p = roll < 0.01 ? [recv, 'T', K, 'I', recv, price, 3, '', '', '', '', recv, 0, 0, 0]
      : T(recv, recv - 1000 + late, price, roll < 0.02 ? 0 : 1 + Math.floor(R() * 5), roll < 0.1 ? '' : R() < 0.5 ? 'B' : 'S', { type: R() < 0.02 ? 'TC' : 'T' });
    out.push(p); if (p[3] !== 'I') live.push(p); if (live.length > 400) live = live.slice(-200);
    if (R() < 0.01) out.push([recv, 'TX', K, 'U', recv, 'x' + i, 'cancel', recv]);
    out.push([recv, 'BB', K, R() < 0.5 ? 'B' : 'A', price, 1 + Math.floor(R() * 50), 3, 0, recv, 'U']);
    for (let d = 0; d < depthPerPrint; d++) out.push(R() < 0.7 ? [recv, 'D', K, 'N', R() < 0.5 ? 'B' : 'S', price + (d - 3) * 0.25, 5, 'o' + i + '-' + d, i * 10 + d, null, recv, 'U'] : [recv, 'Q', K, 'B', price - d * 0.25, 7, 2, 0, 'S', 'U', recv]);
    if (R() < 0.05) out.push([recv, 'QE', K]);
  }
  return out;
}
/** Write records into <store>/<UTC day>/<source>/<KEY>/<HH>[.pNNN].ndjson.gz by receive hour (split parts, several gzip members). */
async function writeStore(root, source, records, R = rng(5)) {
  const byHour = new Map();
  let last = null;
  for (const r of records) { // hour of the segment = the hour the recorder was in (receive time, never backwards)
    const h = Math.floor(Math.max(r[0], last ?? r[0]) / 3600e6); last = Math.max(r[0], last ?? r[0]);
    if (!byHour.has(h)) byHour.set(h, []); byHour.get(h).push(r);
  }
  for (const [h, rows] of byHour) {
    const d = new Date(h * 3600e3), day = d.toISOString().slice(0, 10), hh = d.toISOString().slice(11, 13), dir = join(root, day, source, K.replace(':', '_'));
    await mkdir(dir, { recursive: true });
    const parts = 1 + Math.floor(R() * 3), size = Math.ceil(rows.length / parts);
    for (let p = 0; p < parts; p++) {
      const chunk = rows.slice(p * size, (p + 1) * size); if (!chunk.length) continue;
      const half = Math.floor(chunk.length / 2), member = rs => gzipSync(Buffer.from(rs.map(x => JSON.stringify(x)).join('\n') + '\n'));
      await writeFile(join(dir, hh + (p ? '.p' + String(p).padStart(3, '0') : '') + '.ndjson.gz'), Buffer.concat([member(chunk.slice(0, half)), member(chunk.slice(half))]));
    }
  }
}

const AT0 = Date.UTC(2026, 9, 12, 15) * 1000; // 10:00 CDT, inside RTH

test('live totals: the streamed one-pass computation equals the old definition (random live-like days, every edge of the ± 3 s cut-offs)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-live-mem-'));
  try {
    const fromUs = AT0 - 3 * 3600e6, toUs = AT0 + 600e6, recs = liveDay(7, { fromUs, toUs, prints: 6000, depthPerPrint: 2 });
    await writeStore(root, 'rithmic', recs);
    const S = { store: root, liveSource: 'rithmic' };
    // Reading: the streamed reader passes the same records in the same order as readRecords (old and new).
    const seen = []; const rep = await forEachRecord(root, { source: 'rithmic', key: K, fromUs, toUs, types: TYPES }, r => seen.push(r));
    const old = await OLD.readRecords(root, { source: 'rithmic', key: K, fromUs, toUs, types: TYPES });
    assert.deepEqual(seen, old.records); assert.deepEqual(rep, old.report);
    assert.deepEqual((await readRecords(root, { source: 'rithmic', key: K, fromUs, toUs })).records, (await OLD.readRecords(root, { source: 'rithmic', key: K, fromUs, toUs })).records);
    // Cut-offs: random times, every subscribe window's receive time and its neighbours (a window just before / inside the ± 3 s),
    // and receive times exactly at atUs ± 3 s.
    const R = rng(3), ats = [];
    for (let k = 0; k < 12; k++) ats.push(fromUs + Math.floor(R() * (toUs - fromUs)));
    for (const r of recs.filter(x => x[1] === 'HTO').slice(0, 4)) ats.push(r[0], r[0] - 1, r[0] + 2e6, r[0] + 3e6, r[0] + 3e6 + 1, r[0] - 3e6);
    for (let k = 0; k < 4; k++) { const r = recs[Math.floor(R() * recs.length)]; ats.push(r[0] + 3e6, r[0] - 3e6, r[0]); }
    let subscribes = 0;
    for (const at of ats) {
      const [got, want] = [await liveTotals(S, K, at), await oldLiveTotals(S, K, at)];
      const { lastPrices, ...cuts } = got;
      assert.deepEqual(cuts, want, 'liveTotals at ' + new Date(at / 1000).toISOString());
      // lastPrices (fix/platform-live-expected): every last price the tape held at some moment of [at − 3 s, at + 3 s], derived
      // independently from the frozen tapeFrom at the window's start and at every record received inside it.
      const subscribeAt = seen.filter(r => r[1] === 'HTO' && r[3] === 'subscribe' && r[0] <= at).at(-1)?.[0] ?? -Infinity;
      const moments = [at - 3e6, ...seen.filter(r => r[0] > at - 3e6 && r[0] <= at + 3e6).map(r => r[0])];
      const wantPrices = new Set();
      for (const m of moments) { const from = seen.filter(r => r[0] >= subscribeAt && r[0] <= m); const last = OLD.tapeFrom(from, m, { source: 'rithmic' }).rows.at(-1); if (last) wantPrices.add(last.price); }
      assert.deepEqual(new Set(lastPrices), wantPrices, 'lastPrices at ' + new Date(at / 1000).toISOString());
      subscribes++;
    }
    assert.ok(subscribes > 30 && recs.filter(r => r[1] === 'HTO' && r[3] === 'subscribe').length >= 2, 'several subscribe windows exercised');
    // tapeFrom (now on TapeBuilder) = the frozen tapeFrom at any cut-off, and Expected's compact BB / TX / TR records give the same tape.
    const compact = seen.map(r => (['T', 'TC', 'HTO', 'HTE', 'HTF'].includes(r[1]) ? r : [r[0], r[1]]));
    for (const cut of [fromUs + 1, AT0 - 3600e6, AT0, AT0 + 1, toUs, Infinity, ...ats.slice(0, 15)]) {
      const want = OLD.tapeFrom(seen, cut, { source: 'rithmic' });
      assert.deepEqual(tapeFrom(seen, cut, { source: 'rithmic' }), want);
      assert.deepEqual(tapeFrom(compact, cut, { source: 'rithmic' }), want);
    }
    assert.ok(OLD.tapeFrom(seen, Infinity, { source: 'rithmic' }).rows.some(r => r.hist), 'history rows were merged');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('live totals on the make-fixture recording (simulator with book, MBO, BBO and back-fill) equal the old definition', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-live-fix-'));
  try {
    const { store, keys, startUs, endUs } = await makeFixture({ runtime, minutes: 4, instruments: 2, rate: 4 });
    const S = { store, liveSource: 'sim' };
    for (const key of keys) for (const at of [startUs + 2e6, startUs + 3 * 60e6, endUs]) {
      const got = await liveTotals(S, key, at);
      { const { lastPrices, ...cuts } = got; assert.deepEqual(cuts, await oldLiveTotals(S, key, at), key + ' at ' + new Date(at / 1000).toISOString()); assert.ok(Array.isArray(lastPrices)); }
      if (at === endUs) assert.ok(got.at.volume > 0 && got.at.lastPrice != null, 'the fixture has prints');
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('live totals hold no records: depth lines are never parsed and peak heap stays far below the old definition\'s', async t => {
  const root = await mkdtemp(join(tmpdir(), 'td-live-heap-'));
  try {
    const fromUs = AT0 - 3600e6, toUs = AT0 + 60e6, recs = liveDay(11, { fromUs, toUs, prints: 40000, depthPerPrint: 10 });
    await writeStore(root, 'rithmic', recs);
    const S = { store: root, liveSource: 'rithmic' }, at = AT0;
    const counted = recs.filter(r => TYPES.includes(r[1])).length, depth = recs.filter(r => ['D', 'Q', 'QE'].includes(r[1])).length;
    // JSON.parse is called once per line of an asked-for type only: the 400,000+ depth lines are matched by their type and skipped.
    const parse = JSON.parse; let parsed = 0;
    JSON.parse = function (...a) { parsed++; return parse.apply(this, a); };
    let got; try { got = await liveTotals(S, K, at); } finally { JSON.parse = parse; }
    assert.ok(depth > 400000, 'depth lines in the recording: ' + depth);
    assert.ok(parsed <= counted + 10, 'parsed ' + parsed + ' lines for ' + counted + ' records of the asked-for types');
    // Peak heap above the starting point while computing (sampled between decode chunks), new vs old.
    const peakOf = async fn => {
      globalThis.gc?.(); const base = process.memoryUsage().heapUsed; let peak = base;
      const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 2);
      let v; try { v = await fn(); } finally { clearInterval(timer); }
      peak = Math.max(peak, process.memoryUsage().heapUsed); return { v, mb: (peak - base) / 2 ** 20 };
    };
    const neu = await peakOf(() => liveTotals(S, K, at)), old = await peakOf(() => oldLiveTotals(S, K, at));
    const strip = ({ lastPrices, ...cuts }) => cuts; // lastPrices is new (fix/platform-live-expected); the old definition has none
    assert.deepEqual(strip(neu.v), old.v); assert.deepEqual(strip(got), old.v);
    t.diagnostic('peak heap growth: streamed ' + neu.mb.toFixed(1) + ' MB, old ' + old.mb.toFixed(1) + ' MB');
    assert.ok(neu.mb < old.mb / 2, 'peak heap growth: streamed ' + neu.mb.toFixed(1) + ' MB vs old ' + old.mb.toFixed(1) + ' MB');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('TapeBuilder releases a merged window\'s rows and reads like tapeFrom record by record', () => {
  const H = AT0, h = (src, size) => T(H + 3, src, 6000, size, 'B', { cb: 'H', req: 4 });
  const recs = [[H + 1, 'HTO', K, 'subscribe', 0, 4], T(H + 2, H + 2, 6000.25, 1, 'S'), h(H - 5, 2), h(H - 9, 1), [H + 4, 'HTE', 4, K, 0], T(H + 5, H + 5, 6000.5, 3, 'B')];
  const b = new TapeBuilder({ source: 'rithmic' });
  for (const [i, r] of recs.entries()) { b.push(r); assert.deepEqual(b.result(), tapeFrom(recs.slice(0, i + 1), Infinity, { source: 'rithmic' })); }
  assert.equal(b.windows.get(4).rows, null);
  assert.deepEqual(b.rows.map(r => r.t - H), [-9, -5, 2, 5]);
});

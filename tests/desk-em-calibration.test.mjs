// Expected-move calibration from TradeDesk's own captures (docs/DEFINITIONS.md#em-calibration, P3). Hand values are worked
// from the definition: move = S·σ·√h (h = 1/252 daily, 30/390/252 for 30 minutes), z = |ΔS| ÷ move at the start capture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { packChain, zonedTimeMs } from '../src/core/gex.mjs';
import { planObservations, summarise, wilson, weekdaysBetween, EM_CALIBRATION_VERSION } from '../src/core/em-calibration.mjs';
import { emCalibration, calibrationText } from '../server/desk/em-calibration.mjs';

const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
/** One packed capture: a call and a put at strike = spot, IV 0.20, one expiry 3 days after the capture date. */
function capture(date, hh, mm, ss, spot, iv = 0.2) {
  const t = zonedTimeMs(date, hh, mm) + ss * 1000, expiration = addDays(date, 3);
  const c = pc => ({ symbol: 'SPY' + pc, expiration, settlement: 'P', putCall: pc, strike: spot, multiplier: 100, nonStandard: false, gamma: 0.05, iv, openInterest: 10, volume: 1 });
  return packChain({ source: 'schwab', underlying: 'SPY', spot, capturedAt: t, contracts: [c('CALL'), c('PUT')] });
}
async function store(root, key, chains) {
  for (const p of chains) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(p.capturedAt));
    await mkdir(join(root, 'options-chains', key, date), { recursive: true });
    await writeFile(join(root, 'options-chains', key, date, p.capturedAt + '.json.gz'), gzipSync(JSON.stringify(p)));
  }
}
const close = 1e-6;

test('weekdays between two dates', () => {
  assert.equal(weekdaysBetween('2026-10-08', '2026-10-12'), 1); // Fri
  assert.equal(weekdaysBetween('2026-10-09', '2026-10-12'), 0); // weekend only
  assert.equal(weekdaysBetween('2026-10-05', '2026-10-06'), 0);
});

test('Wilson interval', () => {
  const w = wilson(2, 3); // p 0.6667, n 3: (0.6667 + 0.6403 ± 1.96·√(0.0741 + 0.1067)) / 2.2805
  assert.ok(Math.abs(w.low - 0.207659) < 1e-5 && Math.abs(w.high - 0.938510) < 1e-5, JSON.stringify(w));
  assert.equal(wilson(0, 0), null);
});

test('DEFINITIONS P3 validation: daily pairs, a pair across a missing weekday skipped, insufficient sessions until 20', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-emcal-'));
  try {
    await store(dir, 'SPY', [capture('2026-10-05', 15, 59, 0, 100), capture('2026-10-06', 15, 59, 0, 101), capture('2026-10-07', 15, 59, 0, 103.5), capture('2026-10-08', 15, 59, 0, 103.5), capture('2026-10-12', 15, 59, 0, 104),
      capture('2026-10-05', 9, 30, 30, 100), capture('2026-10-05', 10, 0, 30, 100.2)]);
    const now = Date.parse('2026-10-13T12:00:00Z');
    const r = await emCalibration(dir, { now });
    const day = r.rows.find(x => x.horizon === 'day'), m30 = r.rows.find(x => x.horizon === 'm30');
    assert.equal(day.observations, 3); assert.equal(day.status, 'insufficient'); assert.match(day.text, /insufficient sessions \(have 3 of 20 session pairs\)/);
    assert.equal(day.coverage, undefined, 'no coverage figures below sufficiency');
    assert.equal(r.skippedNotConsecutive, 1, 'Thu → Mon skipped (Fri between)');
    const ledger = JSON.parse(await readFile(join(dir, 'desk', 'em-calibration.json'), 'utf8'));
    assert.equal(ledger.version, EM_CALIBRATION_VERSION);
    const obs = Object.values(ledger.observations).filter(o => o.horizon === 'day').sort((a, b) => a.startMs - b.startMs);
    assert.deepEqual(obs.map(o => +o.move.toFixed(6)), [1.259882, 1.27248, 1.303977]);
    assert.deepEqual(obs.map(o => +o.z.toFixed(6)), [0.793725, 1.964667, 0]);
    // The same observations, summarised as if sufficient: 2/3 within 1σ, 3/3 within 2σ, scale 1.223372, median 0.793725.
    const s = summarise('SPY', 'day', obs.map(o => ({ ...o })), {});
    assert.equal(s.status, 'insufficient');
    const forced = (await import('../src/core/em-calibration.mjs'));
    const saved = forced.EM_SUFFICIENT.day.observations; forced.EM_SUFFICIENT.day.observations = 3;
    try {
      const ok = summarise('SPY', 'day', obs);
      assert.equal(ok.status, 'ok'); assert.equal(ok.coverage[0].hits, 2); assert.equal(ok.coverage[1].hits, 3);
      assert.ok(Math.abs(ok.scaleRatio - 1.223372) < close && Math.abs(ok.medianZ - 0.793725) < close);
    } finally { forced.EM_SUFFICIENT.day.observations = saved; }
    // 30-minute window 09:30: 100 → 100.2, move 0.349428, z 0.572364; status insufficient (1 of 10 sessions).
    assert.equal(m30.observations, 1); assert.match(m30.text, /insufficient sessions \(have 1 of 10 sessions\)/);
    const w = Object.values(ledger.observations).find(o => o.horizon === 'm30');
    assert.ok(Math.abs(w.move - 0.349428) < close && Math.abs(w.z - 0.572364) < close);
    assert.match(calibrationText(r), /insufficient sessions/);
    // A second run adds nothing and keeps the ledger's observations; removing captures (retention) keeps them too.
    const again = await emCalibration(dir, { now }); assert.equal(again.added, 0);
    await rm(join(dir, 'options-chains', 'SPY', '2026-10-05'), { recursive: true });
    const later = await emCalibration(dir, { now }); assert.equal(later.rows.find(x => x.horizon === 'day').observations, 3);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('no captures: insufficient sessions, nothing written', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-emcal-'));
  try {
    const r = await emCalibration(dir); assert.equal(r.rows.length, 0); assert.match(calibrationText(r), /insufficient sessions: no chain captures stored yet/);
    await assert.rejects(readFile(join(dir, 'desk', 'em-calibration.json')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('planning: a daily end not yet past its close is not planned; a capture without IV is skipped with its reason', async () => {
  const dates = { '2026-10-05': [zonedTimeMs('2026-10-05', 15, 59)], '2026-10-06': [zonedTimeMs('2026-10-06', 15, 50)] };
  assert.equal(planObservations('X', dates, { now: zonedTimeMs('2026-10-06', 15, 55) }).planned.length, 0);
  assert.equal(planObservations('X', dates, { now: zonedTimeMs('2026-10-06', 16, 6) }).planned.length, 1);
  const dir = await mkdtemp(join(tmpdir(), 'td-emcal-'));
  try {
    await store(dir, 'QQQ', [capture('2026-10-05', 15, 59, 0, 100, 0), capture('2026-10-06', 15, 59, 0, 101, 0)]);
    const r = await emCalibration(dir, { now: Date.parse('2026-10-07T12:00:00Z') });
    const day = r.rows.find(x => x.horizon === 'day');
    assert.equal(day.observations, 0); assert.equal(Object.values(day.skipped)[0], 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

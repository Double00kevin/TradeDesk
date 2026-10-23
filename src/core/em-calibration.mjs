// Expected-move calibration (F14.05 / E26) from TradeDesk's own chain captures — docs/DEFINITIONS.md#em-calibration (P3).
// TradeDesk's own definition: realised moves between stored captures measured in units of the desk's own expected move
// (OPTIONS §13) at the start capture; coverage at 1σ / 2σ against the normal reference, with Wilson intervals, and the
// scale ratio √(mean z²). Pure functions: the hub (server/desk/em-calibration.mjs) reads the captures and keeps the ledger.

import { selectChain, expectedMove, zonedTimeMs } from './gex.mjs';

export const EM_CALIBRATION_VERSION = 1;
/** Minimum data before coverage figures are given (P3 sufficiency). */
export const EM_SUFFICIENT = { day: { observations: 20, sessions: 0 }, m30: { observations: 100, sessions: 10 } };
/** Normal-distribution reference coverage of ±1σ and ±2σ. */
export const NORMAL_COVERAGE = { 1: 0.682689, 2: 0.954500 };
const MIN = 60e3;

/** Weekdays (Mon–Fri) strictly between two 'YYYY-MM-DD' dates. */
export function weekdaysBetween(d1, d2) {
  let n = 0;
  for (let t = Date.parse(d1 + 'T12:00:00Z') + 86400e3, end = Date.parse(d2 + 'T12:00:00Z'); t < end; t += 86400e3) { const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

/**
 * Observations the stored capture times allow (P3): `dates` = { 'YYYY-MM-DD': [capture ms, ascending] } of one capture key.
 * Returns [{ id, key, horizon, date, startMs, endMs }] (ids `key|horizon|startMs`) and the daily pairs skipped across a
 * missing weekday. `now` (ms): a daily end on a date whose 16:00 New York close is not yet 5 minutes past is not planned.
 */
export function planObservations(key, dates, { now = Date.now() } = {}) {
  const days = Object.keys(dates).filter(d => dates[d]?.length).sort(), out = [], skipped = { notConsecutive: 0 };
  const closeOf = d => { const from = zonedTimeMs(d, 15, 45), to = zonedTimeMs(d, 16, 0); return dates[d].filter(t => t >= from && t <= to).pop() ?? null; };
  for (let i = 0; i + 1 < days.length; i++) {
    const d1 = days[i], d2 = days[i + 1];
    if (now < zonedTimeMs(d2, 16, 5)) continue; // d2's close may still get a later capture
    const a = closeOf(d1), b = closeOf(d2); if (a == null || b == null) continue;
    if (weekdaysBetween(d1, d2) > 0) { skipped.notConsecutive++; continue; }
    out.push({ id: key + '|day|' + a, key, horizon: 'day', date: d1, startMs: a, endMs: b });
  }
  for (const d of days) {
    const ts = dates[d], first = (from, to) => ts.find(t => t >= from && t <= to) ?? null;
    for (let m = 9 * 60 + 30; m <= 15 * 60 + 30; m += 30) {
      const w = zonedTimeMs(d, Math.floor(m / 60), m % 60), a = first(w, w + 2 * MIN), b = first(w + 30 * MIN, w + 32 * MIN);
      if (a != null && b != null) out.push({ id: key + '|m30|' + a, key, horizon: 'm30', date: d, startMs: a, endMs: b });
    }
  }
  return { planned: out, skipped };
}

/** The desk's expected moves (OPTIONS §13) of one unpacked capture on the default selection. */
export function captureExpectedMoves(chain) {
  const picked = selectChain(chain, {});
  return { day: expectedMove(picked.contracts, { spot: chain.spot, horizon: 'day' }), m30: expectedMove(picked.contracts, { spot: chain.spot, horizon: 'm30' }) };
}

/** One observation from its start and end captures (unpacked chains): { ...plan, spotStart, spotEnd, move, iv, z } or { ...plan, skip }. */
export function observe(plan, start, end) {
  if (!(start?.spot > 0) || !(end?.spot > 0)) return { ...plan, skip: 'no spot' };
  const em = captureExpectedMoves(start)[plan.horizon];
  if (em.status !== 'ok' || !(em.move > 0)) return { ...plan, skip: em.reason || 'no expected move' };
  return { ...plan, spotStart: start.spot, spotEnd: end.spot, move: em.move, iv: em.iv, expiry: em.expiry, z: Math.abs(end.spot - start.spot) / em.move };
}

/** Wilson score interval (95 %) of k successes in n. */
export function wilson(k, n, z = 1.959964) {
  if (!n) return null;
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), r = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { low: Math.max(0, (c - r) / d), high: Math.min(1, (c + r) / d) };
}
const median = xs => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

/** Report for one key and horizon from its observations (skips included, counted by reason). */
export function summarise(key, horizon, observations) {
  const used = observations.filter(o => o.z != null && Number.isFinite(o.z)), skips = {};
  for (const o of observations) if (o.skip) skips[o.skip] = (skips[o.skip] || 0) + 1;
  const sessions = new Set(used.map(o => o.date)).size, need = EM_SUFFICIENT[horizon];
  const base = { key, horizon, label: horizon === 'day' ? 'daily (close to close)' : '30-minute windows', observations: used.length, sessions, skipped: skips, need: { ...need } };
  const short = used.length < need.observations || sessions < need.sessions;
  if (short) {
    const have = need.sessions && sessions < need.sessions ? sessions + ' of ' + need.sessions + ' sessions' : used.length + ' of ' + need.observations + (horizon === 'day' ? ' session pairs' : ' windows');
    return { ...base, status: 'insufficient', text: 'insufficient sessions (have ' + have + ')' };
  }
  const n = used.length, cover = k => { const hits = used.filter(o => o.z <= k + 1e-12).length; return { k, hits, share: hits / n, interval: wilson(hits, n), normal: NORMAL_COVERAGE[k] }; };
  return { ...base, status: 'ok', coverage: [cover(1), cover(2)], scaleRatio: Math.sqrt(used.reduce((a, o) => a + o.z * o.z, 0) / n), medianZ: median(used.map(o => o.z)),
    text: n + ' observations over ' + sessions + ' sessions' };
}

/** Full report from ledger observations: one row per capture key and horizon. */
export function calibrationReport(observations, { asOf = Date.now() } = {}) {
  const groups = new Map();
  for (const o of observations) { const g = o.key + '|' + o.horizon; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(o); }
  const rows = [...groups.keys()].sort().map(g => { const [key, horizon] = [g.slice(0, g.lastIndexOf('|')), g.slice(g.lastIndexOf('|') + 1)]; return summarise(key, horizon, groups.get(g)); });
  return { version: EM_CALIBRATION_VERSION, asOf, rows, note: 'TradeDesk\'s own captures only; a description of past captures, not a probability guarantee (docs/DEFINITIONS.md#em-calibration)' };
}

// Manual prep and session review (docs/CORRELATION_AND_PREP.md#prep). Pure functions over the desk's own tape and the journal's round
// trips; storage is passed in (the panels give localStorage). Levels only from COMPLETED sessions; nothing fabricated —
// no macro facts or news are offered. Kept from the old Python prep flow (removed November 2026): completed-session-only levels, stated coverage, an
// immutable prep the review refers to.

import { sessionStart, tradingDate, rthWindow } from './session.mjs';
import { finishProfile } from './profile.mjs';

export const PREP_VERSION = 1;
export const PREP_KEY = 'tradedesk.desk.prep.v1';
export const MAX_PREPS = 200;
const CANCELLED = 8;

/**
 * Sessions in a tape (cancelled trades left out). mode 'eth': the whole trading session; 'rth': only trades inside that
 * session's regular-hours window. nowMs: the data clock (live: now; replay: the replay clock). Each session: start (ms, the
 * session open), date, ref (ms: the open the coverage is measured from), open/high/low/close (ticks), volume, trades, poc,
 * vah, val, firstMs, lastMs, partialMin (minutes the data starts after ref, when > 1), completed.
 */
export function sessionSummaries(tape, exchange, { mode = 'eth', nowMs = Date.now(), valueArea = 0.7 } = {}) {
  const groups = new Map();
  for (let i = 0; i < tape.length; i++) {
    if (tape.flags[i] & CANCELLED) continue;
    const ms = tape.time[i] / 1000, start = sessionStart(exchange, ms);
    let ref = start;
    if (mode === 'rth') { const [o, c] = rthWindow(exchange, ms); if (ms < o || ms >= c) continue; ref = o; }
    let g = groups.get(start);
    if (!g) groups.set(start, g = { start, ref, date: tradingDate(exchange, ms), open: tape.tick[i], high: tape.tick[i], low: tape.tick[i], close: tape.tick[i], volume: 0, trades: 0, rows: new Map(), firstMs: ms, lastMs: ms });
    const t = tape.tick[i], q = tape.size[i];
    if (t > g.high) g.high = t; if (t < g.low) g.low = t;
    g.close = t; g.lastMs = ms; g.volume += q; g.trades++;
    const row = g.rows.get(t); if (row) row[2] += q; else g.rows.set(t, [0, 0, q]);
  }
  const list = [...groups.values()].sort((a, b) => a.start - b.start), nowStart = sessionStart(exchange, nowMs);
  return list.map((g, k) => {
    const p = finishProfile(g.rows, g.volume, valueArea);
    const end = mode === 'rth' ? rthWindow(exchange, g.ref)[1] : null;
    const completed = k < list.length - 1 || nowStart > g.start || (end != null && nowMs >= end);
    const late = (g.firstMs - g.ref) / 60000;
    const { rows, ...rest } = g;
    return { ...rest, mode, poc: p.poc, vah: p.vah, val: p.val, partialMin: late > 1 ? Math.round(late) : 0, completed };
  });
}

/** The most recent completed session's levels, or { status: 'unavailable', reason }. */
export function priorLevels(tape, exchange, opts = {}) {
  const done = sessionSummaries(tape, exchange, opts).filter(s => s.completed);
  if (!done.length) return { status: 'unavailable', reason: 'no completed session loaded' };
  const s = done[done.length - 1];
  return { status: 'available', ...s, coverage: s.partialMin ? 'partial (data starts ' + s.partialMin + ' min after the ' + (s.mode === 'rth' ? 'RTH ' : 'session ') + 'open)' : 'from the open' };
}

// ---- prep store (localStorage-like: getItem / setItem) -------------------------------------------------------------
export function loadPreps(storage) {
  try { const v = JSON.parse(storage.getItem(PREP_KEY) || 'null'); if (v && v.version === PREP_VERSION && Array.isArray(v.preps)) return { version: PREP_VERSION, preps: v.preps, reviews: v.reviews && typeof v.reviews === 'object' ? v.reviews : {} }; }
  catch { /* unreadable: start empty, the stored text is left as it is */ }
  return { version: PREP_VERSION, preps: [], reviews: {} };
}
function store(storage, data) { storage.setItem(PREP_KEY, JSON.stringify(data)); return data; }
/**
 * Save a prep as a new version (earlier versions are kept, never rewritten; at most MAX_PREPS, oldest dropped).
 * prep: { market, symbol, exchange, date (target trading date), levels, bias, keyLevels: [{ price, tick, label }], notes }.
 */
export function savePrep(storage, prep, nowMs = Date.now()) {
  const data = loadPreps(storage);
  const versions = data.preps.filter(p => p.symbol === prep.symbol && p.date === prep.date);
  const saved = { ...prep, id: prep.symbol + '@' + prep.date + '#' + (versions.length + 1), version: versions.length + 1, savedAt: nowMs, keyLevels: (prep.keyLevels || []).slice(0, 20), notes: String(prep.notes || '').slice(0, 20000) };
  data.preps.push(saved); while (data.preps.length > MAX_PREPS) data.preps.shift();
  store(storage, data); return saved;
}
export function saveReview(storage, key, review, nowMs = Date.now()) {
  const data = loadPreps(storage); data.reviews[key] = { ...review, savedAt: nowMs }; store(storage, data); return data.reviews[key];
}
/** The prep a review uses: the latest version saved before the session opened; else the latest, labelled afterOpen. */
export function prepFor(preps, symbol, date, openMs) {
  const all = preps.filter(p => p.symbol === symbol && p.date === date).sort((a, b) => a.version - b.version);
  if (!all.length) return null;
  const before = all.filter(p => p.savedAt < openMs);
  return before.length ? { prep: before[before.length - 1], afterOpen: false, versions: all.length } : { prep: all[all.length - 1], afterOpen: true, versions: all.length };
}

// ---- review --------------------------------------------------------------------------------------------------------
/** First trade time (ms) at each tick inside the session [start key, mode] of the tape; null = not touched. */
export function firstTouches(tape, exchange, start, ticks, mode = 'eth') {
  const want = new Map(ticks.map(t => [t, null]));
  for (let i = 0; i < tape.length; i++) {
    if (tape.flags[i] & CANCELLED) continue;
    const ms = tape.time[i] / 1000; if (sessionStart(exchange, ms) !== start) continue;
    if (mode === 'rth') { const [o, c] = rthWindow(exchange, ms); if (ms < o || ms >= c) continue; }
    const t = tape.tick[i]; if (want.has(t) && want.get(t) === null) want.set(t, ms);
  }
  return want;
}
/** Where the session opened against the prior session's range and value area. */
export function openLocation(open, prior) {
  if (open == null || !prior || prior.status !== 'available') return 'unknown (no prior session)';
  if (open > prior.high) return 'above the prior high';
  if (open < prior.low) return 'below the prior low';
  if (prior.vah != null && open > prior.vah) return 'above the prior value area (inside the range)';
  if (prior.val != null && open < prior.val) return 'below the prior value area (inside the range)';
  return 'inside the prior value area';
}
/**
 * Review of one completed session: the journal's round trips for the symbol entered in it, totals per currency, the open
 * location and every prep / key level touched or not. trips: journal round trips (journal.ts roundTrips).
 */
export function reviewSession({ tape, exchange, session, prior, prep, trips, symbol, mode = 'eth' }) {
  const mine = (trips || []).filter(t => t.symbol === symbol && sessionStart(exchange, t.entryTime) === session.start).sort((a, b) => a.entryTime - b.entryTime);
  const byCur = new Map();
  for (const t of mine) {
    const c = t.currency || '?'; let x = byCur.get(c); if (!x) byCur.set(c, x = { currency: c, trades: 0, wins: 0, losses: 0, net: 0, gross: 0, commissionKnown: true, pnlKnown: true });
    x.trades++; if (t.pnl == null) x.pnlKnown = false; else x.gross += t.pnl;
    if (t.net == null) x.commissionKnown = false; else x.net += t.net;
    const v = t.net ?? t.pnl; if (v != null) { if (v > 0) x.wins++; else if (v < 0) x.losses++; }
  }
  const totals = [...byCur.values()].map(x => ({ currency: x.currency, trades: x.trades, wins: x.wins, losses: x.losses, basis: !x.pnlKnown ? 'none' : x.commissionKnown ? 'net' : 'gross', result: !x.pnlKnown ? null : x.commissionKnown ? x.net : x.gross }));
  const levels = [];
  const src = prep?.levels?.status === 'available' ? prep.levels : prior?.status === 'available' ? prior : null;
  if (src) for (const k of ['high', 'low', 'close', 'poc', 'vah', 'val']) if (src[k] != null) levels.push({ label: 'prior ' + k.toUpperCase(), tick: src[k], from: prep?.levels?.status === 'available' ? 'prep' : 'desk' });
  for (const k of prep?.keyLevels || []) if (Number.isInteger(k.tick)) levels.push({ label: k.label || 'key level', tick: k.tick, from: 'plan' });
  const touch = firstTouches(tape, exchange, session.start, levels.map(l => l.tick), mode);
  return { symbol, date: session.date, session: { open: session.open, high: session.high, low: session.low, close: session.close, volume: session.volume, completed: session.completed, partialMin: session.partialMin },
    openLocation: openLocation(session.open, src ? { status: 'available', ...src } : null), trades: mine, totals,
    levels: levels.map(l => ({ ...l, touchedAt: touch.get(l.tick) ?? null })), bias: prep?.bias || '' };
}

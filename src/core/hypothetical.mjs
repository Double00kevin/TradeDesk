// Hypothetical scenarios and backtest-book reading (journal step 9b, F16.04; rules in docs/JOURNAL.md#hypothetical).
// Shared by the journal panel (src/desk/journal.ts) and the journal store (server/desk/journal-store.mjs) so the panel's
// preview and the server's checks follow one rule. Pure functions: no I/O, no network, no orders.

import { hitsCsvReport } from './backtest-csv.mjs';

export const HYPOTHETICAL = 'hypothetical';
export const BACKTEST_FORMAT = 'tradedesk.backtest-result', BACKTEST_FORMAT_MAX = 1, LEGACY_KIND = 'TradeDesk pattern report';
export const MAX_BOOK_HITS = 5000;

const fin = v => typeof v === 'number' && Number.isFinite(v);
const r9 = x => Math.round(x * 1e9) / 1e9;
const c2 = x => Math.round(x * 100) / 100;

/**
 * Reward/risk scenario (docs/JOURNAL.md#scenario). entry/stop/target are prices; qty > 0; feePerSide ≥ 0 or null (not
 * included → before commissions); pointValue/currency null when unknown (money null); tickSize null when unknown.
 * Returns { error } for an impossible scenario.
 */
export function scenarioResult({ entry, stop, target, qty = 1, feePerSide = null, pointValue = null, tickSize = null }) {
  if (![entry, stop, target, qty].every(fin)) return { error: 'entry, stop, target and quantity must be numbers' };
  if (!(qty > 0)) return { error: 'quantity must be positive' };
  if (feePerSide != null && !(fin(feePerSide) && feePerSide >= 0)) return { error: 'fee must be 0 or more' };
  if (target === entry) return { error: 'target equals entry' };
  const side = target > entry ? 'long' : 'short';
  if (side === 'long' ? stop >= entry : stop <= entry) return { error: 'the stop must be ' + (side === 'long' ? 'below' : 'above') + ' the entry for a ' + side };
  const risk = r9(Math.abs(entry - stop)), reward = r9(Math.abs(target - entry)), ticks = x => tickSize > 0 ? r9(x / tickSize) : null;
  const pv = fin(pointValue) && pointValue > 0 ? pointValue : null, fees = feePerSide == null ? 0 : 2 * feePerSide * qty;
  const riskValue = pv == null ? null : c2(risk * pv * qty + fees), rewardValue = pv == null ? null : c2(reward * pv * qty - fees);
  const netRatio = riskValue == null ? null : rewardValue / riskValue;
  const breakEven = riskValue == null || rewardValue <= 0 ? null : riskValue / (riskValue + rewardValue);
  return { hypothetical: true, side, direction: side === 'long' ? 1 : -1, risk, reward, riskTicks: ticks(risk), rewardTicks: ticks(reward), ratio: reward / risk,
    riskValue, rewardValue, netRatio, breakEven, neverBreaksEven: riskValue != null && rewardValue <= 0, fees: pv == null ? null : c2(fees), basis: feePerSide == null ? 'before commissions' : 'after commissions' };
}

/** Canonical JSON (sorted keys) for content identity. */
export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

const num = v => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return fin(n) ? n : null; };
const text = (v, n) => v == null ? '' : String(v).slice(0, n);
const STATUSES = ['filled', 'partial', 'unfilled', 'unknown'];

/**
 * Read a Pattern Builder export report (docs/JOURNAL.md#backtest-import). Accepts the JSON text or the parsed object.
 * Returns { book, problems, contentKey } or { error }. `book` holds no ids or times of import (the store adds them);
 * `contentKey` is the canonical text whose SHA-256 is the book's identity (generatedAt and run times excluded).
 */
export function readBacktestExport(input) {
  let j = input;
  if (typeof input === 'string') {
    const t = input.replace(/^﻿/, '').trim();
    if (!t.startsWith('{')) { if (!/^time_utc,/.test(t)) return { error: 'not a Pattern Builder report (JSON expected)' }; const c = hitsCsvReport(t); if (c.error) return { error: c.error }; j = c.report; } // the hits CSV (residuals batch, DEFINITIONS R9)
    else try { j = JSON.parse(t); } catch { return { error: 'not valid JSON' }; }
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { error: 'not a Pattern Builder report' };
  let version;
  if (j.format !== undefined) {
    if (j.format !== BACKTEST_FORMAT) return { error: 'unknown format "' + text(j.format, 60) + '"' };
    if (!Number.isInteger(j.formatVersion) || j.formatVersion < 1) return { error: 'the report has no valid formatVersion' };
    if (j.formatVersion > BACKTEST_FORMAT_MAX) return { error: 'report format version ' + j.formatVersion + ' is newer than this desk reads (' + BACKTEST_FORMAT_MAX + ')' };
    if (j.hypothetical !== true) return { error: 'the report does not say it is hypothetical (hypothetical: true); refused' };
    version = j.formatVersion;
  } else if (j.kind === LEGACY_KIND) version = 0;
  else return { error: 'not a Pattern Builder report' };
  if (!Array.isArray(j.hits)) return { error: 'the report has no hits list' };
  if (j.hits.length > MAX_BOOK_HITS) return { error: 'more than ' + MAX_BOOK_HITS + ' hits' };
  const market = text(j.market, 80), symbol = text(j.symbol, 32);
  if (!symbol) return { error: 'the report names no symbol' };
  const ins = j.instrument || {}, currency = /^[A-Z]{3}$/.test(String(ins.currency || '')) ? String(ins.currency) : null;
  const pointValue = num(ins.pointValue) > 0 ? num(ins.pointValue) : null, tickSize = num(ins.tickSize) > 0 ? num(ins.tickSize) : null;
  const st = j.settings || {}, costs = version >= 1 && st.costs && typeof st.costs === 'object' ? {
    quantity: num(st.costs.quantity), feePerUnit: num(st.costs.feePerUnit), slippageTicks: num(st.costs.slippageTicks), fill: st.costs.fill === 'through' ? 'through' : 'touch', delayBars: num(st.costs.delayBars) } : null;
  const hasCosted = version >= 1 && j.costed != null && typeof j.costed === 'object';
  const trades = [], problems = [];
  j.hits.forEach((h, i) => {
    const time = Date.parse(h?.time), entry = num(h?.entry), exit = num(h?.exit), ticks = num(h?.ticks);
    if (!Number.isFinite(time) || !/Z|[+-]\d\d:?\d\d$/.test(String(h?.time))) return problems.push({ index: i, reason: 'time unreadable' });
    if (entry == null || exit == null) return problems.push({ index: i, reason: 'entry or exit price unreadable' });
    if (ticks == null) return problems.push({ index: i, reason: 'ticks unreadable' });
    const t = { time, sample: ['all', 'in', 'out'].includes(h.sample) ? h.sample : 'all', entry, exit, ticks, noCostValue: currency ? num(h.value) : null, costed: null };
    if (hasCosted) {
      const c = h.costed;
      if (!c || !STATUSES.includes(c.status)) return problems.push({ index: i, reason: 'costed status unreadable' });
      const known = c.status === 'filled' || c.status === 'partial';
      t.costed = { status: c.status, reason: c.reason == null ? null : text(c.reason, 40), quantity: num(c.quantity), filled: num(c.filled) ?? 0,
        entryFill: known ? num(c.entryFill) : null, exitFill: known ? num(c.exitFill) : null, netTicks: known ? num(c.netTicks) : null,
        fees: known && currency ? num(c.fees) : null, value: known && currency ? num(c.value) : null };
      if (known && !(t.costed.filled > 0)) return problems.push({ index: i, reason: 'costed fill quantity unreadable' });
    }
    trades.push(t);
  });
  const rule = j.rule || {};
  const direction = st.direction === 'short' ? -1 : 1, horizon = num(st.exitAfterBars);
  const book = { kind: 'backtest', label: 'Hypothetical — imported backtest results, not real trades or fills', hypothetical: true, formatVersion: version,
    rule: { id: rule.id == null ? null : text(rule.id, 40), name: text(rule.name, 80) || 'Unsaved rule', revision: num(rule.revision) },
    market, symbol, exchange: /\|([A-Z0-9]{2,10}):/.exec(market)?.[1] ?? null, bars: text(j.bars, 16), direction, horizon,
    instrument: { tickSize, pointValue, currency, tickValue: num(ins.tickValue) },
    costs, costedInFile: hasCosted, generatedAt: text(j.generatedAt, 40) || null, trades };
  const contentKey = canonical({ rule: { id: rule.id ?? null, revision: rule.revision ?? null, definition: rule.definition ?? null, name: rule.name ?? null }, market: j.market ?? null, symbol: j.symbol ?? null, bars: j.bars ?? null,
    settings: j.settings ?? null, instrument: j.instrument ?? null, hits: j.hits });
  return { book, problems, contentKey };
}

/** Key under which overlapping hits of several books count once (docs/JOURNAL.md#backtest-import "Overlap"). */
export const ruleKey = b => [b.rule?.id || b.rule?.name || '', b.market, b.bars, b.direction, b.horizon].join('|');

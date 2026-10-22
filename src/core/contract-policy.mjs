// Option contract policy (F18.05): exercise style, expiry instant and zone, settlement and multiplier/deliverable, each
// with its basis. A date-only expiry never silently becomes midnight, and no uniform European/index semantics are assumed:
// what is not known is returned as unknown with the reason. Pure; no IO; not a replay-engine source.
// Rules: docs/REFERENCE.md#contract-policy. Expiry instants for equity/index options match docs/OPTIONS.md §3.

import { zonedTimeMs } from './gex.mjs';
import { referenceDate } from './reference.mjs';

const NY = 'America/New_York';
/**
 * Index option classes (CBOE/Nasdaq product rules as known to TradeDesk's table): all European, cash-settled,
 * multiplier 100. AM-settled classes settle on the expiry day's opening prices (last trading the day before).
 */
export const INDEX_OPTIONS = {
  SPX: { underlying: 'SPX', settlement: 'A' }, SPXW: { underlying: 'SPX', settlement: 'P' }, XSP: { underlying: 'XSP', settlement: 'P' },
  NDX: { underlying: 'NDX', settlement: 'A' }, NDXP: { underlying: 'NDX', settlement: 'P' }, RUT: { underlying: 'RUT', settlement: 'A' },
  RUTW: { underlying: 'RUT', settlement: 'P' }, VIX: { underlying: 'VIX', settlement: 'A' }, VIXW: { underlying: 'VIX', settlement: 'A' },
};

/**
 * Policy of one option contract.
 * input: { kind: 'equity'|'etf'|'index'|'future' (underlying), optionRoot (class, e.g. SPXW, AAPL, AAPL1), expiry (date
 * or YYYYMMDD), expirationTime (reference time "HH:MM[:SS]" with zone when supplied), zone, settlement ('A'|'P' from the
 * provider), multiplier (provider), nonStandard (provider flag), deliverable (provider text), exerciseStyle (provider),
 * underlyingPointValue (future's point value) }
 * @returns {{ exercise: {value: string|null, basis: string}, settlement: {value: string|null, time: string|null, basis: string},
 *   expiry: {date: string|null, instantMs: number|null, zone: string|null, basis: string}, multiplier: {value: number|null, basis: string},
 *   deliverable: {value: string|null, basis: string}, adjusted: boolean, status: string, warnings: string[] }}
 */
export function optionPolicy(input = {}) {
  const warnings = [], kind = input.kind || 'unknown', root = String(input.optionRoot || '').toUpperCase();
  const date = referenceDate(input.expiry);
  if (input.expiry != null && !date) warnings.push('Impossible expiry date ' + input.expiry + ': refused.');
  const provMult = Number.isFinite(input.multiplier) && input.multiplier > 0 ? input.multiplier : null;
  let exercise = { value: input.exerciseStyle || null, basis: input.exerciseStyle ? 'provider' : 'unknown' };
  let settlement = { value: null, time: null, basis: 'unknown' };
  let expiry = { date, instantMs: null, zone: null, basis: date ? 'date only — no time assumed' : 'unknown' };
  let multiplier = { value: provMult, basis: provMult ? 'provider' : 'unknown' }, deliverable = { value: input.deliverable || null, basis: input.deliverable ? 'provider' : 'unknown' };
  // OCC adjusted classes carry a digit after the root (AAPL1) or the provider's non-standard flag.
  let adjusted = Boolean(input.nonStandard) || /^[A-Z]{1,5}\d$/.test(root);
  const explicitTime = typeof input.expirationTime === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(input.expirationTime) ? input.expirationTime : null;
  const at = (hh, mm, zone) => (date ? zonedTimeMs(date, hh, mm, zone) : null);

  if (kind === 'equity' || kind === 'etf') {
    if (!exercise.value) exercise = { value: 'American', basis: 'OCC standard equity option' };
    settlement = { value: 'physical (shares)', time: 'P', basis: 'OCC standard equity option' };
    if (date) expiry = { date, instantMs: at(16, 0, NY), zone: NY, basis: '16:00 New York on the expiry date (OCC standard; docs/OPTIONS.md §3)' };
    if (adjusted) {
      warnings.push('Adjusted / non-standard deliverable: multiplier and deliverable come only from the provider, never assumed 100 shares.');
      if (!provMult) multiplier = { value: null, basis: 'unknown — adjusted contract without a provider multiplier' };
      if (!deliverable.value) deliverable = { value: null, basis: 'unknown — check the OCC adjustment memo' };
    } else {
      if (!provMult) multiplier = { value: 100, basis: 'OCC standard (100 shares)' };
      else if (provMult !== 100) { adjusted = true; warnings.push('Provider multiplier ' + provMult + ' differs from the standard 100: treated as adjusted.'); }
      if (!deliverable.value) deliverable = { value: '100 shares', basis: 'OCC standard' };
    }
  } else if (kind === 'index') {
    const cls = INDEX_OPTIONS[root];
    const s = input.settlement === 'A' || input.settlement === 'P' ? input.settlement : cls?.settlement || null;
    if (!exercise.value) exercise = cls ? { value: 'European', basis: root + ' class rule' } : { value: null, basis: 'unknown index option class ' + (root || '(none)') + ': no exercise style assumed' };
    settlement = { value: 'cash', time: s, basis: input.settlement ? 'provider settlement type' : cls ? root + ' class rule' : 'unknown' };
    if (!cls && !input.settlement) settlement = { value: null, time: null, basis: 'unknown index option class: settlement not assumed' };
    if (date && s === 'P') expiry = { date, instantMs: at(16, 0, NY), zone: NY, basis: 'PM-settled: 16:00 New York on the expiry date' };
    else if (date && s === 'A') expiry = { date, instantMs: at(9, 30, NY), zone: NY, basis: 'AM-settled: settles on the expiry day’s opening prices (09:30 New York); last trading the day before' };
    if (!provMult) multiplier = cls ? { value: 100, basis: root + ' class rule ($100 × index)' } : { value: null, basis: 'unknown' };
    deliverable = { value: 'cash (index × multiplier)', basis: settlement.value ? settlement.basis : 'unknown' };
  } else if (kind === 'future') {
    // Options on futures: style, expiry time and deliverable are contract-specific (quarterly vs weekly/EOM classes,
    // different termination times). Only reference data supplies them; nothing uniform is assumed.
    if (!exercise.value) exercise = { value: null, basis: 'contract-specific (quarterly/weekly/end-of-month classes differ): not in reference data, not assumed' };
    settlement = { value: 'futures position (exercise into the underlying future)', time: null, basis: 'options on futures deliver the future; cash settlement of the future itself depends on the product' };
    if (date && explicitTime && input.zone) {
      const [hh, mm] = explicitTime.split(':').map(Number);
      expiry = { date, instantMs: at(hh, mm, input.zone), zone: input.zone, basis: 'reference expiry time ' + explicitTime + ' ' + input.zone };
    } else if (date && explicitTime) expiry = { date, instantMs: null, zone: null, basis: 'reference time ' + explicitTime + ' without a stated zone — not converted, no zone assumed' };
    else if (date) expiry = { date, instantMs: null, zone: null, basis: 'date only from reference data — expiry time unknown, not assumed (no midnight, no 15:00)' };
    const pv = Number.isFinite(input.underlyingPointValue) && input.underlyingPointValue > 0 ? input.underlyingPointValue : null;
    if (!provMult) multiplier = pv ? { value: pv, basis: "the future's point value (deliverable 1 future)" } : { value: null, basis: 'unknown' };
    else if (pv && provMult !== pv) { adjusted = true; warnings.push('Provider multiplier ' + provMult + " differs from the future's point value " + pv + '.'); }
    if (!deliverable.value) deliverable = { value: '1 future', basis: 'options on futures' };
  } else warnings.push('Unknown underlying kind: no exercise, settlement or expiry policy assumed.');
  const unknownParts = [exercise.value, expiry.instantMs, multiplier.value].filter(v => v == null).length;
  return { exercise, settlement, expiry, multiplier, deliverable, adjusted, status: unknownParts === 0 ? 'known' : unknownParts === 3 ? 'unknown' : 'partial', warnings };
}

/**
 * Is a contract expired at `asOfMs`? With only a date, the answer is unknown (null) from the date's start in the
 * earliest zone (UTC+14) to its end in the latest (UTC−12): the expiry time is not assumed.
 */
export function expiredAt(policy, asOfMs) {
  if (policy.expiry.instantMs != null) return asOfMs >= policy.expiry.instantMs;
  if (!policy.expiry.date) return null;
  const start = Date.parse(policy.expiry.date + 'T00:00:00Z');
  return asOfMs < start - 14 * 3600e3 ? false : asOfMs >= start + 36 * 3600e3 ? true : null;
}

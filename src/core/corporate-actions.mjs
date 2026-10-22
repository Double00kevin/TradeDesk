// Equity corporate actions (PROJECT F18.04 as written in PROJECT/DEFINITIONS: splits, dividends, symbol changes; rules in
// docs/DEFINITIONS.md#defaults "F18.04 splits/dividends" and docs/SESSIONS.md#corporate-actions). Original observations are
// never rewritten: adjustment is a display transform over a copy, from a user-entered table (provider data may be added
// to the same table later). Pure; not a replay-engine source.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const ACTIONS_FORMAT = 'tradedesk-corporate-actions';

/** Validate entered actions; returns { actions, problems } (bad rows are left out and listed). */
export function readActions(list) {
  const actions = [], problems = [];
  (Array.isArray(list) ? list : []).forEach((a, i) => {
    const where = 'row ' + (i + 1) + ': ', type = a?.type;
    if (!DATE.test(a?.exDate || '')) { problems.push(where + 'ex-date must be YYYY-MM-DD'); return; }
    if (type === 'split') { const r = Number(a.ratio); if (!(r > 0) || r === 1) { problems.push(where + 'split ratio must be a positive number other than 1 (2 = 2-for-1, 0.1 = 1-for-10)'); return; } actions.push({ type, symbol: String(a.symbol || '').toUpperCase(), exDate: a.exDate, ratio: r, source: a.source || 'entered' }); }
    else if (type === 'dividend') { const d = Number(a.amount); if (!(d > 0)) { problems.push(where + 'dividend amount must be positive'); return; } actions.push({ type, symbol: String(a.symbol || '').toUpperCase(), exDate: a.exDate, amount: d, source: a.source || 'entered' }); }
    else if (type === 'symbol') { const o = String(a.oldSymbol || '').toUpperCase(), n = String(a.newSymbol || '').toUpperCase(); if (!o || !n || o === n) { problems.push(where + 'symbol change needs different old and new symbols'); return; } actions.push({ type, oldSymbol: o, newSymbol: n, exDate: a.exDate, source: a.source || 'entered' }); }
    // Merger (DEFINITIONS #merger, TradeDesk's treatment): old shares become `ratio` new shares plus `cash` per old share.
    else if (type === 'merger') {
      const o = String(a.oldSymbol || '').toUpperCase(), n = String(a.newSymbol || '').toUpperCase(), r = Number(a.ratio), c = a.cash == null || a.cash === '' ? 0 : Number(a.cash);
      if (!o || !n || o === n) { problems.push(where + 'merger needs different old and new symbols'); return; }
      if (!(r > 0)) { problems.push(where + 'merger ratio must be positive (new shares per old share)'); return; }
      if (!(c >= 0)) { problems.push(where + 'merger cash must be 0 or more (per old share)'); return; }
      actions.push({ type, oldSymbol: o, newSymbol: n, exDate: a.exDate, ratio: r, cash: c, source: a.source || 'entered' });
    }
    else problems.push(where + 'unknown type ' + JSON.stringify(type));
  });
  actions.sort((x, y) => x.exDate.localeCompare(y.exDate));
  return { actions, problems };
}

/**
 * Adjusted copy of daily/intraday bars [{ t, date, o, h, l, c, v }] (date = the bar's trade date, YYYY-MM-DD) of `symbol`.
 * Splits (on by default): bars before the ex-date: prices ÷ ratio, volume × ratio. Dividends (off by default): prices before
 * the ex-date × (1 − D ÷ previous close), previous close = the close of the last bar before the ex-date (a dividend with
 * no earlier bar is skipped and stated). Factors compound. Returns { bars, factors, notes }; the input is not changed.
 */
export function adjustBars(bars, symbol, actions, { splits = true, dividends = false } = {}) {
  const sym = String(symbol || '').toUpperCase(), mine = actions.filter(a => a.symbol === sym && ((a.type === 'split' && splits) || (a.type === 'dividend' && dividends)));
  const factors = [], notes = [];
  for (const a of mine) {
    if (a.type === 'split') { factors.push({ ...a, price: 1 / a.ratio, volume: a.ratio }); continue; }
    const prev = [...bars].reverse().find(b => b.date < a.exDate);
    if (!prev) { notes.push('dividend ' + a.amount + ' ex ' + a.exDate + ': no bar before the ex-date — not applied'); continue; }
    factors.push({ ...a, previousClose: prev.c, price: 1 - a.amount / prev.c, volume: 1 });
  }
  const out = bars.map(b => {
    let p = 1, v = 1; for (const f of factors) if (b.date < f.exDate) { p *= f.price; v *= f.volume; }
    return p === 1 && v === 1 ? { ...b } : { ...b, o: b.o * p, h: b.h * p, l: b.l * p, c: b.c * p, v: b.v * v, adjusted: true };
  });
  if (!splits) notes.push('splits off: prices before a split are not comparable with later ones');
  if (dividends) notes.push('dividend-adjusted (proportional factor 1 − D ÷ previous close)');
  return { bars: out, factors, notes };
}

/** One history across symbol changes: bars of the old symbol before the effective date, the new one's from it on. */
export function joinSymbolHistory(histories, change) {
  const old = (histories[change.oldSymbol] || []).filter(b => b.date < change.exDate).map(b => ({ ...b, symbol: change.oldSymbol }));
  const neu = (histories[change.newSymbol] || []).filter(b => b.date >= change.exDate).map(b => ({ ...b, symbol: change.newSymbol }));
  return { bars: [...old, ...neu], label: change.oldSymbol + ' → ' + change.newSymbol + ' from ' + change.exDate };
}

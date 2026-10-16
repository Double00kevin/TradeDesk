// Trade journal from an imported executions CSV (exported by the user from their platform):
// flexible CSV parsing, column detection, flat-to-flat round trips and statistics.
// Read-only analysis of a file the user supplies; nothing is sent anywhere.

import { PRODUCTS } from '../core/instrument.mjs';

/** commission null = the file did not report it (never assumed to be 0). */
export type Execution = { time: number; symbol: string; side: 1 | -1; qty: number; price: number; commission: number | null; account?: string };
/** pnl null = contract multiplier unknown; commission null = not reported for some fill; net null if either is unknown. */
export type RoundTrip = { symbol: string; currency: string | null; exchange: string | null; direction: 1 | -1; entryTime: number; exitTime: number; qty: number; entry: number; exit: number; points: number; pnl: number | null; commission: number | null; net: number | null; fills: number };
/**
 * basis: 'net' when every included trade has a known commission; 'gross' when some
 * commissions are unknown (all figures are then before commissions, never a mix);
 * 'none' when no trade has a known multiplier. withheld = trades left out because the
 * contract multiplier is unknown.
 */
export type JournalStats = { basis: 'net' | 'gross' | 'none' | 'mixed-currency'; currency: string | null; currencies: string[]; included: number; withheld: number; currencyUnknown: number; hourUnknown: number; commissionUnknown: number; trades: number; wins: number; losses: number; winRate: number; gross: number | null; commission: number | null; net: number | null; avgWin: number; avgLoss: number; profitFactor: number; expectancy: number; maxDrawdown: number; best: number; worst: number; avgHoldSec: number; long: { trades: number; net: number }; short: { trades: number; net: number }; byHour: number[]; equity: number[] };

/** RFC 4180-style CSV parsing with delimiter detection (comma, semicolon, tab). */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map(d => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c; continue; }
    if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); field = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
    else field += c;
  }
  row.push(field); if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows.map(r => r.map(x => x.trim()));
}

const NAMES: Record<string, string[]> = {
  datetime: ['datetime', 'date/time', 'date time', 'timestamp', 'fill time', 'exec time', 'execution time', 'time filled', 'filled time', 'update time', 'trade time'],
  date: ['date', 'trade date', 'fill date'], time: ['time'],
  symbol: ['symbol', 'instrument', 'contract', 'product', 'ticker'],
  side: ['side', 'b/s', 'buy/sell', 'action', 'direction', 'bs', 'buysell'],
  qty: ['qty', 'quantity', 'filled qty', 'fill qty', 'filled', 'qty filled', 'size', 'fill size', 'contracts'],
  price: ['price', 'fill price', 'avg price', 'avgprice', 'avg fill price', 'average price', 'exec price', 'execution price', 'filled price'],
  commission: ['commission', 'commissions', 'fees', 'comm', 'fee'],
  account: ['account', 'account id', 'acct'],
  status: ['status', 'order status'],
};
export type Columns = Partial<Record<keyof typeof NAMES, number>>;
export function detectColumns(header: string[]): Columns {
  const norm = header.map(x => x.toLowerCase().replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()), out: Columns = {};
  for (const [key, names] of Object.entries(NAMES)) { const i = norm.findIndex(h => names.includes(h)); if (i >= 0) (out as any)[key] = i; }
  if (out.datetime == null && out.time != null && out.date == null) { out.datetime = out.time; delete out.time; }
  return out;
}

const MONTHS = 'FGHJKMNQUVXZ';
/** Normalise futures symbols to ROOT + month code + one-digit year (ESZ26 → ESZ6, "ES 12-26" → ESZ6, "/NQZ26" → NQZ6). */
export function normaliseSymbol(raw: string) {
  const s = raw.trim().toUpperCase().replace(/^\//, '').replace(/\s+[A-Z]{2,8}$/, (m) => /^ (CME|CBOT|NYMEX|COMEX|GLOBEX|EUREX)$/.test(m) ? '' : m);
  let m = /^([A-Z0-9]{1,4}?)([FGHJKMNQUVXZ])(\d{1,2})$/.exec(s);
  if (m) return m[1] + m[2] + m[3].slice(-1);
  m = /^([A-Z0-9]{1,4})\s+(\d{1,2})-(\d{2,4})$/.exec(s);
  if (m) { const month = Number(m[2]); if (month >= 1 && month <= 12) return m[1] + MONTHS[month - 1] + m[3].slice(-1); }
  return s;
}
const rootOf = (sym: string) => /^([A-Z0-9]{1,4}?)[FGHJKMNQUVXZ]\d$/.exec(sym)?.[1] ?? sym;
/** Currency value of one point for a futures symbol; null when the root is not a known product (never assumed to be 1). */
export function pointValue(sym: string): number | null { return (PRODUCTS as any)[rootOf(sym)]?.pointValue ?? null; }
/** Settlement currency of a futures symbol's product; null when unknown (never assumed). */
export function currencyOf(sym: string): string | null { return (PRODUCTS as any)[rootOf(sym)]?.currency ?? null; }
/** Exchange of a futures symbol's product (for its trading-hours clock); null when unknown. */
export function exchangeOf(sym: string): string | null { return (PRODUCTS as any)[rootOf(sym)]?.exchange ?? null; }

/** Parse a timestamp; zone 'local' | 'UTC' when the text has no offset. Returns ms or NaN. */
export function parseTime(text: string, zone: 'local' | 'UTC' = 'local') {
  const s = text.trim(); if (!s) return NaN;
  const z = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}:?\d{2})$/i.exec(s);
  if (z) {
    const off = z[8].toUpperCase() === 'Z' ? 0 : (z[8][0] === '-' ? -1 : 1) * (Number(z[8].slice(1, 3)) * 60 + Number(z[8].slice(-2)));
    return Date.UTC(+z[1], +z[2] - 1, +z[3], +z[4], +z[5], +(z[6] || 0), z[7] ? Math.round(Number('0.' + z[7]) * 1000) : 0) - off * 60e3;
  }
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/.exec(s);
  let y: number, mo: number, d: number, hh = 0, mi = 0, ss = 0, ms = 0;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; hh = +(m[4] || 0); mi = +(m[5] || 0); ss = +(m[6] || 0); ms = m[7] ? Math.round(Number('0.' + m[7]) * 1000) : 0; }
  else {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(AM|PM)?)?$/i.exec(s);
    if (!m) return NaN;
    mo = +m[1]; d = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; hh = +(m[4] || 0); mi = +(m[5] || 0); ss = +(m[6] || 0); ms = m[7] ? Math.round(Number('0.' + m[7]) * 1000) : 0;
    if (m[8]) { const pm = m[8].toUpperCase() === 'PM'; if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
  }
  return zone === 'UTC' ? Date.UTC(y, mo - 1, d, hh, mi, ss, ms) : new Date(y, mo - 1, d, hh, mi, ss, ms).getTime();
}
const num = (x: string | undefined) => { if (x == null) return NaN; const v = Number(x.replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return v; };

/** Rows → executions. Skips non-filled statuses and unparseable rows; reports what was skipped. */
export function toExecutions(rows: string[][], zone: 'local' | 'UTC' = 'local') {
  if (rows.length < 2) throw Error('The file has no data rows');
  const cols = detectColumns(rows[0]), missing = (['symbol', 'side', 'qty', 'price'] as const).filter(k => cols[k] == null);
  if (cols.datetime == null && cols.date == null) missing.push('time' as any);
  if (missing.length) throw Error('Missing column(s): ' + missing.join(', ') + '. Found: ' + rows[0].join(', '));
  const out: Execution[] = []; let skipped = 0;
  for (const r of rows.slice(1)) {
    if (cols.status != null && r[cols.status] && !/fill|exec|complete|done/i.test(r[cols.status])) { skipped++; continue; }
    const when = cols.datetime != null ? r[cols.datetime] : (r[cols.date!] || '') + (cols.time != null ? ' ' + r[cols.time] : '');
    const time = parseTime(when, zone), sideText = (r[cols.side!] || '').toUpperCase(), qty = Math.abs(num(r[cols.qty!])), price = num(r[cols.price!]);
    const side = /^(B|BOT|BUY|BOUGHT|LONG|COVER)/.test(sideText) ? 1 : /^(S|SLD|SELL|SOLD|SHORT)/.test(sideText) ? -1 : 0;
    if (!Number.isFinite(time) || !side || !(qty > 0) || !Number.isFinite(price)) { skipped++; continue; }
    const commText = cols.commission != null ? (r[cols.commission] || '').trim() : '';
    const commission = commText !== '' && Number.isFinite(num(commText)) ? Math.abs(num(commText)) : null; // absent/blank = not reported
    out.push({ time, symbol: normaliseSymbol(r[cols.symbol!]), side: side as 1 | -1, qty, price, commission, account: cols.account != null ? r[cols.account] : undefined });
  }
  out.sort((a, b) => a.time - b.time);
  return { executions: out, skipped, columns: cols };
}

/** Flat-to-flat round trips per symbol (and account). A reversing fill is split. */
export function roundTrips(executions: Execution[]): RoundTrip[] {
  const open = new Map<string, { pos: number; buys: number; sells: number; buyQty: number; sellQty: number; entryTime: number; direction: 1 | -1; commission: number; commissionUnknown: boolean; fills: number; maxQty: number }>();
  const out: RoundTrip[] = [];
  for (const e of executions) {
    const key = (e.account || '') + '|' + e.symbol; let st = open.get(key), qty = e.qty, comm = e.commission ?? 0;
    while (qty > 0) {
      if (!st || st.pos === 0) { st = { pos: 0, buys: 0, sells: 0, buyQty: 0, sellQty: 0, entryTime: e.time, direction: e.side, commission: 0, commissionUnknown: false, fills: 0, maxQty: 0 }; open.set(key, st); }
      if (e.commission == null) st.commissionUnknown = true;
      const closing = Math.sign(st.pos) === -e.side ? Math.min(qty, Math.abs(st.pos)) : qty;
      if (!(closing > 1e-12)) break;
      const c = comm * (closing / qty);
      if (e.side > 0) { st.buys += closing * e.price; st.buyQty += closing; } else { st.sells += closing * e.price; st.sellQty += closing; }
      // Rounded so fractional quantities (e.g. 0.1 + 0.2 − 0.3) reach exactly flat.
      st.pos = Math.round((st.pos + e.side * closing) * 1e9) / 1e9; st.commission += c; st.fills++; st.maxQty = Math.max(st.maxQty, Math.abs(st.pos)); qty = Math.round((qty - closing) * 1e9) / 1e9; comm -= c;
      if (st.pos === 0) {
        const pv = pointValue(e.symbol), points = st.sells - st.buys;
        const entry = st.direction > 0 ? st.buys / st.buyQty : st.sells / st.sellQty, exit = st.direction > 0 ? st.sells / st.sellQty : st.buys / st.buyQty;
        const pnl = pv == null ? null : points * pv, commission = st.commissionUnknown ? null : st.commission;
        out.push({ symbol: e.symbol, currency: currencyOf(e.symbol), exchange: exchangeOf(e.symbol), direction: st.direction, entryTime: st.entryTime, exitTime: e.time, qty: st.maxQty, entry, exit, points: (exit - entry) * st.direction, pnl, commission, net: pnl == null || commission == null ? null : pnl - commission, fills: st.fills });
        open.delete(key); st = undefined;
      }
    }
  }
  return out;
}

/** Round trips grouped by settlement currency; trades with an unknown currency are returned separately (never assigned one). */
export function byCurrency(trips: RoundTrip[]) {
  const groups = new Map<string, RoundTrip[]>(), unknown: RoundTrip[] = [];
  for (const t of trips) { if (t.currency == null) { unknown.push(t); continue; } let g = groups.get(t.currency); if (!g) groups.set(t.currency, g = []); g.push(t); }
  return { groups, unknown };
}
/**
 * Statistics for round trips of ONE currency. Trades with unknown multiplier or currency are
 * withheld (counted). If the remaining trades span more than one currency, no monetary
 * aggregate is produced (basis 'mixed-currency', all amounts 0): call byCurrency first.
 * hourOf receives the trade; returning null (exchange clock unknown) leaves it out of byHour.
 */
export function journalStats(all: RoundTrip[], hourOf: (ms: number, trade: RoundTrip) => number | null = ms => new Date(ms).getHours()): JournalStats {
  const currencyUnknown = all.filter(t => t.pnl != null && t.currency == null).length;
  const known = all.filter(t => t.pnl != null && t.currency != null), currencies = [...new Set(known.map(t => t.currency as string))].sort();
  const trades = currencies.length > 1 ? [] : known, commissionUnknown = trades.filter(t => t.commission == null).length;
  const basis: JournalStats['basis'] = currencies.length > 1 ? 'mixed-currency' : !trades.length ? 'none' : commissionUnknown ? 'gross' : 'net';
  const value = (t: RoundTrip) => (basis === 'net' ? t.net : t.pnl) as number;
  const nets = trades.map(value), wins = nets.filter(x => x > 0), losses = nets.filter(x => x < 0);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  let peak = 0, run = 0, dd = 0; const equity = nets.map(x => { run += x; peak = Math.max(peak, run); dd = Math.max(dd, peak - run); return run; });
  const byHour = new Array(24).fill(0); let hourUnknown = 0;
  for (const t of trades) { const hr = hourOf(t.entryTime, t); if (hr == null) hourUnknown++; else byHour[hr] += value(t); }
  const side = (d: number) => { const xs = trades.filter(t => t.direction === d); return { trades: xs.length, net: sum(xs.map(value)) }; };
  return { basis, currency: currencies.length === 1 ? currencies[0] : null, currencies, included: trades.length, withheld: all.length - trades.length, currencyUnknown, hourUnknown, commissionUnknown,
    trades: trades.length, wins: wins.length, losses: losses.length, winRate: trades.length ? wins.length / trades.length : 0, // No monetary total exists across currencies (null, not 0); commissions total only when all are known.
    gross: basis === 'mixed-currency' ? null : sum(trades.map(t => t.pnl as number)), commission: basis === 'mixed-currency' || commissionUnknown ? null : sum(trades.map(t => t.commission as number)), net: basis === 'mixed-currency' ? null : sum(nets),
    avgWin: wins.length ? sum(wins) / wins.length : 0, avgLoss: losses.length ? sum(losses) / losses.length : 0, profitFactor: losses.length ? sum(wins) / -sum(losses) : wins.length ? Infinity : 0,
    expectancy: trades.length ? sum(nets) / trades.length : 0, maxDrawdown: dd, best: trades.length ? Math.max(...nets) : 0, worst: trades.length ? Math.min(...nets) : 0,
    avgHoldSec: trades.length ? sum(trades.map(t => (t.exitTime - t.entryTime) / 1000)) / trades.length : 0, long: side(1), short: side(-1), byHour, equity };
}

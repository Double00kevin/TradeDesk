// Trade journal from an imported executions CSV (exported by the user from their platform):
// flexible CSV parsing, column detection, flat-to-flat round trips and statistics.
// Read-only analysis of a file the user supplies; nothing is sent anywhere.

import { PRODUCTS } from '../core/instrument.mjs';
import { zoneOffset } from '../core/session.mjs';
import { mergeFills } from '../core/executions.mjs';
import { scenarioResult, readBacktestExport, ruleKey, HYPOTHETICAL } from '../core/hypothetical.mjs';
import type { ParsedAnnotations } from './chart/drawings';
import { FLAG } from '../core/tape.mjs';

/** commission null = the file did not report it (never assumed to be 0). */
export type Execution = { time: number; symbol: string; side: 1 | -1; qty: number; price: number; commission: number | null; account?: string;
  /** Step 9a (docs/JOURNAL.md): journal id; the platform's fill/order ids; multiplier/currency stated by the file's preset; original row. */
  id?: string; fillId?: string; orderId?: string; orderLevel?: boolean; multiplier?: number | null; currency?: string | null;
  src?: { importId?: string; line: number; raw: string }; status?: 'superseded'; supersededBy?: string; supersedes?: string; revision?: number };
/** pnl null = contract multiplier unknown; commission null = not reported for some fill; net null if either is unknown. */
export type RoundTrip = { id: string; fillIds: string[]; account: string; symbol: string; currency: string | null; exchange: string | null; direction: 1 | -1; entryTime: number; exitTime: number; qty: number; entry: number; exit: number; points: number; pnl: number | null; commission: number | null; net: number | null; fills: number;
  /** Step 9b: contracts traded per side (= bought = sold over the flat-to-flat trade) and the multiplier used (null unknown). */
  traded?: number; pointValue?: number | null };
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
const num = (x: string | undefined) => { if (x == null || x.trim() === '') return NaN; const v = Number(x.replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return v; };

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

/** Flat-to-flat round trips per symbol (and account). A reversing fill is split. Superseded (corrected) fills are left out. */
export function roundTrips(executions: Execution[], table?: InstrumentTable): RoundTrip[] {
  const open = new Map<string, { pos: number; buys: number; sells: number; buyQty: number; sellQty: number; entryTime: number; direction: 1 | -1; commission: number; commissionUnknown: boolean; fills: number; maxQty: number; ids: string[]; first: string }>();
  const out: RoundTrip[] = [];
  executions.forEach((e, index) => {
    if (e.status === 'superseded') return;
    const key = (e.account || '') + '|' + e.symbol, fid = e.id ?? 'i' + index; let st = open.get(key), qty = e.qty, comm = e.commission ?? 0, part = 0;
    while (qty > 0) {
      if (!st || st.pos === 0) { st = { pos: 0, buys: 0, sells: 0, buyQty: 0, sellQty: 0, entryTime: e.time, direction: e.side, commission: 0, commissionUnknown: false, fills: 0, maxQty: 0, ids: [], first: part ? fid + ':' + part : fid }; open.set(key, st); }
      if (e.commission == null) st.commissionUnknown = true;
      const closing = Math.sign(st.pos) === -e.side ? Math.min(qty, Math.abs(st.pos)) : qty;
      if (!(closing > 1e-12)) break;
      const c = comm * (closing / qty);
      if (e.side > 0) { st.buys += closing * e.price; st.buyQty += closing; } else { st.sells += closing * e.price; st.sellQty += closing; }
      // Rounded so fractional quantities (e.g. 0.1 + 0.2 − 0.3) reach exactly flat.
      st.pos = Math.round((st.pos + e.side * closing) * 1e9) / 1e9; st.commission += c; st.fills++; st.maxQty = Math.max(st.maxQty, Math.abs(st.pos)); qty = Math.round((qty - closing) * 1e9) / 1e9; comm -= c;
      if (!st.ids.includes(fid)) st.ids.push(fid);
      if (st.pos === 0) {
        const ins = instrumentFor(e, table), pv = ins.pointValue, points = st.sells - st.buys;
        const entry = st.direction > 0 ? st.buys / st.buyQty : st.sells / st.sellQty, exit = st.direction > 0 ? st.sells / st.sellQty : st.buys / st.buyQty;
        const pnl = pv == null ? null : points * pv, commission = st.commissionUnknown ? null : st.commission;
        out.push({ id: st.first, fillIds: st.ids, account: e.account || '', symbol: e.symbol, currency: ins.currency, exchange: ins.exchange, direction: st.direction, entryTime: st.entryTime, exitTime: e.time, qty: st.maxQty, entry, exit, points: (exit - entry) * st.direction, pnl, commission, net: pnl == null || commission == null ? null : pnl - commission, fills: st.fills, traded: st.buyQty, pointValue: pv });
        open.delete(key); st = undefined; part++;
      }
    }
  });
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

// =====================================================================================================================
// Step 9a (October 21): import presets with preview and column mapping, time zones with DST, malformed-row reports,
// instrument table, FIFO / average-cost ledger, day results, unrealized results, exposure, drawdown, user FX table,
// review tags, replay links and export. Rules: docs/JOURNAL.md (written before this code; every figure below follows it).
// =====================================================================================================================

/** Contract multiplier and settlement currency, entered by the user for instruments the desk does not know (or to override). */
export type InstrumentTable = Record<string, { pointValue: number; currency: string }>;
/**
 * Multiplier/currency of a fill's instrument. Precedence (JOURNAL.md#instruments): the user's table (exact symbol, then
 * futures root) → what the file's preset states (e.g. thinkorswim stock 1, equity option 100) → the desk's product table.
 * null = unknown: never assumed.
 */
export function instrumentFor(e: { symbol: string; multiplier?: number | null; currency?: string | null }, table?: InstrumentTable): { pointValue: number | null; currency: string | null; exchange: string | null; source: 'user' | 'file' | 'product' | null } {
  const user = table?.[e.symbol] ?? table?.[rootOf(e.symbol)];
  if (user && Number.isFinite(user.pointValue) && user.pointValue > 0 && user.currency) return { pointValue: user.pointValue, currency: user.currency, exchange: exchangeOf(e.symbol), source: 'user' };
  if (e.multiplier != null && e.multiplier > 0 && e.currency) return { pointValue: e.multiplier, currency: e.currency, exchange: exchangeOf(e.symbol), source: 'file' };
  const pv = pointValue(e.symbol), cur = currencyOf(e.symbol);
  return { pointValue: pv, currency: pv == null ? null : cur, exchange: exchangeOf(e.symbol), source: pv == null ? null : 'product' };
}

// ---- CSV records with line numbers -------------------------------------------------------------------------------
export type CsvRecord = { cells: string[]; line: number; raw: string; blank: boolean };
/** Like parseCsv, but keeps each record's first physical line number (1-based), its original text and blank lines. */
export function parseCsvRecords(text: string, delim?: string): CsvRecord[] {
  const lines = text.split(/\r?\n/);
  if (!delim) { const first = lines.find(l => l.trim() !== '') || ''; delim = [',', ';', '\t'].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]; }
  const out: CsvRecord[] = []; let cells: string[] = [], field = '', quoted = false, start = 0, rawLines: string[] = [];
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n]; if (!quoted) { start = n; rawLines = []; cells = []; field = ''; }
    rawLines.push(l);
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (quoted) { if (c === '"') { if (l[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c; continue; }
      if (c === '"') quoted = true; else if (c === delim) { cells.push(field); field = ''; } else field += c;
    }
    if (quoted) { field += '\n'; continue; } // a quoted field continues on the next line
    cells.push(field);
    const trimmed = cells.map(x => x.trim());
    if (n === lines.length - 1 && trimmed.every(x => x === '') && l === '') break; // trailing newline
    out.push({ cells: trimmed, line: start + 1, raw: rawLines.join('\n'), blank: trimmed.every(x => x === '') });
  }
  return out;
}

// ---- time zones ----------------------------------------------------------------------------------------------------
/** 'local' → this computer's IANA zone. */
export function resolveZone(zone: string) { return zone === 'local' ? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC') : zone; }
export function validZone(zone: string) { try { new Intl.DateTimeFormat('en-US', { timeZone: resolveZone(zone) }); return true; } catch { return false; } }
export type TimeResult = { ms: number; kind: 'ok' | 'gap' | 'ambiguous' | 'unreadable'; later?: number };
/**
 * UTC ms of a wall-clock time in `zone` (JOURNAL.md#time-zones). 'gap' = the time does not exist there (spring-forward hour);
 * 'ambiguous' = it occurs twice (fall-back hour): ms = the first occurrence, later = the second.
 */
export function wallToUtc(y: number, mo: number, d: number, hh: number, mi: number, ss: number, ms: number, zone: string): TimeResult {
  const wall = Date.UTC(y, mo - 1, d, hh, mi, ss, ms), dt = new Date(wall);
  if (!(mo >= 1 && mo <= 12 && hh < 24 && mi < 60 && ss < 61) || dt.getUTCDate() !== d || dt.getUTCMonth() !== mo - 1) return { ms: NaN, kind: 'unreadable' };
  const z = resolveZone(zone);
  if (z === 'UTC' || z === 'Etc/UTC') return { ms: wall, kind: 'ok' };
  const offsets = [...new Set([zoneOffset(wall - 86400e3, z), zoneOffset(wall, z), zoneOffset(wall + 86400e3, z)])];
  const hits = [...new Set(offsets.map(o => wall - o * 60000))].filter(c => zoneOffset(c, z) * 60000 === wall - c).sort((a, b) => a - b);
  if (!hits.length) return { ms: NaN, kind: 'gap' };
  return hits.length > 1 ? { ms: hits[0], kind: 'ambiguous', later: hits[hits.length - 1] } : { ms: hits[0], kind: 'ok' };
}
/** Parse a fill time. Text with Z or an offset is exact; otherwise it is a wall time in `zone`. dateOrder for n/n/yyyy dates. */
export function parseTimeDetailed(text: string, zone = 'local', dateOrder: 'MDY' | 'DMY' = 'MDY'): TimeResult {
  const s = text.trim().replace(/\s+/g, ' '); if (!s) return { ms: NaN, kind: 'unreadable' };
  const frac = (x?: string) => x ? Math.round(Number('0.' + x) * 1000) : 0;
  const z = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)? ?(Z|[+-]\d{2}:?\d{2})$/i.exec(s);
  if (z) {
    const off = z[8].toUpperCase() === 'Z' ? 0 : (z[8][0] === '-' ? -1 : 1) * (Number(z[8].slice(1, 3)) * 60 + Number(z[8].slice(-2)));
    const r = wallToUtc(+z[1], +z[2], +z[3], +z[4], +z[5], +(z[6] || 0), frac(z[7]), 'UTC');
    return r.kind === 'ok' ? { ms: r.ms - off * 60e3, kind: 'ok' } : r;
  }
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/.exec(s);
  if (m) return wallToUtc(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), frac(m[7]), zone);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)? ?(AM|PM)?)?$/i.exec(s);
  if (!m) return { ms: NaN, kind: 'unreadable' };
  const a = +m[1], b = +m[2], y = +m[3] < 100 ? 2000 + +m[3] : +m[3], [mo, d] = dateOrder === 'DMY' ? [b, a] : [a, b];
  let hh = +(m[4] || 0);
  if (m[8]) { if (hh < 1 || hh > 12) return { ms: NaN, kind: 'unreadable' }; const pm = m[8].toUpperCase() === 'PM'; if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
  return wallToUtc(y, mo, d, hh, +(m[5] || 0), +(m[6] || 0), frac(m[7]), zone);
}
/** A time zone named in a header, e.g. "Update Time (CDT)", "Time (UTC)". */
export function zoneHint(header: string[]): string | null {
  for (const x of header) {
    const t = /\(([^)]*)\)/.exec(x)?.[1]?.trim(); if (!t) continue;
    if (/^(utc|gmt|z)$/i.test(t)) return 'UTC';
    if (/^(c[sd]?t|central)$/i.test(t)) return 'America/Chicago';
    if (/^(e[sd]?t|eastern)$/i.test(t)) return 'America/New_York';
    if (validZone(t) && t.includes('/')) return t;
  }
  return null;
}

// ---- presets ---------------------------------------------------------------------------------------------------------
export type FieldKey = 'datetime' | 'date' | 'time' | 'symbol' | 'exchange' | 'side' | 'qty' | 'price' | 'commission' | 'fees' | 'account' | 'status' | 'fillId' | 'orderId' | 'posEffect' | 'assetType' | 'expiry' | 'strike';
export const FIELDS: [FieldKey, string, boolean][] = [ // key, label, required
  ['datetime', 'Fill date and time', false], ['date', 'Date (if separate)', false], ['time', 'Time (if separate)', false], ['symbol', 'Symbol / contract', true], ['exchange', 'Exchange', false],
  ['side', 'Buy / sell', true], ['qty', 'Quantity filled', true], ['price', 'Fill price', true], ['commission', 'Commission', false], ['fees', 'Fees', false], ['account', 'Account', false],
  ['status', 'Status', false], ['fillId', 'Fill / execution id', false], ['orderId', 'Order id', false], ['posEffect', 'Open / close', false], ['assetType', 'Instrument type', false], ['expiry', 'Option expiry', false], ['strike', 'Option strike', false]];
export type PresetId = 'generic' | 'rithmic' | 'ninjatrader' | 'tradovate' | 'schwab';
export type Preset = { id: PresetId; label: string; names: Partial<Record<FieldKey, string[]>>; section?: RegExp; orderLevel?: boolean; signedQty?: boolean; inheritBlankTime?: boolean; note: string };
const GENERIC_NAMES: Partial<Record<FieldKey, string[]>> = { ...NAMES, commission: ['commission', 'commissions', 'comm'], fees: ['fees', 'fee', 'total fees', 'exchange fees', 'clearing fees'], fillId: ['fill id', 'fillid', 'execution id', 'exec id', 'trade id'], orderId: ['order id', 'orderid', 'order number', 'order #'], exchange: ['exchange'] } as any;
/** Column names per platform (JOURNAL.md#presets: the formats chosen and how each is read). Matching ignores case, "_" and "(…)". */
export const PRESETS: Record<PresetId, Preset> = {
  generic: { id: 'generic', label: 'Generic CSV (column names detected)', names: GENERIC_NAMES, note: 'Any CSV with one row per fill: a time, symbol, buy/sell, quantity and price column.' },
  rithmic: { id: 'rithmic', label: 'Rithmic R|Trader Pro — order history export', orderLevel: true,
    names: { datetime: ['update time', 'fill time', 'time'], symbol: ['symbol'], exchange: ['exchange'], side: ['buy/sell', 'b/s', 'side'], qty: ['qty filled', 'filled qty', 'fill qty', 'qty'], price: ['avg fill price', 'fill price', 'price'],
      commission: ['commission', 'commissions'], fees: ['fees'], account: ['account', 'account id'], status: ['status'], orderId: ['order number', 'order id', 'order #'], fillId: ['fill id', 'execution id'] },
    note: 'One row per order (average fill price); the order number identifies the row, so a later export of the same order with more filled corrects it.' },
  ninjatrader: { id: 'ninjatrader', label: 'NinjaTrader 8 — Executions grid export',
    names: { datetime: ['time'], symbol: ['instrument'], side: ['action'], qty: ['quantity'], price: ['price'], commission: ['commission'], account: ['account'], fillId: ['id', 'execution id'], orderId: ['order id'], posEffect: ['e/x'] },
    note: 'One row per execution; the execution ID identifies it. Instruments like "ES 12-26" become ESZ6.' },
  tradovate: { id: 'tradovate', label: 'Tradovate — Fills export',
    names: { datetime: ['timestamp', 'fill time', 'time'], symbol: ['contract', 'symbol'], side: ['b/s', 'side', 'buy/sell'], qty: ['quantity', 'qty', 'filled qty'], price: ['price', 'fill price', 'avg fill price'], commission: ['commission', 'commissions'], fees: ['fees'], account: ['account'], status: ['status'], fillId: ['fill id', 'fillid', 'id'], orderId: ['order id', 'orderid'] },
    note: 'One row per fill; the fill id identifies it. A separate trade-date column is not used when a timestamp is present.' },
  schwab: { id: 'schwab', label: 'Schwab thinkorswim — Account Statement (Account Trade History)', section: /^account trade history$/i, signedQty: true, inheritBlankTime: true,
    names: { datetime: ['exec time'], symbol: ['symbol'], side: ['side'], qty: ['qty'], price: ['price'], posEffect: ['pos effect'], assetType: ['type'], expiry: ['exp'], strike: ['strike'] },
    note: 'Reads the "Account Trade History" section of the statement CSV. Quantities are signed; extra legs of a spread have a blank time and use the first leg\'s. The section has no commissions (results are before commissions) and no fill ids. Stocks/ETFs: multiplier 1 USD; equity options: 100 USD (the standard US contract; override in the instrument table).' },
};
const normHeader = (x: string) => x.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
export type Mapping = Partial<Record<FieldKey, number>>;
/** Columns found for a preset's names (each column is used once; earlier names win). */
export function detectMapping(header: string[], preset: Preset): Mapping {
  const norm = header.map(normHeader), out: Mapping = {}, used = new Set<number>();
  for (const [key] of FIELDS) {
    for (const name of preset.names[key] || []) { const i = norm.findIndex((h, j) => h === name && !used.has(j)); if (i >= 0) { out[key] = i; used.add(i); break; } }
  }
  if (out.datetime == null && out.time != null && out.date == null) { out.datetime = out.time; delete out.time; }
  return out;
}
const requiredMissing = (m: Mapping, preset: Preset) => {
  const miss: string[] = (['symbol', 'qty', 'price'] as FieldKey[]).filter(k => m[k] == null);
  if (m.side == null && !preset.signedQty) miss.push('side');
  if (m.datetime == null && m.date == null) miss.push('time');
  return miss;
};

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** Option expiry text ("20 NOV 26", "11/20/2026", "2026-11-20") → YYYY-MM-DD, or null. */
export function parseExpiry(text: string): string | null {
  const s = text.trim().toUpperCase(); let y: number, mo: number, d: number, m;
  if ((m = /^(\d{1,2}) ([A-Z]{3}) (\d{2,4})$/.exec(s))) { d = +m[1]; mo = MONTH_NAMES.indexOf(m[2]) + 1; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) { mo = +m[1]; d = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else return null;
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

export type RowReport = { line: number; raw: string; reason: string };
export type ImportOptions = { preset?: PresetId; zone?: string; dateOrder?: 'MDY' | 'DMY'; ambiguous?: 'reject' | 'earlier' | 'later'; mapping?: Mapping };
export type ImportPreview = { preset: PresetId; header: string[]; headerLine: number; mapping: Mapping; detected: Mapping; missing: string[]; zone: string; zoneHint: string | null;
  executions: Execution[]; notFilled: RowReport[]; issues: RowReport[]; dataRows: number; warnings: string[] };

/**
 * Read a file with a preset and (optionally) a user-edited column mapping. Every data row ends in exactly one of:
 * an execution, notFilled (status says it did not fill) or issues (malformed: reported with its line and reason, never
 * dropped silently). Nothing is saved here.
 */
export function previewImport(text: string, opts: ImportOptions = {}): ImportPreview {
  const preset = PRESETS[opts.preset || 'generic'], records = parseCsvRecords(text);
  let headerIndex = -1, end = records.length;
  if (preset.section) {
    const title = records.findIndex(r => r.cells.filter(Boolean).length === 1 && preset.section!.test(r.cells.find(Boolean)!));
    if (title < 0) return empty(preset, 'The "' + preset.section.source.replace(/[\^$]/g, '') + '" section was not found in this file');
    headerIndex = title + 1;
    for (let i = headerIndex + 1; i < records.length; i++) if (records[i].blank || records[i].cells.filter(Boolean).length === 1) { end = i; break; }
  } else {
    // The header is the first of the first 20 non-blank records that names the most required columns (title rows above it are skipped).
    let best = -Infinity;
    for (let i = 0, seen = 0; i < records.length && seen < 20; i++) {
      if (records[i].blank) continue; seen++;
      const m = detectMapping(records[i].cells, preset), score = Object.keys(m).length - requiredMissing(m, preset).length * 10;
      if (score > best) { best = score; headerIndex = i; }
    }
    if (headerIndex < 0) return empty(preset, 'The file has no rows');
  }
  const header = records[headerIndex]?.cells || [], detected = detectMapping(header, preset), mapping: Mapping = opts.mapping ? { ...opts.mapping } : { ...detected };
  const hint = zoneHint(header), zone = opts.zone || hint || 'local', warnings: string[] = [];
  const missing = requiredMissing(mapping, preset);
  const base: ImportPreview = { preset: preset.id, header, headerLine: records[headerIndex]?.line ?? 0, mapping, detected, missing, zone, zoneHint: hint, executions: [], notFilled: [], issues: [], dataRows: 0, warnings };
  if (!validZone(zone)) { warnings.push('Unknown time zone "' + zone + '"'); return base; }
  if (missing.length) return base;
  const cell = (r: CsvRecord, k: FieldKey) => mapping[k] == null ? '' : (r.cells[mapping[k]!] ?? '');
  let lastTime = '';
  for (const r of records.slice(headerIndex + 1, end)) {
    if (r.blank) continue;
    base.dataRows++;
    const bad = (reason: string) => { base.issues.push({ line: r.line, raw: r.raw.slice(0, 2000), reason }); };
    if (r.cells.length < header.length - 1 && r.cells.filter(Boolean).length < 3) { bad('row has ' + r.cells.length + ' of ' + header.length + ' columns'); continue; }
    const status = cell(r, 'status');
    if (mapping.status != null && status && !/fill|exec|complete|done/i.test(status)) { base.notFilled.push({ line: r.line, raw: r.raw.slice(0, 2000), reason: 'status "' + status + '"' }); continue; }
    let when = mapping.datetime != null ? cell(r, 'datetime') : cell(r, 'date') + (mapping.time != null ? ' ' + cell(r, 'time') : '');
    if (preset.inheritBlankTime) { if (!when.trim()) when = lastTime; else lastTime = when; }
    const t = parseTimeDetailed(when, zone, opts.dateOrder || 'MDY');
    if (t.kind === 'unreadable') { bad('time unreadable: "' + when + '"'); continue; }
    if (t.kind === 'gap') { bad('time "' + when + '" does not exist in ' + resolveZone(zone) + ' (clocks moved forward)'); continue; }
    let time = t.ms;
    if (t.kind === 'ambiguous') {
      const policy = opts.ambiguous || 'reject';
      if (policy === 'reject') { bad('time "' + when + '" occurs twice in ' + resolveZone(zone) + ' (clocks moved back): choose earlier or later'); continue; }
      time = policy === 'later' ? t.later! : t.ms;
    }
    const qtyNum = num(cell(r, 'qty')), sideText = cell(r, 'side').toUpperCase();
    let side: number = /^(B|BOT|BUY|BOUGHT|LONG|COVER)/.test(sideText) ? 1 : /^(S|SLD|SELL|SOLD|SHORT)/.test(sideText) ? -1 : 0;
    if (preset.signedQty && Number.isFinite(qtyNum) && qtyNum !== 0) {
      const bySign = Math.sign(qtyNum);
      if (side && side !== bySign) { bad('side "' + cell(r, 'side') + '" and quantity sign disagree'); continue; }
      side = bySign;
    }
    if (!side) { bad('buy/sell unreadable: "' + cell(r, 'side') + '"'); continue; }
    const qty = Math.abs(qtyNum);
    if (!(qty > 0)) { bad('quantity not a positive number: "' + cell(r, 'qty') + '"'); continue; }
    const price = num(cell(r, 'price'));
    if (!Number.isFinite(price)) { bad('price unreadable: "' + cell(r, 'price') + '"'); continue; }
    let symbol = cell(r, 'symbol');
    if (!symbol) { bad('symbol missing'); continue; }
    let multiplier: number | null = null, currency: string | null = null;
    if (preset.id === 'schwab') {
      const type = cell(r, 'assetType').toUpperCase();
      if (/^(CALL|PUT)$/.test(type) && !symbol.startsWith('/')) {
        const exp = parseExpiry(cell(r, 'expiry')), strike = num(cell(r, 'strike'));
        if (!exp || !Number.isFinite(strike)) { bad('option expiry/strike unreadable'); continue; }
        symbol = symbol.toUpperCase() + ' ' + exp + ' ' + strike + ' ' + type[0]; multiplier = 100; currency = 'USD';
      } else if (/^(STOCK|ETF)$/.test(type)) { symbol = symbol.toUpperCase(); multiplier = 1; currency = 'USD'; }
      else symbol = normaliseSymbol(symbol);
    } else symbol = normaliseSymbol(symbol);
    // Costs: the sum of the mapped commission/fee columns; a blank or unreadable cost cell = not reported (null, never 0).
    const costCols = (['commission', 'fees'] as FieldKey[]).filter(k => mapping[k] != null);
    let commission: number | null = costCols.length ? 0 : null;
    for (const k of costCols) { const v = cell(r, k).trim(), n = num(v); if (v === '' || !Number.isFinite(n)) { commission = null; break; } commission! += Math.abs(n); }
    const e: Execution = { time, symbol, side: side as 1 | -1, qty, price, commission, src: { line: r.line, raw: r.raw.slice(0, 2000) } };
    if (mapping.account != null) e.account = cell(r, 'account');
    const fillId = cell(r, 'fillId'), orderId = cell(r, 'orderId');
    if (fillId) e.fillId = fillId.slice(0, 64);
    if (orderId) e.orderId = orderId.slice(0, 64);
    if (preset.orderLevel && !fillId && orderId) e.orderLevel = true;
    if (multiplier != null) { e.multiplier = multiplier; e.currency = currency; }
    base.executions.push(e);
  }
  base.executions.sort((a, b) => a.time - b.time);
  const unread = base.dataRows - base.executions.length - base.notFilled.length - base.issues.length;
  if (unread !== 0) warnings.push('internal: ' + unread + ' rows unaccounted for');
  if (preset.id === 'schwab') warnings.push('The Account Trade History section has no commissions: results are before commissions.');
  return base;
  function empty(p: Preset, why: string): ImportPreview { return { preset: p.id, header: [], headerLine: 0, mapping: {}, detected: {}, missing: ['header'], zone: opts.zone || 'local', zoneHint: null, executions: [], notFilled: [], issues: [], dataRows: 0, warnings: [why] }; }
}
/** What saving `incoming` into `saved` would do (same rules as the server): added, duplicates, corrections. */
export function importEffect(saved: Execution[], incoming: Execution[]) {
  let n = 0; const r = mergeFills(saved, incoming, () => 'preview' + n++);
  return { added: r.added, duplicates: r.duplicates, corrected: r.corrected };
}

// ---- ledger: FIFO or average cost ------------------------------------------------------------------------------------
export type Method = 'fifo' | 'average';
/** One closing of an open position (part of a fill): qty closed at `close` against cost basis `open`. */
export type Realization = { time: number; fillId: string; symbol: string; account: string; direction: 1 | -1; qty: number; open: number; close: number; points: number; pnl: number | null; currency: string | null; exchange: string | null };
export type CostEvent = { time: number; fillId: string; symbol: string; currency: string | null; exchange: string | null; commission: number | null };
export type OpenPosition = { symbol: string; account: string; qty: number; basis: number; lots: { qty: number; price: number; time: number }[]; pointValue: number | null; currency: string | null; exchange: string | null; lastPrice: number; lastTime: number };
export type Exposure = { bySymbol: { symbol: string; maxPosition: number; at: number; currency: string | null; maxNotional: number | null }[]; byCurrency: { currency: string; maxGrossNotional: number; at: number }[]; unknown: string[] };
const r9 = (x: number) => Math.round(x * 1e9) / 1e9;
/**
 * Realized results per closing fill and the positions still open (JOURNAL.md#matching). FIFO closes the oldest open lots
 * first; average cost closes against the running average price of the position. Over a flat-to-flat trade both give
 * the same total; they differ while a position is partly closed and in the cost basis of what stays open.
 */
export function ledger(executions: Execution[], method: Method = 'fifo', table?: InstrumentTable) {
  const books = new Map<string, OpenPosition>(), realized: Realization[] = [], costs: CostEvent[] = [];
  const pos = new Map<string, number>(), last = new Map<string, number>(), ins = new Map<string, ReturnType<typeof instrumentFor>>();
  const exp = new Map<string, Exposure['bySymbol'][number]>(), gross = new Map<string, { currency: string; maxGrossNotional: number; at: number }>(), unknown = new Set<string>();
  const active = executions.filter(e => e.status !== 'superseded').map((e, i) => ({ e, i })).sort((a, b) => a.e.time - b.e.time || a.i - b.i);
  for (const { e, i } of active) {
    const key = (e.account || '') + '|' + e.symbol, info = instrumentFor(e, table), fid = e.id ?? 'i' + i;
    ins.set(e.symbol, info);
    costs.push({ time: e.time, fillId: fid, symbol: e.symbol, currency: info.currency, exchange: info.exchange, commission: e.commission });
    let b = books.get(key);
    if (!b) books.set(key, b = { symbol: e.symbol, account: e.account || '', qty: 0, basis: 0, lots: [], pointValue: info.pointValue, currency: info.currency, exchange: info.exchange, lastPrice: e.price, lastTime: e.time });
    b.pointValue = info.pointValue; b.currency = info.currency; b.lastPrice = e.price; b.lastTime = e.time;
    let q = e.qty;
    while (q > 1e-12 && b.qty !== 0 && Math.sign(b.qty) === -e.side) {
      const dir = Math.sign(b.qty) as 1 | -1;
      const lot = method === 'fifo' ? b.lots[0] : { qty: Math.abs(b.qty), price: b.basis, time: b.lots[0]?.time ?? e.time };
      const c = Math.min(q, lot.qty), points = (e.price - lot.price) * dir * c;
      realized.push({ time: e.time, fillId: fid, symbol: e.symbol, account: e.account || '', direction: dir, qty: c, open: lot.price, close: e.price, points, pnl: info.pointValue == null ? null : points * info.pointValue, currency: info.currency, exchange: info.exchange });
      if (method === 'fifo') { lot.qty = r9(lot.qty - c); if (lot.qty <= 1e-12) b.lots.shift(); }
      else { const left = r9(Math.abs(b.qty) - c); b.lots = left > 0 ? [{ qty: left, price: b.basis, time: lot.time }] : []; }
      b.qty = r9(b.qty + e.side * c); q = r9(q - c);
    }
    if (q > 1e-12) { // opens or adds
      if (method === 'fifo') b.lots.push({ qty: q, price: e.price, time: e.time });
      else { const held = Math.abs(b.qty), avg = held ? (held * b.basis + q * e.price) / (held + q) : e.price; b.lots = [{ qty: held + q, price: avg, time: b.lots[0]?.time ?? e.time }]; }
      b.qty = r9(b.qty + e.side * q);
    }
    const lotQty = b.lots.reduce((a, l) => a + l.qty, 0);
    b.basis = lotQty ? b.lots.reduce((a, l) => a + l.qty * l.price, 0) / lotQty : 0;
    // Exposure after this fill: the symbol's net position (all accounts) at this fill's price.
    const net = r9((pos.get(e.symbol) || 0) + e.side * e.qty); pos.set(e.symbol, net); last.set(e.symbol, e.price);
    let x = exp.get(e.symbol); if (!x) exp.set(e.symbol, x = { symbol: e.symbol, maxPosition: 0, at: e.time, currency: info.currency, maxNotional: info.pointValue == null ? null : 0 });
    if (Math.abs(net) > x.maxPosition) { x.maxPosition = Math.abs(net); x.at = e.time; }
    if (info.pointValue == null) { unknown.add(e.symbol); x.maxNotional = null; } else if (x.maxNotional != null) x.maxNotional = Math.max(x.maxNotional, Math.abs(net) * e.price * info.pointValue);
    if (info.currency && info.pointValue != null) {
      let total = 0; for (const [s, p] of pos) { const k = ins.get(s)!; if (k.currency === info.currency && k.pointValue != null) total += Math.abs(p) * last.get(s)! * k.pointValue; }
      const g = gross.get(info.currency); if (!g || total > g.maxGrossNotional) gross.set(info.currency, { currency: info.currency, maxGrossNotional: total, at: e.time });
    }
  }
  const open = [...books.values()].filter(b => b.qty !== 0);
  const exposure: Exposure = { bySymbol: [...exp.values()], byCurrency: [...gross.values()].sort((a, b) => a.currency.localeCompare(b.currency)), unknown: [...unknown].sort() };
  return { realized, costs, open, exposure, method };
}
export type Mark = { price: number; time: number | null; source: string };
/** Unrealized result of open positions at the given marks (by symbol). No mark or multiplier → pnl null (never a guess). */
export function unrealized(open: OpenPosition[], marks: Record<string, Mark | undefined>) {
  return open.map(p => {
    const m = marks[p.symbol], points = m ? (m.price - p.basis) * p.qty : null;
    return { symbol: p.symbol, account: p.account, qty: p.qty, basis: p.basis, mark: m?.price ?? null, markTime: m?.time ?? null, markSource: m?.source ?? null, points, pnl: points == null || p.pointValue == null ? null : points * p.pointValue, currency: p.currency };
  });
}
export type DayRow = { day: string; currency: string; realized: number; commission: number | null; net: number | null; closes: number; commissionUnknown: number };
/**
 * Realized results by day and currency. A closing fill counts on its day; every fill's commission is charged on the day
 * of that fill. Unknown multiplier/currency: left out and counted in withheld. dayOf(ms, exchange) names the day.
 */
export function dailyResults(L: ReturnType<typeof ledger>, dayOf: (ms: number, exchange: string | null) => string = ms => new Date(ms).toISOString().slice(0, 10)) {
  const rows = new Map<string, DayRow>(); let withheld = 0;
  const row = (day: string, currency: string) => { const k = currency + '|' + day; let r = rows.get(k); if (!r) rows.set(k, r = { day, currency, realized: 0, commission: 0, net: 0, closes: 0, commissionUnknown: 0 }); return r; };
  for (const x of L.realized) { if (x.pnl == null || x.currency == null) { withheld++; continue; } const r = row(dayOf(x.time, x.exchange), x.currency); r.realized += x.pnl; r.closes++; }
  for (const c of L.costs) {
    if (c.currency == null) continue; // instrument unknown: its fills' results are withheld, so are their costs
    const r = row(dayOf(c.time, c.exchange), c.currency);
    if (c.commission == null) { r.commissionUnknown++; r.commission = null; } else if (r.commission != null) r.commission += c.commission;
  }
  for (const r of rows.values()) r.net = r.commission == null ? null : r.realized - r.commission;
  return { rows: [...rows.values()].sort((a, b) => a.currency.localeCompare(b.currency) || a.day.localeCompare(b.day)), withheld };
}
/** Largest fall from a running peak of a cumulative series that starts at 0 (JOURNAL.md#drawdown). */
export function drawdown(values: number[]) {
  let run = 0, peak = 0, peakAt = -1, max = 0, from = -1, to = -1;
  values.forEach((v, i) => { run += v; if (run > peak) { peak = run; peakAt = i; } if (peak - run > max) { max = peak - run; from = peakAt; to = i; } });
  return { max, peakIndex: from, troughIndex: to, current: peak - run, total: run };
}

// ---- FX: user-entered dated rates (never a market source) ---------------------------------------------------------
export type FxRate = { currency: string; date: string; usdPer: number; note?: string };
/** Valid rates (3-letter code, YYYY-MM-DD, positive) and the problems with the rest. */
export function validFx(table: any[]): { rates: FxRate[]; problems: string[] } {
  const rates: FxRate[] = [], problems: string[] = [];
  (Array.isArray(table) ? table : []).forEach((r, i) => {
    const c = String(r?.currency || '').toUpperCase(), d = String(r?.date || ''), v = Number(r?.usdPer);
    if (!/^[A-Z]{3}$/.test(c) || c === 'USD') problems.push('row ' + (i + 1) + ': currency must be a 3-letter code other than USD');
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z'))) problems.push('row ' + (i + 1) + ': date must be YYYY-MM-DD');
    else if (!(v > 0) || !Number.isFinite(v)) problems.push('row ' + (i + 1) + ': rate must be a positive number of USD per 1 ' + c);
    else rates.push({ currency: c, date: d, usdPer: v, note: r.note ? String(r.note).slice(0, 200) : undefined });
  });
  return { rates: rates.sort((a, b) => a.currency.localeCompare(b.currency) || a.date.localeCompare(b.date)), problems };
}
/** Rate for `currency` on `day`: the entry with the latest date on or before the day. USD = 1. None → null. */
export function fxRate(currency: string, day: string, rates: FxRate[]): { usdPer: number; date: string | null } | null {
  if (currency === 'USD') return { usdPer: 1, date: null };
  let best: FxRate | null = null;
  for (const r of rates) if (r.currency === currency && r.date <= day && (!best || r.date > best.date)) best = r;
  return best ? { usdPer: best.usdPer, date: best.date } : null;
}
/** Day rows in USD with the user's rates. A day/currency without a rate is listed in missing and left out of the USD total. */
export function daysInUsd(rows: DayRow[], rates: FxRate[], field: 'net' | 'realized' = 'net') {
  const days = new Map<string, { day: string; usd: number; parts: { currency: string; amount: number; usdPer: number; rateDate: string | null }[] }>(), missing: { day: string; currency: string }[] = [];
  let total = 0, unknownCost = 0;
  for (const r of rows) {
    const amount = r[field]; if (amount == null) { unknownCost++; continue; }
    const fx = fxRate(r.currency, r.day, rates); if (!fx) { missing.push({ day: r.day, currency: r.currency }); continue; }
    let d = days.get(r.day); if (!d) days.set(r.day, d = { day: r.day, usd: 0, parts: [] });
    const usd = amount * fx.usdPer; d.usd += usd; d.parts.push({ currency: r.currency, amount, usdPer: fx.usdPer, rateDate: fx.date }); total += usd;
  }
  return { days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)), missing, total, unknownCost };
}

// ---- review: tags, replay links -------------------------------------------------------------------------------------
export type Review = { tags: string[]; note: string; screenshots: { id: string; name: string; type: string; bytes: number; sha256: string; addedAt: number }[]; updatedAt: number };
/** "a, b ,A" → ['a', 'b'] (trimmed, case-insensitive duplicates removed, ≤ 20 tags of ≤ 40 characters). */
export function parseTags(text: string) {
  const out: string[] = [], seen = new Set<string>();
  for (const t of text.split(/[,;\n]/)) { const x = t.trim().replace(/\s+/g, ' ').slice(0, 40); if (x && !seen.has(x.toLowerCase())) { seen.add(x.toLowerCase()); out.push(x); } }
  return out.slice(0, 20);
}
/**
 * Where to replay a trade: the recorded instrument with the trade's symbol (Rithmic recordings first, then Schwab;
 * simulated recordings are never offered for real fills), from 2 minutes before entry to 2 minutes after exit.
 * days = UTC recording days the range touches; missingDays = those not recorded for that instrument.
 */
export function replayLink(trip: { symbol: string; entryTime: number; exitTime: number }, catalog: { day: string; source: string; instrument: string }[], padMs = 120000) {
  const fromMs = trip.entryTime - padMs, toMs = trip.exitTime + padMs, days: string[] = [];
  for (let d = Date.UTC(new Date(fromMs).getUTCFullYear(), new Date(fromMs).getUTCMonth(), new Date(fromMs).getUTCDate()); d <= toMs; d += 86400e3) days.push(new Date(d).toISOString().slice(0, 10));
  for (const source of ['rithmic', 'schwab']) {
    const hits = catalog.filter(c => c.source === source && c.instrument.split(':')[1] === trip.symbol);
    const keys = [...new Set(hits.map(c => c.instrument))];
    for (const key of keys) {
      const have = new Set(hits.filter(c => c.instrument === key).map(c => c.day)), covered = days.filter(d => have.has(d));
      if (covered.length) return { source, key, fromUs: fromMs * 1000, toUs: toMs * 1000, days, missingDays: days.filter(d => !have.has(d)) };
    }
  }
  return null;
}

// ---- export ----------------------------------------------------------------------------------------------------------
/** RFC 4180 CSV. Text cells that a spreadsheet would run as a formula (=, +, -, @ first) get a leading apostrophe; numbers stay numbers. */
export function toCsv(rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    if (v == null) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
const iso = (ms: number) => new Date(ms).toISOString();
export function tradesCsv(trips: RoundTrip[], reviews: Record<string, Review | undefined> = {}) {
  return toCsv([['trade_id', 'account', 'symbol', 'direction', 'qty', 'entry_time_utc', 'exit_time_utc', 'entry', 'exit', 'points', 'pnl', 'commission', 'net', 'currency', 'fills', 'tags', 'note'],
    ...trips.map(t => [t.id, t.account, t.symbol, t.direction > 0 ? 'long' : 'short', t.qty, iso(t.entryTime), iso(t.exitTime), t.entry, t.exit, r9(t.points), t.pnl, t.commission, t.net, t.currency, t.fills, (reviews[t.id]?.tags || []).join('; '), reviews[t.id]?.note || ''])]);
}
export function daysCsv(rows: DayRow[], rates: FxRate[]) {
  return toCsv([['day', 'currency', 'closes', 'realized', 'commission', 'net', 'usd_per_unit', 'rate_date', 'net_usd'],
    ...rows.map(r => { const fx = fxRate(r.currency, r.day, rates); return [r.day, r.currency, r.closes, r.realized, r.commission, r.net, fx?.usdPer ?? null, fx?.date ?? (r.currency === 'USD' ? '' : 'no rate'), fx && r.net != null ? r9(r.net * fx.usdPer) : null]; })]);
}
/** Everything in the journal plus the computed results, as one JSON document (schema tradedesk-journal-export/1). */
export function exportBundle(saved: any, computed: { method: Method; trips: RoundTrip[]; days: DayRow[]; exposure: Exposure }, now = Date.now()) {
  return { schema: 'tradedesk-journal-export/1', exportedAt: iso(now), note: 'Local export made by the user. Times are UTC ISO 8601; amounts are in each row\'s currency; USD conversions use the user-entered FX table only.',
    settings: saved.settings || {}, imports: saved.imports || [], executions: saved.executions || [], reviews: saved.reviews || {}, analysis: saved.analysis || [],
    // Step 9b: kept apart from executions and every computed result below; every record is hypothetical.
    hypothetical: { label: 'Hypothetical — scenarios and imported backtest results; not real trades or fills, not in any result above', scenarios: saved.scenarios || [], backtests: saved.backtests || [] },
    computed: { method: computed.method, trades: computed.trips, days: computed.days, exposure: computed.exposure } };
}

// =====================================================================================================================
// Step 9b (October 21, F16.04): hypothetical reward/risk scenarios, what-ifs on journal trades and the imported
// backtest book compared with real trades. Rules: docs/JOURNAL.md#hypothetical (written before this code). Nothing here
// touches executions or any real result: every value is labelled hypothetical and kept apart.
// =====================================================================================================================
export { scenarioResult, readBacktestExport, ruleKey, HYPOTHETICAL };

export type ScenarioInput = { entry: number; stop: number; target: number; qty?: number; feePerSide?: number | null; pointValue?: number | null; tickSize?: number | null };
export type ScenarioResult = { hypothetical: true; side: 'long' | 'short'; direction: 1 | -1; risk: number; reward: number; riskTicks: number | null; rewardTicks: number | null; ratio: number;
  riskValue: number | null; rewardValue: number | null; netRatio: number | null; breakEven: number | null; neverBreaksEven: boolean; fees: number | null; basis: string } | { error: string };
/** Typed wrapper of the shared scenario rule (docs/JOURNAL.md#scenario). */
export function scenario(i: ScenarioInput): ScenarioResult { return scenarioResult(i as any) as ScenarioResult; }

export type DrawingScenario = { id: string; symbol: string; exchange: string; tickSize: number; entry: number; stop: number; target: number; label: string };
/**
 * Reward/risk drawings of a parsed annotation text (parseAnnotations of the chart's "Copy selected drawing" or a drawings file): points 1/2/3 are
 * entry/stop/target at the file's prices (docs/JOURNAL.md#scenario). Drawings without a target are listed in problems.
 */
export function drawingScenarios(p: ParsedAnnotations | { error: string } | null): { list: DrawingScenario[]; problems: string[] } {
  if (!p) return { list: [], problems: ['no drawing copied: select a reward/risk drawing on a chart and use Drawings → Copy selected drawing'] };
  if ('error' in p) return { list: [], problems: [p.error] };
  const list: DrawingScenario[] = [], problems = [...p.problems], inst = p.instrument;
  const price = (tick: number) => Number((tick * inst.tickSize).toFixed(10));
  p.drawings.forEach((d, k) => {
    if (d.type !== 'rr') return;
    if (d.points.length < 3) { problems.push('reward/risk drawing ' + (k + 1) + ' has no target'); return; }
    const [e, s, t] = d.points.map(x => price(x.tick));
    list.push({ id: d.id, symbol: inst.symbol, exchange: inst.exchange, tickSize: inst.tickSize, entry: e, stop: s, target: t, label: inst.symbol + ' entry ' + e + ' · stop ' + s + ' · target ' + t });
  });
  if (!list.length && !problems.length) problems.push('the copied drawings hold no reward/risk drawing');
  return { list, problems };
}

/** The price path during a trade: exact prints, or the lowest/highest price entered by the user (order unknown). */
export type PricePath = { kind: 'prints'; points: [number, number][]; source: string } | { kind: 'range'; low: number; high: number; source: string };
/**
 * Prints of a trade tape between two times (ms), as prices; null unless the tape covers the whole range (its first print
 * at or before `fromMs`, its last at or after `toMs`). Cancelled prints are left out.
 */
export function pathFromTape(tape: { length: number; time: ArrayLike<number>; tick: ArrayLike<number>; flags: ArrayLike<number> } | null | undefined, toPrice: (tick: number) => number, fromMs: number, toMs: number, source: string): PricePath | null {
  if (!tape || !tape.length || tape.time[0] > fromMs * 1000 || tape.time[tape.length - 1] < toMs * 1000) return null;
  const points: [number, number][] = [];
  for (let i = 0; i < tape.length; i++) { const t = tape.time[i]; if (t < fromMs * 1000) continue; if (t > toMs * 1000) break; if (tape.flags[i] & FLAG.CANCELLED) continue; points.push([t / 1000, toPrice(tape.tick[i])]); }
  return { kind: 'prints', points, source };
}

export type WhatIf = { hypothetical: true; qty: number; entry: number; stop: number | null; target: number | null; outcome: 'as-traded' | 'stop' | 'target' | 'range' | 'unknown';
  exitPrice: number | null; exitTime: number | null; points: number | null; result: number | null; range: [number | null, number | null] | null; commission: number | null; basis: 'net' | 'gross' | 'none';
  riskValue: number | null; r: number | null; real: number | null; realBasis: 'net' | 'gross' | 'none'; pathSource: string | null; note: string } | { error: string };
/**
 * What-if on a real round trip (docs/JOURNAL.md#what-if): one entry at the trade's average entry, quantity qty (default
 * the contracts traded), optional new stop/target decided by the price path; exits at the stop/target exactly or, if
 * neither is hit, at the trade's average exit. The real trade is returned beside it, unchanged.
 */
export function whatIfTrade(trip: RoundTrip, o: { qty?: number | null; stop?: number | null; target?: number | null } = {}, path: PricePath | null = null): WhatIf {
  const traded = trip.traded ?? trip.qty, q = o.qty == null ? traded : o.qty, d = trip.direction, A = trip.entry;
  const stop = o.stop ?? null, target = o.target ?? null;
  if (!(Number.isFinite(q) && q > 0)) return { error: 'quantity must be positive' };
  if (stop != null && !(Number.isFinite(stop) && (d > 0 ? stop < A : stop > A))) return { error: 'the stop must be ' + (d > 0 ? 'below' : 'above') + ' the average entry ' + Number(A.toFixed(6)) + ' for a ' + (d > 0 ? 'long' : 'short') };
  if (target != null && !(Number.isFinite(target) && (d > 0 ? target > A : target < A))) return { error: 'the target must be ' + (d > 0 ? 'above' : 'below') + ' the average entry ' + Number(A.toFixed(6)) + ' for a ' + (d > 0 ? 'long' : 'short') };
  if (path?.kind === 'range') {
    const lo = Math.min(A, trip.exit), hi = Math.max(A, trip.exit);
    if (!(path.low <= lo && path.high >= hi)) return { error: 'the lowest/highest prices must include the entry and exit prices (' + Number(lo.toFixed(6)) + '–' + Number(hi.toFixed(6)) + ')' };
  }
  const pv = trip.pointValue ?? null, commission = trip.commission == null ? null : r9(trip.commission * q / traded);
  const basis: 'net' | 'gross' | 'none' = pv == null ? 'none' : commission == null ? 'gross' : 'net';
  const resultAt = (exit: number) => { const pts = r9((exit - A) * d); return { pts, value: pv == null ? null : Math.round(((exit - A) * d * q * pv - (commission ?? 0)) * 1e6) / 1e6 }; };
  const stopHit = (p: number) => stop != null && (d > 0 ? p <= stop : p >= stop), targetHit = (p: number) => target != null && (d > 0 ? p >= target : p <= target);
  let outcome: 'as-traded' | 'stop' | 'target' | 'range' | 'unknown' = 'as-traded', exitPrice: number | null = trip.exit, exitTime: number | null = trip.exitTime, range: [number | null, number | null] | null = null, note = '';
  if (stop != null || target != null) {
    if (!path) { outcome = 'unknown'; exitPrice = null; exitTime = null; note = 'no price path for this trade: open a market or replay of ' + trip.symbol + ' covering it, or enter its lowest/highest price'; }
    else if (path.kind === 'prints') {
      for (const [t, p] of path.points) {
        if (t < trip.entryTime || t > trip.exitTime) continue;
        if (stopHit(p)) { outcome = 'stop'; exitPrice = stop; exitTime = t; break; }
        if (targetHit(p)) { outcome = 'target'; exitPrice = target; exitTime = t; break; }
      }
      note = outcome === 'as-traded' ? 'neither hit before the real exit' : outcome + ' hit by the print at ' + new Date(exitTime!).toISOString() + ' (exact; no slippage)';
    } else {
      const s = stop != null && (d > 0 ? path.low <= stop : path.high >= stop), t = target != null && (d > 0 ? path.high >= target : path.low <= target);
      if (s && t) { outcome = 'range'; exitPrice = null; exitTime = null; range = [resultAt(stop!).value, resultAt(target!).value]; note = 'both reached within the entered range: which came first is unknown'; }
      else if (s) { outcome = 'stop'; exitPrice = stop; exitTime = null; note = 'stop reached within the entered range (no slippage)'; }
      else if (t) { outcome = 'target'; exitPrice = target; exitTime = null; note = 'target reached within the entered range'; }
      else note = 'neither reached within the entered range';
    }
  }
  const at = exitPrice == null ? null : resultAt(exitPrice);
  const riskValue = stop == null || pv == null ? null : Math.round((Math.abs(A - stop) * pv * q + (commission ?? 0)) * 1e6) / 1e6;
  const result = at?.value ?? null;
  return { hypothetical: true, qty: q, entry: A, stop, target, outcome, exitPrice, exitTime, points: at?.pts ?? null, result, range, commission, basis, riskValue,
    r: result == null || riskValue == null || !riskValue ? null : result / riskValue, real: trip.net ?? trip.pnl, realBasis: trip.pnl == null ? 'none' : trip.net == null ? 'gross' : 'net', pathSource: path?.source ?? null, note };
}

export type BacktestTrade = { time: number; sample: string; entry: number; exit: number; ticks: number; noCostValue: number | null;
  costed: { status: 'filled' | 'partial' | 'unfilled' | 'unknown'; reason: string | null; quantity: number | null; filled: number; entryFill: number | null; exitFill: number | null; netTicks: number | null; fees: number | null; value: number | null } | null };
export type BacktestBook = { id: string; kind: 'backtest'; label: string; hypothetical: true; formatVersion: number; file: string; sha256: string; contentSha256: string; importedAt: number;
  rule: { id: string | null; name: string; revision: number | null }; market: string; symbol: string; exchange: string | null; bars: string; direction: 1 | -1; horizon: number | null;
  instrument: { tickSize: number | null; pointValue: number | null; currency: string | null; tickValue: number | null }; costs: any; costedInFile: boolean; generatedAt: string | null; problems: { index: number; reason: string }[]; trades: BacktestTrade[] };

/** Totals of a book's trades (one currency: the book's). */
export function bookSummary(b: Pick<BacktestBook, 'trades' | 'instrument' | 'costedInFile'>) {
  const out = { hits: b.trades.length, noCostValue: null as number | null, noCostTicks: 0, filled: 0, partial: 0, unfilled: 0, unknown: 0, costedValue: null as number | null, costedFees: null as number | null, units: 0, withheld: 0 };
  let nv = 0, nvKnown = 0, cv = 0, cf = 0, cKnown = 0;
  for (const t of b.trades) {
    out.noCostTicks = r9(out.noCostTicks + t.ticks); if (t.noCostValue != null) { nv += t.noCostValue; nvKnown++; }
    const c = t.costed; if (!c) continue;
    out[c.status]++;
    if (c.status === 'filled' || c.status === 'partial') { out.units += c.filled; if (c.value == null) out.withheld++; else { cv += c.value; cf += c.fees ?? 0; cKnown++; } }
  }
  if (nvKnown) out.noCostValue = Math.round(nv * 100) / 100;
  if (cKnown) { out.costedValue = Math.round(cv * 100) / 100; out.costedFees = Math.round(cf * 100) / 100; } else if (b.costedInFile && b.instrument.currency && out.filled + out.partial === 0) { out.costedValue = 0; out.costedFees = 0; } // nothing filled: 0, not unknown
  return out;
}

export type CompareRow = { key: string; currency: string | null; realTrades: number; realValue: number | null; realBasis: 'net' | 'gross' | null; costedTrades: number; costedValue: number | null;
  notFilled: number; unknown: number; withheld: number; noCostHits: number; noCostValue: number | null; difference: number | null };
const NO_RULE = '(no rule tag)';
/**
 * Hypothetical (imported backtest books) vs real round trips, by rule, day and instrument, one row per key and currency
 * (docs/JOURNAL.md#comparison). Overlapping signal times of books with the same rule key count once, from the latest import.
 */
export function compareHypothetical(trips: RoundTrip[], reviews: Record<string, Review | undefined>, books: BacktestBook[], dayOf: (ms: number, exchange: string | null) => string) {
  const ruleNames = new Map<string, string>(); for (const b of books) ruleNames.set(b.rule.name.toLowerCase(), b.rule.name);
  const groups = { rule: new Map<string, CompareRow>(), day: new Map<string, CompareRow>(), symbol: new Map<string, CompareRow>() };
  const row = (g: Map<string, CompareRow>, key: string, currency: string | null) => {
    const k = key + '\u0000' + (currency ?? ''); let r = g.get(k);
    if (!r) g.set(k, r = { key, currency, realTrades: 0, realValue: null, realBasis: null, costedTrades: 0, costedValue: null, notFilled: 0, unknown: 0, withheld: 0, noCostHits: 0, noCostValue: null, difference: null });
    return r;
  };
  let realWithheld = 0;
  for (const t of trips) {
    if (t.pnl == null || t.currency == null) { realWithheld++; continue; }
    const v = t.net ?? t.pnl, gross = t.net == null;
    const rules = new Set<string>();
    for (const tag of reviews[t.id]?.tags || []) { const m = /^rule:\s*(.+)$/i.exec(tag); const n = (m ? m[1] : tag).trim().toLowerCase(); if (m || ruleNames.has(n)) rules.add(ruleNames.get(n) ?? (m ? m[1].trim() : tag)); }
    const keys: [Map<string, CompareRow>, string][] = [[groups.day, dayOf(t.exitTime, t.exchange)], [groups.symbol, t.symbol], ...(rules.size ? [...rules].map(n => [groups.rule, n] as [Map<string, CompareRow>, string]) : [[groups.rule, NO_RULE] as [Map<string, CompareRow>, string]])];
    for (const [g, k] of keys) { const r = row(g, k, t.currency); r.realTrades++; r.realValue = Math.round(((r.realValue ?? 0) + v) * 1e6) / 1e6; r.realBasis = gross || r.realBasis === 'gross' ? 'gross' : 'net'; }
  }
  const seen = new Set<string>(); let overlapping = 0;
  for (const b of books.slice().sort((x, y) => y.importedAt - x.importedAt)) {
    const rk = ruleKey(b), cur = b.instrument.currency;
    for (const t of b.trades) {
      const sk = rk + '|' + t.time; if (seen.has(sk)) { overlapping++; continue; } seen.add(sk);
      for (const [g, k] of [[groups.rule, b.rule.name], [groups.day, dayOf(t.time, b.exchange)], [groups.symbol, b.symbol]] as [Map<string, CompareRow>, string][]) {
        const r = row(g, k, cur); r.noCostHits++;
        if (t.noCostValue != null) r.noCostValue = Math.round(((r.noCostValue ?? 0) + t.noCostValue) * 1e6) / 1e6;
        const c = t.costed; if (!c) continue;
        if (c.status === 'unfilled') r.notFilled++; else if (c.status === 'unknown') r.unknown++;
        else if (c.value == null) r.withheld++; else { r.costedTrades++; r.costedValue = Math.round(((r.costedValue ?? 0) + c.value) * 1e6) / 1e6; }
      }
    }
  }
  const done = (g: Map<string, CompareRow>) => [...g.values()].map(r => ({ ...r, difference: r.currency && r.realValue != null && r.costedValue != null ? Math.round((r.realValue - r.costedValue) * 1e6) / 1e6 : null }))
    .sort((a, b) => a.key.localeCompare(b.key) || String(a.currency).localeCompare(String(b.currency)));
  return { byRule: done(groups.rule), byDay: done(groups.day), bySymbol: done(groups.symbol), realWithheld, overlapping, label: 'Hypothetical (backtest) vs real — hypothetical results are simulations, not fills' };
}
/** The comparison as CSV (one table per grouping, a hypothetical marker on every row). */
export function comparisonCsv(c: ReturnType<typeof compareHypothetical>) {
  const rows: (string | number | null)[][] = [['grouping', 'key', 'currency', 'real_trades', 'real_value', 'real_basis', 'hyp_costed_trades', 'hyp_costed_value', 'hyp_not_filled', 'hyp_unknown', 'hyp_withheld', 'hyp_nocost_hits', 'hyp_nocost_value_per_contract', 'difference_real_minus_costed', 'hypothetical']];
  for (const [name, list] of [['rule', c.byRule], ['day', c.byDay], ['instrument', c.bySymbol]] as [string, CompareRow[]][])
    for (const r of list) rows.push([name, r.key, r.currency, r.realTrades, r.realValue, r.realBasis, r.costedTrades, r.costedValue, r.notFilled, r.unknown, r.withheld, r.noCostHits, r.noCostValue, r.difference, 'yes']);
  return toCsv(rows);
}

// =====================================================================================================================
// Hub2 (F15.05 / F16.02): the costed part of analysis records, and original files over 8 MB uploaded in chunks.
// Rules: docs/JOURNAL.md#analysis-costed and #provenance.
// =====================================================================================================================
const money2 = (v: number, cur: string | null) => (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (cur ? ' ' + cur : '');
const priceOf = (tick: number | null, tickSize: number) => tick == null ? '—' : String(Number((tick * tickSize).toFixed(10)));
/**
 * What an analysis record says about its simulated costs, as lines for the panel (hypothetical; never in P&L): the
 * settings, the counts and costed summary (beside the no-cost one), and one line per costed hit. Null without costs.
 */
export function analysisCosted(a: any): { settings: string; summary: string; outOfSample: string | null; hits: string[] } | null {
  if (!a?.costs) return null;
  const c = a.costs, cur = a.currency || null, r = a.costedResults, k = r?.counts || {};
  const settings = 'Hypothetical costs: ' + c.quantity + ' per hit · fee ' + c.feePerUnit + (cur ? ' ' + cur : '') + ' per contract/share per side · slippage ' + c.slippageTicks + ' tick(s) per fill · ' +
    (c.fill === 'through' ? 'fill on trade-through' : 'fill on touch') + ' · delay ' + c.delayBars + ' bar(s)';
  const sum = (s: any) => s ? s.hits + ' costed, avg ' + Number(s.avgTicks).toFixed(2) + ' net ticks, total ' + (s.totalValue == null ? 'value unknown' : money2(s.totalValue, cur)) + (s.totalFees == null ? '' : ', fees ' + money2(s.totalFees, cur)) : 'not in record';
  const summary = r ? (k.filled ?? 0) + ' filled, ' + (k.partial ?? 0) + ' partial, ' + (k.unfilled ?? 0) + ' not filled, ' + (k.unknown ?? 0) + ' unknown · ' + sum(r.all) : 'costed results not in record';
  const hits = (a.hits || []).filter((h: any) => h.costed).map((h: any) => {
    const x = h.costed, when = new Date(h.time / 1000).toISOString().replace('T', ' ').slice(0, 19);
    const head = when + ' · no-cost ' + h.ticks + ' ticks · ' + x.status + (x.status === 'partial' ? ' ' + x.filled + ' of ' + x.quantity : x.status === 'filled' ? ' ' + x.filled : '');
    if (x.status !== 'filled' && x.status !== 'partial') return head + (x.reason ? ' (' + String(x.reason).replace(/-/g, ' ') + ')' : '');
    return head + ': ' + priceOf(x.entryFillTick, a.tickSize) + ' → ' + priceOf(x.exitFillTick, a.tickSize) + ', net ' + x.netTicks + ' ticks, fees ' + (x.fees == null ? '—' : money2(x.fees, cur)) + ', value ' + (x.value == null ? '—' : money2(x.value, cur));
  });
  return { settings, summary, outOfSample: r?.outOfSample ? 'out-of-sample costed: ' + sum(r.outOfSample) : null, hits };
}

/** Originals up to this size travel as text with the save; larger ones are uploaded in chunks first (journal-store.mjs). */
export const INLINE_SOURCE_BYTES = 8 * 1024 * 1024, MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
function base64(bytes: Uint8Array) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }
type Request = (op: string, msg: any, timeoutMs?: number) => Promise<any>;
/**
 * Upload an original file's exact bytes in chunks (journal-save `upload` steps), each with its offset and SHA-256; the
 * server checks the size and the whole file's SHA-256. Resolves to { sha256, bytes } for the save's `source`. A failed
 * upload is aborted (the server removes what it received). Memory: the file's bytes once (for its SHA-256), then one chunk.
 */
export async function uploadOriginal(request: Request, file: Blob, onProgress: (sent: number, total: number) => void = () => {}): Promise<{ sha256: string; bytes: number }> {
  const bytes = file.size;
  if (bytes > MAX_UPLOAD_BYTES) throw Error('The original file is larger than ' + MAX_UPLOAD_BYTES / 1048576 + ' MB and cannot be archived');
  const sha256 = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const begin = (await request('journal-save', { upload: { action: 'begin', sha256, bytes } })).upload;
  if (begin.existing) { onProgress(bytes, bytes); return { sha256, bytes }; }
  const id = begin.uploadId, size = begin.chunkBytes;
  try {
    for (let off = 0; off < bytes; off += size) {
      const chunk = new Uint8Array(await file.slice(off, Math.min(bytes, off + size)).arrayBuffer());
      await request('journal-save', { upload: { action: 'chunk', uploadId: id, offset: off, data: base64(chunk), sha256: hex(await crypto.subtle.digest('SHA-256', chunk)) } }, 120000);
      onProgress(off + chunk.length, bytes);
    }
    await request('journal-save', { upload: { action: 'finish', uploadId: id } }, 120000);
  } catch (e) { await request('journal-save', { upload: { action: 'abort', uploadId: id } }).catch(() => {}); throw e; }
  return { sha256, bytes };
}

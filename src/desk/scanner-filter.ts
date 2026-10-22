// Scanner universe and filters (docs/SCANNER.md#universe, #filters). Pure: the panel passes the status markets and
// the per-row helpers it already has (capability code, real-time tag), so the rules are unit-tested.

export type Universe = 'desk' | 'list' | 'replay';
export type Condition = { key: string; min: number | null; max: number | null };
export type Quality = 'any' | 'priced' | 'trading' | 'realtime';
export type ScanOptions = { universe: Universe; list: string[]; conditions: Condition[]; sources: string[]; needs: string; quality: Quality; text: string };

const pct = (a: number | null | undefined, b: number | null | undefined) => a == null || b == null || !b ? null : (a - b) / b * 100;
export function daysToExpiry(exp: string | null | undefined, now = Date.now()) {
  const d = String(exp || '').replace(/[^0-9]/g, '').slice(0, 8); if (d.length !== 8) return null;
  return Math.ceil((Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) - now) / 86400e3);
}
/** Numeric scanner metrics (the same values as the scanner's columns); null = unknown. */
export const METRICS: Record<string, { label: string; value: (m: any) => number | null }> = {
  chg: { label: 'Chg %', value: m => pct(m.last, m.settle ?? m.open) },
  range: { label: 'Range (ticks)', value: m => m.high != null && m.low != null ? m.high - m.low : null },
  volume: { label: 'Volume', value: m => m.volume ?? null },
  delta: { label: 'Δ', value: m => m.buy != null && m.sell != null ? m.buy - m.sell : null },
  deltaPct: { label: 'Δ %', value: m => m.volume ? (m.buy - m.sell) / m.volume * 100 : null },
  v5: { label: '5m vol', value: m => m.recent?.volume ?? null },
  d5: { label: '5m Δ', value: m => m.recent?.delta ?? null },
  vwap: { label: 'vs VWAP (ticks)', value: m => m.vwap != null && m.last != null ? Math.round(m.last - m.vwap) : null },
  ice: { label: 'ICE', value: m => m.signals?.iceberg ?? 0 },
  swp: { label: 'SWP', value: m => m.signals?.sweep ?? 0 },
  abs: { label: 'ABS', value: m => m.signals?.absorption ?? 0 },
  exp: { label: 'Expires (days)', value: m => daysToExpiry(m.expiration) },
};
export const SOURCES = ['rithmic', 'schwab', 'sim'];
export const CAP_LETTERS = ['T', 'S', 'Q', 'D', 'M', 'H', 'G'];

/** A saved scanner state read with defaults (an older saved scanner is the 'desk' universe with no filters). */
export function readScan(state: any): ScanOptions {
  const num = (v: any) => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
  return {
    universe: ['desk', 'list', 'replay'].includes(state?.universe) ? state.universe : 'desk',
    list: Array.isArray(state?.list) ? state.list.filter((x: any) => typeof x === 'string' && /^[a-z0-9-]+\|[A-Z0-9]+:[A-Z0-9.\-]+$/i.test(x)).slice(0, 60) : [],
    conditions: Array.isArray(state?.conditions) ? state.conditions.filter((c: any) => c && METRICS[c.key]).slice(0, 8).map((c: any) => ({ key: c.key, min: num(c.min), max: num(c.max) })) : [],
    sources: Array.isArray(state?.sources) ? state.sources.filter((s: any) => SOURCES.includes(s)) : [],
    needs: String(state?.needs || '').toUpperCase().split('').filter((c, i, a) => CAP_LETTERS.includes(c) && a.indexOf(c) === i).join(''),
    quality: ['any', 'priced', 'trading', 'realtime'].includes(state?.quality) ? state.quality : 'any',
    text: String(state?.filter || ''),
  };
}
/** Placeholder row for a listed instrument the desk has not reported yet. */
export function waitingRow(id: string) { const [, key] = id.split('|'); const [exchange, symbol] = key.split(':'); return { id, symbol, exchange, description: 'waiting for data', waiting: true, last: null, volume: null, buy: null, sell: null, signals: {} }; }

/** Candidate rows of the universe, then the filters (AND). caps(m) = Data-column code; rt(m) = 'RT' | 'DLY' | ''. */
export function scanRows(markets: any[], o: ScanOptions, caps: (m: any) => string, rt: (m: any) => string) {
  let rows: any[];
  if (o.universe === 'list') { const byId = new Map(markets.map(m => [m.id, m])); rows = o.list.map(id => byId.get(id) || waitingRow(id)); }
  else if (o.universe === 'replay') rows = markets.filter(m => m.id.startsWith('replay-'));
  else rows = markets.filter(m => !m.id.startsWith('replay-'));
  const q = o.text.trim().toUpperCase();
  return rows.filter(m => {
    if (q && !(m.symbol || '').includes(q) && !(m.description || '').toUpperCase().includes(q)) return false;
    if (o.sources.length) { const src = m.id.split('|')[0]; if (!o.sources.includes(src)) return false; }
    for (const c of o.conditions) { const v = METRICS[c.key].value(m); if (v == null || (c.min != null && v < c.min) || (c.max != null && v > c.max)) return false; }
    if (o.needs) { if (m.waiting) return false; const code = caps(m); for (const L of o.needs) if (!code.includes(L)) return false; }
    if (o.quality !== 'any') {
      if (m.last == null) return false;
      if (o.quality === 'trading' && !(m.volume > 0)) return false;
      if (o.quality === 'realtime' && rt(m) === 'DLY') return false;
    }
    return true;
  });
}

// Instrument details (F17.01–F17.03, F18.05, F01): contract identity and expiry with its basis, tick table and tick
// value, quantity unit, currency, the per-source capability matrix with disabled-feature reasons, and the option
// contract policy. Shown from the instrument picker and the scanner. Rules: docs/REFERENCE.md.

import { h, dialog } from './ui';
import { makeInstrument } from '../core/instrument.mjs';
import { instrumentSpec, contractInfo } from '../core/reference.mjs';
import { capabilityMatrix, featureState, FEATURES, assetClass } from '../core/capabilities.mjs';
import { optionPolicy } from '../core/contract-policy.mjs';

const STATE_TEXT: Record<string, string> = { yes: 'yes', entitlement: 'if entitled', conditional: 'conditional', 'not-implemented': 'not used', no: 'no', synthetic: 'synthetic', recorded: 'as recorded', unknown: 'unknown' };

/** The reference fields of a search row or a desk instrument as one desk instrument object. */
export function instFromRow(row: any) {
  const inst: any = makeInstrument(row.exchange, row.symbol, { description: row.description, product: row.product || undefined, type: row.type, expiration: row.expiration || null, currency: row.currency || undefined,
    pointValue: Number(row.pointValue) || undefined, underlying: row.underlying || null, putCall: row.putCall || null, strike: row.strike ?? null, source: row.source || 'reference data' } as any);
  return inst;
}

/** Capability source of a market id ('rithmic|CME:ESZ6', 'replay-3|CME:ESZ6') and, for replays, the recorded source. */
export function sourceOf(id: string, status: any) {
  const source = id.split('|')[0];
  if (!source.startsWith('replay-')) return { source, recordedFrom: null as string | null };
  const r = (status?.replays || []).find((x: any) => x.group === source);
  return { source, recordedFrom: (r?.source as string) || null };
}

/** Observed facts for the matrix from the 1 Hz status (source aggregation, the market's book/MBO state). */
export function observedFor(id: string | null, status: any) {
  if (!id) return {};
  const m = (status?.markets || []).find((x: any) => x.id === id), src = status?.sources?.[id.split('|')[0]];
  const out: any = { aggregated: typeof src?.aggregated === 'boolean' ? src.aggregated : undefined, book: m?.book, mbo: m?.mbo };
  const f = id.startsWith('schwab|') ? src?.facts : null; // Schwab entitlement/data facts (server/desk/schwab.mjs 'SCAP')
  if (f) {
    const sym = id.split(':').slice(1).join(':');
    Object.assign(out, { level2: f.level2 ?? null, login: f.login ?? null, mktData: f.mktData ?? null, securityStatus: f.quotes?.[sym]?.status ?? null, books: f.books?.[sym] ?? null });
    if (typeof f.delayed?.[sym] === 'boolean') out.delayed = f.delayed[sym];
    if (f.hours) { const p: any = f.hours.products?.['equity:EQ']; out.hours = { source: f.hours.source, date: f.hours.date, reason: f.hours.reason, phase: p?.phase ?? null, name: p?.name ?? null }; }
  }
  return out;
}
/** Schwab real-time / delayed label for a market id from the status facts ('RT', 'DLY' or ''). */
export function realtimeTag(id: string, status: any) {
  if (!id.startsWith('schwab|')) return '';
  const d = status?.sources?.schwab?.facts?.delayed?.[id.split(':').slice(1).join(':')];
  return d === true ? 'DLY' : d === false ? 'RT' : '';
}

/** Option policy for an option row/instrument (null for non-options). */
export function policyFor(inst: any, source: string) {
  if (!inst.putCall) return null;
  const kind = source === 'schwab' ? (/^(SPX|SPXW|XSP|NDX|NDXP|RUT|RUTW|VIX|VIXW)$/.test(String(inst.root || inst.underlying || '').toUpperCase()) ? 'index' : 'equity') : 'future';
  const under = inst.underlying ? makeInstrument(inst.exchange, String(inst.underlying)) : null;
  return optionPolicy({ kind, optionRoot: inst.root, expiry: inst.expiration, multiplier: inst.source === 'builtin' || inst.source === 'default' ? undefined : inst.pointValue, underlyingPointValue: under?.source === 'builtin' ? under.pointValue : undefined } as any);
}

export function instrumentDetails(inst: any, source: string, opts: { recordedFrom?: string | null; observed?: any; doc?: Document } = {}) {
  const doc = opts.doc || document, spec: any = instrumentSpec(inst), m: any = capabilityMatrix(source, inst, opts.observed || {}, opts.recordedFrom || null);
  const row = (k: string, v: any) => v == null || v === '' ? null : h('tr', { doc }, h('th', { doc }, k), h('td', { doc }, String(v)));
  const c = spec.contract;
  const ident = h('table', { class: 'grid info-grid', doc },
    row('Instrument', inst.symbol + ' · ' + inst.exchange + ' · ' + (inst.description || '')),
    row('Asset', assetClass(inst) + (inst.type ? ' (' + inst.type + ')' : '')),
    c && c.kind === 'future' ? row('Contract', c.status === 'ambiguous' ? 'ambiguous: ' + c.candidates.map((x: any) => x.label + (x.expired ? ' (expired)' : '')).join(' or ') : c.label + (c.status === 'expired' ? ' — expired' : '')) : null,
    c && c.expiry ? row('Last trading day', c.expiry + ' — ' + c.expiryBasis) : null,
    row('Currency', inst.currency), row('Price unit', spec.priceUnit), row('Point value', spec.pointValue + ' ' + inst.currency + ' per 1.0 price'),
    row('Tick', spec.tickTable.map((b: any) => b.tick + (b.from || b.to ? ' [' + (b.from ?? '−∞') + ', ' + (b.to ?? '∞') + ')' : '')).join(' · ') + (spec.variableTick ? ' (variable tick)' : '')),
    row('Tick value', spec.tickValueText), row('Notation', spec.fraction === 'treasury' ? "points'32nds (e.g. 112'16.5 = 112 + 16.5/32)" : spec.fraction === 'eighths' ? "cents'eighths available (445'2 = 445.25); shown as decimals" : 'decimal'),
    row('Quantity', spec.quantity.unit + (spec.quantity.roundLot ? ' (round lot ' + spec.quantity.roundLot + ')' : '') + ' — ' + spec.quantity.note),
    row('Specification basis', spec.basis));
  const warn = [...(c?.warnings || [])];
  const caps = h('table', { class: 'grid info-grid caps', doc }, h('tr', { doc }, h('th', { doc }, 'Capability (' + source + (opts.recordedFrom ? ' ← ' + opts.recordedFrom : '') + ')'), h('th', { doc }, 'State'), h('th', { doc }, 'Why')),
    ...m.rows.map((r: any) => h('tr', { class: 'cap-' + r.state, doc }, h('td', { doc }, r.label), h('td', { doc }, STATE_TEXT[r.state] || r.state), h('td', { class: 'dim', doc }, r.reason))));
  const feats = h('table', { class: 'grid info-grid feats', doc }, h('tr', { doc }, h('th', { doc }, 'Desk feature'), h('th', { doc }, 'State'), h('th', { doc }, 'Reason')),
    ...Object.keys(FEATURES).map(k => { const f = featureState(m, k); return h('tr', { class: 'feat-' + f.state, doc }, h('td', { doc }, (FEATURES as any)[k].label), h('td', { doc }, f.state), h('td', { class: 'dim', doc }, f.reason)); }));
  const pol: any = policyFor(inst, opts.recordedFrom || source);
  const policy = pol ? h('table', { class: 'grid info-grid', doc },
    row('Exercise', (pol.exercise.value || 'unknown') + ' — ' + pol.exercise.basis),
    row('Settlement', (pol.settlement.value || 'unknown') + (pol.settlement.time ? ' (' + (pol.settlement.time === 'A' ? 'AM' : 'PM') + ')' : '') + ' — ' + pol.settlement.basis),
    row('Expiry', (pol.expiry.date || 'unknown') + (pol.expiry.instantMs != null ? ' ' + new Date(pol.expiry.instantMs).toISOString().replace('.000Z', 'Z') + ' (' + pol.expiry.zone + ')' : '') + ' — ' + pol.expiry.basis),
    row('Multiplier', (pol.multiplier.value ?? 'unknown') + ' — ' + pol.multiplier.basis), row('Deliverable', (pol.deliverable.value || 'unknown') + ' — ' + pol.deliverable.basis),
    row('Status', pol.status + (pol.adjusted ? ' · adjusted contract' : ''))) : null;
  if (pol) warn.push(...pol.warnings);
  return h('div', { class: 'instrument-info', doc }, ident, warn.length ? h('ul', { class: 'warn info-warn', doc }, ...warn.map(w => h('li', { doc }, w))) : null,
    policy ? h('h4', { doc }, 'Option contract policy') : null, policy, h('h4', { doc }, 'Data capabilities'), caps, h('h4', { doc }, 'What the desk can show'), feats);
}

const LABEL_WORDS: Record<string, string> = { peRatio: 'P/E', pegRatio: 'PEG', pbRatio: 'P/B', prRatio: 'P/S', pcfRatio: 'P/CF', eps: 'EPS', epsTTM: 'EPS (trailing 12 months)', divYield: 'Dividend yield', divAmount: 'Dividend', '52WeekHigh': '52-week high', '52WeekLow': '52-week low', nAV: 'NAV' };
/** Schwab's field name in plain words: peRatio → P/E, dividendAmount → Dividend Amount. */
export function detailLabel(key: string) { return LABEL_WORDS[key] || key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()); }
/** A value as shown: times (…Time, in ms since 1970) in New York; numbers as sent; yes / no. */
export function detailValue(key: string, v: any) {
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number' && /(Time|Date)$/.test(key) && v > 1e11) return new Date(v).toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false }) + ' New York';
  return String(v);
}
/** Schwab's quote nodes and company fundamentals for a stock (schwab-details), one table per node; a node Schwab did not send is left out. */
export function schwabDetails(d: any, doc: Document = document): HTMLElement {
  const node = (title: string, o: any) => { const keys = Object.keys(o || {}); return keys.length ? [h('h4', { doc }, title), h('table', { class: 'grid info-grid', doc }, ...keys.map(k => h('tr', { doc }, h('td', { doc }, detailLabel(k)), h('td', { doc }, detailValue(k, o[k])))))] : []; };
  // Forex: Schwab's 52-week figures equal the day's high and low (seen November 3 on three pairs), so they are not shown as 52 weeks.
  const quote = d.assetMainType === 'FOREX' ? Object.fromEntries(Object.entries(d.quote || {}).filter(([k]) => !/^52Week/.test(k))) : d.quote;
  return h('div', { class: 'schwab-details', doc },
    ...node('Instrument', Object.fromEntries(Object.entries({ assetMainType: d.assetMainType, assetSubType: d.assetSubType, quoteType: d.quoteType, realtime: d.realtime }).filter(([, v]) => v != null && v !== ''))),
    ...node(['FUTURE', 'FOREX'].includes(d.assetMainType) ? 'Reference' : 'Company', d.reference), ...node('Regular session', d.regular), ...node('Extended hours', d.extended), ...node('Quote', quote),
    ...node('Fundamentals', d.fundamental), ...node('Company fundamentals', d.company), ...node('ETF indicative value', d.indicative));
}

/**
 * A row from Schwab's search that can't go on a chart or a watchlist, so it shows Schwab's details only: a pair with a # (no quote), or text with a slash that
 * is not a stock or a market's row. A stock or ETF written with a slash (BRK/B) is a market like any other, and so are a future's row and a pair's, which
 * carry their exchange and the desk's name (CME, ESZ6; FX, EUR/USD).
 */
export const quoteOnlyRow = (row: any, source: string | undefined) => source === 'schwab' && ((String(row?.symbol ?? '').includes('/') && row?.type !== 'Stock' && row?.type !== 'ETF' && row?.exchange !== 'FX') || (row?.exchange === 'US' && (row?.type === 'Future' || row?.type === 'Forex')));
/** Open the details dialog for a market id or a search row. `request`: the desk connection, for Schwab's details on a stock. */
export async function showInstrumentInfo(target: { id?: string; row?: any; source?: string }, status: any, doc: Document = document, request?: (op: string, args: any, ms?: number) => Promise<any>) {
  let inst: any, source: string, recordedFrom: string | null = null, observed: any = {};
  if (target.id) {
    const key = target.id.split('|')[1], i = key.indexOf(':'), m = (status?.markets || []).find((x: any) => x.id === target.id);
    inst = makeInstrument(key.slice(0, i), key.slice(i + 1), m ? { description: m.description, expiration: m.expiration } as any : {});
    if (m) Object.assign(inst, { tickSize: m.tickSize, priceDecimals: m.priceDecimals, display: m.display });
    ({ source, recordedFrom } = sourceOf(target.id, status)); observed = observedFor(target.id, status);
  } else if (quoteOnlyRow(target.row, target.source)) {
    const note = h('div', { class: 'dim', doc }, 'Details from Schwab. This can\'t go on a chart or a watchlist yet.'), more = h('div', { class: 'dim', doc }, 'Loading Schwab details…'), body = h('div', { doc }, note, more);
    if (request) void request('schwab-details', { symbol: target.row.symbol }, 20000).then((r: any) => body.replaceChildren(note, r.details?.assetMainType || Object.keys(r.details?.quote || {}).length ? schwabDetails(r.details, doc) : h('div', { class: 'dim', doc }, 'Schwab has no quote for ' + target.row.symbol + '.'))).catch((e: any) => { more.textContent = 'Schwab details: ' + String(e?.message || e); });
    await dialog('Instrument — ' + target.row.symbol, body, [{ id: 'close', label: 'Close' }], doc);
    return;
  } else { inst = instFromRow(target.row); source = target.source || 'rithmic'; }
  const body = instrumentDetails(inst, source, { recordedFrom, observed, doc });
  if (request && source === 'schwab' && (inst.exchange === 'US' || assetClass(inst) === 'future' || assetClass(inst) === 'forex')) {
    const more = h('div', { class: 'dim', doc }, 'Loading Schwab details…'); body.append(more);
    void request('schwab-details', inst.exchange === 'US' || inst.exchange === 'FX' ? { symbol: inst.symbol } : { symbol: inst.symbol, exchange: inst.exchange }, 20000).then((r: any) => more.replaceWith(schwabDetails(r.details, doc))).catch((e: any) => { more.textContent = 'Schwab details: ' + String(e?.message || e); });
  }
  await dialog('Instrument — ' + inst.symbol, body, [{ id: 'close', label: 'Close' }], doc);
}
/** One-line contract label for lists: "Dec 2026 · last trade 2026-12-18 (est.)". */
export function contractLine(symbol: string, exchange: string, expiration?: string | null) {
  const c: any = contractInfo(symbol, { exchange, ref: expiration ? { expiration } : null });
  if (c.kind !== 'future') return '';
  if (c.status === 'ambiguous') return 'year ambiguous: ' + c.candidates.map((x: any) => x.label).join(' / ');
  return c.label + (c.expiry ? ' · last trade ' + c.expiry + (c.expiryBasis === 'reference data' ? '' : ' (est.)') : '') + (c.status === 'expired' ? ' · expired' : '');
}

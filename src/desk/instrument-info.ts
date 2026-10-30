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
    Object.assign(out, { level2: f.level2 ?? null, login: f.login ?? null, mktData: f.mktData ?? null, securityStatus: f.quotes?.[sym]?.status ?? null });
    if (typeof f.delayed?.[sym] === 'boolean') out.delayed = f.delayed[sym];
    if (f.hours) { const p: any = f.hours.products?.['equity:EQ']; out.hours = { source: f.hours.source, date: f.hours.date, reason: f.hours.reason, phase: p?.phase ?? null, name: p?.name ?? null }; }
  }
  const a = id.startsWith('alpaca|') ? src?.facts : null; // Alpaca feed/plan facts and this symbol's side-inference counts (server/desk/alpaca.mjs 'SCAP')
  if (a) {
    const sym = id.split(':').slice(1).join(':');
    Object.assign(out, { feed: a.feed ?? null, plan: a.plan ?? null, side: a.side ?? null, refused: a.refused?.[sym] ?? null, symbolLimit: a.symbolLimit ?? null, sideStats: a.sideStats?.[sym] ?? null });
  }
  return out;
}
/** Schwab real-time / delayed label for a market id from the status facts ('RT', 'DLY' or ''); Alpaca: the feed ('IEX', 'SIP', 'DLY'). */
export function realtimeTag(id: string, status: any) {
  if (id.startsWith('alpaca|')) { const feed = status?.sources?.alpaca?.facts?.feed; return feed === 'sip' ? 'SIP' : feed === 'iex' ? 'IEX' : feed === 'delayed_sip' ? 'DLY' : ''; }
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

/** Open the details dialog for a market id or a search row. */
export async function showInstrumentInfo(target: { id?: string; row?: any; source?: string }, status: any, doc: Document = document) {
  let inst: any, source: string, recordedFrom: string | null = null, observed: any = {};
  if (target.id) {
    const key = target.id.split('|')[1], i = key.indexOf(':'), m = (status?.markets || []).find((x: any) => x.id === target.id);
    inst = makeInstrument(key.slice(0, i), key.slice(i + 1), m ? { description: m.description, expiration: m.expiration } as any : {});
    if (m) Object.assign(inst, { tickSize: m.tickSize, priceDecimals: m.priceDecimals, display: m.display });
    ({ source, recordedFrom } = sourceOf(target.id, status)); observed = observedFor(target.id, status);
  } else { inst = instFromRow(target.row); source = target.source || 'rithmic'; }
  await dialog('Instrument — ' + inst.symbol, instrumentDetails(inst, source, { recordedFrom, observed, doc }), [{ id: 'close', label: 'Close' }], doc);
}
/** One-line contract label for lists: "Dec 2026 · last trade 2026-12-18 (est.)". */
export function contractLine(symbol: string, exchange: string, expiration?: string | null) {
  const c: any = contractInfo(symbol, { exchange, ref: expiration ? { expiration } : null });
  if (c.kind !== 'future') return '';
  if (c.status === 'ambiguous') return 'year ambiguous: ' + c.candidates.map((x: any) => x.label).join(' / ');
  return c.label + (c.expiry ? ' · last trade ' + c.expiry + (c.expiryBasis === 'reference data' ? '' : ' (est.)') : '') + (c.status === 'expired' ? ' · expired' : '');
}

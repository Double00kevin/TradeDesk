// The Pattern Builder's hits CSV as a backtest report for the journal's hypothetical book (F16.04; docs/DEFINITIONS.md#r9-csv-import).
// The panel's "Export hits (CSV)" appends the journal-import columns (format, symbol, market, bars, rule, direction, exit,
// instrument, costed quantity) on every row; this reads the CSV by column name into the same object as the JSON report,
// which src/core/hypothetical.mjs readBacktestExport then checks exactly as it checks a JSON report. Pure.

export const CSV_FORMAT = 'tradedesk.backtest-result/1';
const NEED = ['time_utc', 'sample', 'entry', 'exit', 'ticks', 'mfe_ticks', 'mae_ticks'];
const META = ['format', 'symbol', 'market', 'bars', 'rule_name', 'rule_id', 'rule_revision', 'direction', 'exit_after_bars', 'tick_size', 'point_value', 'currency', 'costed_quantity'];

/** RFC 4180 rows (quoted fields with "" escapes, CRLF or LF line ends); a trailing empty line is dropped. */
export function parseCsvRows(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => !(r.length === 1 && r[0] === ''));
}
const blank = v => v == null || v === '';
const numOrNull = v => blank(v) ? null : Number(v);
/** A hits CSV as a report object (the JSON report's fields the journal reads), or { error }. */
export function hitsCsvReport(text) {
  const rows = parseCsvRows(String(text).replace(/^﻿/, ''));
  if (!rows.length) return { error: 'the hits CSV is empty' };
  const head = rows[0].map(x => x.trim()), col = name => head.indexOf(name);
  if (!NEED.every(n => col(n) >= 0)) return { error: 'not a Pattern Builder hits CSV (columns ' + NEED.join(', ') + ' expected)' };
  if (!META.every(n => col(n) >= 0)) return { error: 'this hits CSV has no journal columns (exported before they were added): export the hits again, or import the JSON report (Export report)' };
  const valueCol = head.findIndex(h => /^value_per_contract(_[A-Z]{3})?$/.test(h)), costed = col('costed_status') >= 0;
  const cv = head.findIndex(h => /^costed_value(_[A-Z]{3})?$/.test(h)), cf = head.findIndex(h => /^costed_fees(_[A-Z]{3})?$/.test(h));
  const body = rows.slice(1), get = (r, n) => { const k = typeof n === 'number' ? n : col(n); return k >= 0 ? r[k] ?? '' : ''; };
  if (!body.length) return { error: 'the hits CSV has no hits' };
  // The journal columns repeat on every row: they must agree.
  for (const n of META) { const v = get(body[0], n); if (body.some(r => get(r, n) !== v && !(n === 'costed_quantity'))) return { error: 'column ' + n + ' differs between rows: not one run' }; }
  if (body.some(r => get(r, 'hypothetical') !== 'yes')) return { error: 'the hits CSV does not mark every row hypothetical (hypothetical: yes); refused' };
  const [format, version] = get(body[0], 'format').split('/');
  const m = name => get(body[0], name);
  const report = {
    format, formatVersion: Number(version), hypothetical: true, label: 'Hypothetical results — imported from the hits CSV', kind: 'TradeDesk pattern report', generatedAt: null,
    market: m('market'), symbol: m('symbol'), bars: m('bars'),
    rule: { id: blank(m('rule_id')) ? null : m('rule_id'), name: m('rule_name'), revision: numOrNull(m('rule_revision')) },
    settings: { direction: m('direction') === 'short' ? 'short' : 'long', exitAfterBars: numOrNull(m('exit_after_bars')), ...(costed ? { costs: { quantity: numOrNull(m('costed_quantity')) } } : {}) },
    instrument: { tickSize: numOrNull(m('tick_size')), pointValue: numOrNull(m('point_value')), currency: m('currency') || null },
    ...(costed ? { costed: {} } : {}),
    hits: body.map(r => ({ time: get(r, 'time_utc'), sample: get(r, 'sample'), entry: get(r, 'entry'), exit: get(r, 'exit'), ticks: get(r, 'ticks'), value: valueCol >= 0 ? get(r, valueCol) : null, mfeTicks: get(r, 'mfe_ticks'), maeTicks: get(r, 'mae_ticks'),
      ...(costed ? { costed: { status: get(r, 'costed_status'), reason: blank(get(r, 'costed_reason')) ? null : get(r, 'costed_reason'), quantity: get(r, 'costed_quantity'), filled: get(r, 'costed_filled'),
        entryFill: blank(get(r, 'costed_entry')) ? null : get(r, 'costed_entry'), exitFill: blank(get(r, 'costed_exit')) ? null : get(r, 'costed_exit'), netTicks: get(r, 'costed_net_ticks'),
        fees: cf >= 0 ? get(r, cf) : null, value: cv >= 0 ? get(r, cv) : null } } : {}) })),
  };
  return { report };
}

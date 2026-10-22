// Order-flow signal models as the product shows them (F13.01, F13.02, F13.06, E14 labels; docs/HEATMAP.md#evidence).
//
// The detectors run on the server (server/desk/signals.mjs, rules version SIGNAL_RULES_VERSION). This module is the
// description of each model — rule, inputs, evidence, limitations — and the per-signal evidence reading the MBO panel
// shows, plus the cumulative iceberg / stop series built from the signals' own size histories (E19 groundwork). Pure
// functions: no DOM, no clock.

export const SIGNAL_RULES_VERSION = 3; // must equal server/desk/signals.mjs SIGNAL_RULES_VERSION (tested)

/** One entry per detector the desk runs. `labels` explains each evidence class the signal can carry. */
export const SIGNAL_MODELS = {
  iceberg: {
    id: 'td-iceberg', name: 'Iceberg / replenishment (E14)', version: SIGNAL_RULES_VERSION,
    rule: 'A resting exchange order (same order id) is filled for more than the largest size it ever displayed, or is refilled after a fill (displayed size up or queue priority reset at the same price, or re-added under the same id). Signal from 2 contracts filled.',
    inputs: ['Market-by-order (order ids, sizes, priority)', 'Passive order id on each trade (from the feed)'],
    needs: ['mbo', 'passiveIds'],
    labels: {
      native: 'native evidence — the feed\'s own order id was filled beyond its displayed peak or refilled in place',
      unclassified: 'unclassified reload — the same id was re-added after a delete; not a documented exchange refill pattern',
      synthetic: 'synthetic (hypothesis) — orders filled out and replaced by NEW order ids at the same price with similar sizes (TradeDesk rule, DEFINITIONS td-synthetic-iceberg); one trader\'s reloads cannot be told from several traders\' orders',
    },
    limitations: [
      'Hidden total is never known: the size shown is what has been filled so far, not the order\'s full quantity.',
      'Synthetic (trader-managed) icebergs — new order ids re-adding at the same price — are a hypothesis (basis synthetic): orders from different traders can chain the same way.',
      'Without market-by-order data or passive order ids on trades this detector is silent (never guessed from price levels).',
      'Revised or withdrawn by trade corrections that name a print it used (by trade id; prints without one cannot be corrected); not validated against labelled data or any vendor detector.',
    ],
  },
  sweep: {
    id: 'td-sweep', name: 'Sweep (E18)', version: SIGNAL_RULES_VERSION,
    rule: 'One aggressive order trades through 3 or more price levels.',
    inputs: ['Tape with aggressor side', 'Aggressor order id when the feed supplies it'],
    needs: ['sides'],
    labels: {
      'order-id': 'native grouping — prints share the aggressor order id supplied by the feed',
      'time-side': 'inferred grouping — prints with the same exchange time and side (no aggressor order id supplied)',
    },
    limitations: ['Grouping by time and side can join two orders that traded in the same microsecond.', 'Revised or withdrawn by trade corrections that name one of its prints by trade id; a correction never creates a sweep afterwards.'],
  },
  stopRun: {
    id: 'td-stop-run', name: 'Stop run (inferred, E18)', version: SIGNAL_RULES_VERSION,
    rule: 'A sweep that also takes out the session high (buy) or low (sell).',
    inputs: ['Sweep', 'Session high/low before the sweep'],
    needs: ['sides'],
    labels: { inferred: 'inferred — the feed supplies no stop-order flag, so stop origin is never confirmed' },
    limitations: ['Visible sweeps through an extreme do not certify that stop orders were triggered.', 'Stop origin: not supplied by the feed (Rithmic trades carry no stop/trigger flag).'],
  },
  absorption: {
    id: 'td-absorption', name: 'Absorption (E17)', version: SIGNAL_RULES_VERSION,
    rule: 'Aggressive volume into one price within 10 s reaches max(25, 4 × 99th percentile aggressive order size) while price does not trade through; marked broken if it later does.',
    inputs: ['Tape with aggressor side', 'Market-by-price displayed size when it started'],
    needs: ['sides'],
    labels: { inferred: 'inferred — from traded volume against displayed size; no order-level evidence' },
    limitations: ['Says nothing about participant intent or a future reaction.', 'Threshold calibrates on this instrument\'s own data so far (warming up early in a session).'],
  },
};

/**
 * What a signal's evidence is, as the product shows it: model, version, evidence class and label, the evidence
 * facts, limitations and invalidation. `sig` is a signal as published by the server (detail may come from an older
 * rules version, which is said).
 */
export function signalEvidence(sig) {
  const d = sig?.detail || {};
  const kind = sig?.kind === 'sweep' && d.stopRun ? 'stopRun' : sig?.kind;
  const model = SIGNAL_MODELS[kind];
  if (!model) return { model: null, basis: 'unknown', label: 'unknown signal kind ' + String(sig?.kind), evidence: [], history: [], limitations: [], invalidation: null, knownAt: sig?.at ?? sig?.time ?? null };
  const evidence = [], history = [];
  let basis, invalidation = null;
  if (kind === 'iceberg') {
    basis = d.basis === 'native' || d.basis === 'unclassified' || d.basis === 'synthetic' ? d.basis : 'unlabelled';
    evidence.push('order id ' + (d.order ?? '?') + ' (from the feed)', 'filled ' + sig.size + ' · largest displayed ' + (d.shown || 0));
    if (d.overfill) evidence.push('filled beyond its displayed peak');
    if (d.refills) evidence.push(d.refills + ' refill' + (d.refills > 1 ? 's' : '') + ' in place (size up / priority reset at the same price)');
    if (d.readds) evidence.push(d.readds + ' re-add' + (d.readds > 1 ? 's' : '') + ' under the same id after a delete');
    if (d.basis === 'synthetic') evidence.push(d.reloads + ' replacement order' + (d.reloads > 1 ? 's' : '') + ' (new ids) after fills: ' + (d.orders || []).join(' → '));
  } else if (kind === 'sweep' || kind === 'stopRun') {
    const grouping = d.grouping === 'order-id' || d.grouping === 'time-side' ? d.grouping : 'unlabelled';
    basis = kind === 'stopRun' ? 'inferred' : grouping;
    evidence.push((d.levels ?? '?') + ' levels, ' + (d.prints ?? '?') + ' prints, ' + sig.size + ' contracts', 'grouping: ' + (SIGNAL_MODELS.sweep.labels[grouping] || 'not labelled (built before rules v2)'));
    if (kind === 'stopRun') evidence.push('took out the session ' + (sig.side > 0 ? 'high' : 'low'), 'stop origin: not supplied by the feed');
  } else {
    basis = 'inferred';
    evidence.push(sig.size + ' contracts in ' + (d.prints ?? '?') + ' prints', 'displayed when it started: ' + (d.shown ?? '?'), 'threshold ' + (d.threshold ?? '?'));
    if (d.broken) invalidation = 'broken: price later traded through the level';
  }
  if (Array.isArray(sig.hist)) for (const [at, size] of sig.hist) history.push({ at, size });
  // Corrections (server rules v3): revisions and withdrawal are evidence too, with the data time they became known.
  for (const [at, size] of sig.revisions || []) { history.push({ at, size, correction: true }); evidence.push('revised (correction) to ' + size + ' at ' + at + ' µs'); }
  if (d.stopRunWithdrawn != null) evidence.push('stop run withdrawn (correction) at ' + d.stopRunWithdrawn + ' µs: no longer beyond the session extreme');
  if (sig.withdrawn != null) invalidation = 'withdrawn (correction) at ' + sig.withdrawn + ' µs: the corrected prints no longer meet the rule';
  history.sort((a, b) => a.at - b.at);
  if (sig.histGap) evidence.push('size history incomplete between ' + sig.histGap[0] + ' and ' + sig.histGap[1] + ' µs (older changes dropped)');
  const label = model.labels[basis] || (basis === 'unlabelled' ? 'not labelled — published before rules v' + SIGNAL_RULES_VERSION : basis);
  return { model: { id: model.id, name: model.name, version: model.version, rule: model.rule, inputs: model.inputs }, basis, label, evidence, history, limitations: model.limitations, invalidation, knownAt: sig.at ?? sig.time };
}

/**
 * Cumulative iceberg and stop-run series (F13.02, E19 groundwork; docs/DEFINITIONS.md#td-cumulative-ice-stop).
 * A ledger keyed by signal id books each size increase at the data time it became known (`hist` [at µs, size]),
 * signed: iceberg on the bid (passive buyer, side 1) +, on the ask −; buy stop run +, sell stop run −. A signal is
 * counted once however often it grows. `bucketOf(atUs)` → bucket start (e.g. the bar or minute), `segmentOf(atUs)` →
 * reset segment (session) or a constant for no reset. Returns per-bucket increments and running totals per series,
 * with `available` false for the iceberg series when no order-level data exists (`mboAvailable` false) — null, never 0.
 * Size histories with a gap (histGap) mark the buckets in it `partial`.
 */
/** @param {any[]} signals @param {{ bucketOf: (us: number) => number, segmentOf?: (us: number) => any, mboAvailable?: boolean, asOfUs?: number }} o */
export function cumulativeSignalSeries(signals, { bucketOf, segmentOf = (_us) => 0, mboAvailable = true, asOfUs = Infinity }) {
  const inc = new Map(); // bucket → { bucket, segment, iceberg, stop, partial }
  const at = (bucket, segment) => { let b = inc.get(bucket); if (!b) inc.set(bucket, b = { bucket, segment, iceberg: 0, stop: 0, partial: false }); return b; };
  for (const sig of signals) {
    const isIce = sig.kind === 'iceberg', isStop = sig.kind === 'sweep' && sig.detail?.stopRun;
    if (!isIce && !isStop) continue;
    const sign = sig.side > 0 ? 1 : -1;
    const hist = Array.isArray(sig.hist) && sig.hist.length ? sig.hist : [[sig.at ?? sig.time, sig.size]];
    let counted = 0;
    for (const [t, size] of hist) {
      if (t > asOfUs) break; // never book quantity before it was known
      const d = size - counted; counted = size;
      if (!d) continue;
      const b = at(bucketOf(t), segmentOf(t));
      if (isIce) b.iceberg += sign * d; else b.stop += sign * d;
      if (sig.histGap && t >= sig.histGap[0] && t <= sig.histGap[1]) b.partial = true;
    }
  }
  const rows = [...inc.values()].sort((a, b) => a.bucket - b.bucket);
  let seg = null, ice = 0, stop = 0;
  for (const r of rows) {
    if (r.segment !== seg) { seg = r.segment; ice = 0; stop = 0; }
    ice += r.iceberg; stop += r.stop; r.icebergCum = mboAvailable ? ice : null; r.stopCum = stop;
    if (!mboAvailable) r.iceberg = null;
  }
  return { rows, iceberg: { available: !!mboAvailable, note: mboAvailable ? 'inferred by TradeDesk detectors, not exchange-confirmed' : 'unavailable: needs market-by-order data with passive order ids' },
    stop: { available: true, note: 'inferred stop runs (no stop flag in the feed): not exchange-confirmed' } };
}

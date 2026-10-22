// No future data in replay (Group 1, G1-S7). The state a replay reaches at clock C — and every
// chart value, study, profile, tooltip text and Pattern Builder input a window derives from it —
// equals the state reached from a recording that ends at C (only lines received at or before C).
// So nothing received after C can reach a window. Includes trade corrections, late prints, a
// GAP and a missing hour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { evaluateRule, PATTERN_VERSION, inputSeries } from '../src/core/pattern.mjs';
import { createRequire } from 'node:module';
import { Calendar } from '../src/core/calendar.mjs';
const calendar7b = new Calendar(createRequire(import.meta.url)('../data/calendar/exchange-calendar.v1.json')); // step 7b session windows (the desk pages' calendar)
import { STUDYLIB, computeStudy } from '../src/core/studylib.mjs';
import { bigTradeBubbles, tapeRows, SpeedIndex, instantSpeed } from '../src/core/tapeflow.mjs';
import { PocDynamic, sessionImbalanceRows, volumeSwingMarks, iceStopBuckets, CvdFlow, bookSpeedCoverage, spreadSmoothed } from '../src/core/domstudies.mjs';
import { studyParams } from '../src/core/studylib.mjs';
import { OWN_STUDIES, OWN_FLOW_STUDIES } from '../src/core/ownstudies.mjs';
import { H13, HOUR, A, B, temp, recordLines, recordSimulated, allLines, deskFor, shutdown, digests, sameState } from './helpers/replay-fixtures.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { MarketStore } = await import('../src/desk/store.ts');
const studies = await import('../src/desk/studies.ts');
const { computeTpo, tpoDigest, newestSessionBars, tpoValueArea, tpoSplit, tpoSplitDigest, tpoSessionProfile, tpoScopeProfile, tpoNakedPocs, tpoIb, lastObservationUs } = await import('../src/desk/tpo.ts');
const { anchorText } = await import('../src/core/vwap.mjs');
const { sessionLevels, nakedLevels, volumeNodes, levelsDigest } = await import('../src/desk/levels.ts');
const { profileLayout, rangesLayout, swingsLayout, layoutDigest, defaultLayoutSettings, layoutLevels } = await import('../src/desk/profiles.ts');
const { tpoLevels, tpoLoadedFrom } = await import('../src/desk/tpo.ts');
const { computeIb, ibDigest, ibExtensions, ibExtensionsDigest } = await import('../src/desk/ib.ts');
const { footprintCells, footprintImbalances, defaultFootprintSettings } = await import('../src/desk/footprint.ts');
const { resetSegmentStart } = await import('../src/desk/resets.ts');
const dom = await import('../src/desk/dom.ts');
/** The Initial Balance with its range extensions (×0.5, 1, 2), as the chart draws them. */
const ibWithExt = r => ({ ...ibDigest(r), ext: ibExtensionsDigest(ibExtensions(r, [0.5, 1, 2])) });
const { barQuality } = studies;
const residual = { ...(await import('../src/desk/profiles.ts')), ...(await import('../src/desk/chart/edge-marks.ts')) };

/** Everything a chart window derives from a market store: bars of six kinds and the studies/tooltips on them. */
function derived(store) {
  const seg = start => segmentStart(store.inst.exchange, start / 1000), out = {};
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'tick', count: 50 }, { kind: 'volume', size: 400 }, { kind: 'range', ticks: 6 }, { kind: 'renko', ticks: 4 }, { kind: 'delta', size: 60 }]) {
    const b = new BarBuilder(spec, store.sessionStart); b.update(store.tape); const bars = b.bars;
    out[JSON.stringify(spec)] = {
      bars: bars.map(x => [x.start, x.end, x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.trades, x.corrected, x.uncertain, x.late, [...x.fp]]),
      vwap: studies.vwap(bars, seg, [1, 2]), cvd: studies.cvd(bars, seg), ema: studies.ema(bars.map(x => x.close), 20), sma: studies.sma(bars.map(x => x.close), 50),
      profile: studies.profile(bars), stats: bars.map(x => studies.barStats(x, store.tape)), htf: studies.higherTimeframe(bars, 3600, seg), tpo: tpoOf(bars, store, spec), plevels: levelsOf(bars, store), ib: ['rth', 'eth'].map(anchor => ibWithExt(computeIb(bars, { exchange: store.inst.exchange, anchor, minutes: 30, tape: store.tape }))),
      zones: studies.imbalanceZones(bars), unfinished: studies.unfinishedLevels(bars), imbalances: bars.map(x => { const r = studies.imbalances(x.fp, 3, 5); return [[...r.buy], [...r.sell]]; }),
      readout: barQuality ? bars.map(x => barQuality(x)) : null,
      // Step 3 (F09.01–F09.03, F09.07, F09.08): filtered footprint cells (prints ≥ 3 in 2-tick rows; orders ≥ 5), same-price / "any"
      // imbalances, COT from the last print, and the session rows, trackers and reset segments at ETH, RTH and a custom window.
      footprint: footprintOf(bars, store), statsLast: bars.map(x => studies.barStats(x, store.tape, { cotFrom: 'last' })), resets: resetsOf(bars, store),
      // Every study-library study (charts, rules and alerts share these).
      library: spec.kind === 'time' && spec.seconds === 60 ? Object.fromEntries(Object.keys(STUDYLIB).map(id => [id, computeStudy(id, bars, { p: {}, sessionOf: seg, tickSize: store.inst.tickSize })])) : null,
      // TradeDesk's own-definition studies (step 11b), with their zones / marks; ORP with a 1-session minimum so it has levels on the recording.
      own: spec.kind === 'time' && spec.seconds === 60 ? Object.fromEntries(Object.keys(OWN_STUDIES).map(id => [id, computeStudy(id, bars, { p: id === 'tdorp' ? { minSessions: 1 } : id === 'tdvolswing' || id === 'tddiv' ? { reversal: 4 } : {}, sessionOf: seg, segmentOf: us => segmentStart(store.inst.exchange, us / 1000, 'rth'), tickSize: store.inst.tickSize, exchange: store.inst.exchange })])) : null,
      // Step 11a own flow studies: they read the market store itself (tape, heat columns, hub signals; src/core/ownflow.mjs). Errors
      // ("unavailable: …") are part of the compared state. Stop Spotter with a 1-sweep minimum so it has entries on the recording.
      ownFlow: spec.kind === 'time' && spec.seconds === 60 ? Object.fromEntries(Object.keys(OWN_FLOW_STUDIES).map(id => {
        try { return [id, computeStudy(id, bars, { p: id === 'tdstops' ? { minSweeps: 1, showAll: 1 } : id === 'tdtracker' ? { minMinutes: 1 } : {}, sessionOf: seg, segmentOf: us => segmentStart(store.inst.exchange, us / 1000, 'rth'), tickSize: store.inst.tickSize, exchange: store.inst.exchange, market: store, spec })]; }
        catch (e) { return [id, { error: e.message }]; } })) : null,
      pattern: evaluateRule({ version: PATTERN_VERSION, name: 'x', trigger: 'every', expr: { k: 'and', args: [{ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'vwap', p: {}, off: 0 } }, { k: 'flow', f: 'signal', p: { kind: 'any', minSize: 0 } }] } },
        bars.slice(0, -1), { sessionOf: seg, signals: [...store.signals.values()].sort((x, y) => x.time - y.time), periodUs: spec.kind === 'time' ? spec.seconds * 1e6 : undefined, barEnds: spec.kind === 'time' ? undefined : bars.slice(1).map(x => x.start) }).values,
      // Step 7b (docs/PATTERN.md): footprint, statistics, MBO / signal, liquidity, session-time and own-study inputs as a Run reads them from the store.
      inputs7b: spec.kind === 'time' && spec.seconds === 60 ? step7bInputs(bars.slice(0, -1), store, seg) : null,
    };
  }
  out.bubbles = studies.bigTrades(store.tape, 0, store.tape.length, 20);
  out.dom = domOf(store);
  // Chart residuals batch (docs/handoff/2026-10-22-chart-residuals.md): point and figure from 1-minute closes, developing
  // levels of a whole-bar profile, and the Session Imbalance edge marks of the newest segment — from the replay's own bars.
  { const pf = new BarBuilder({ kind: 'pnf', box: 2, reversal: 2, method: 'close', base: 60 }, store.sessionStart); pf.update(store.tape);
    const m1 = new BarBuilder({ kind: 'time', seconds: 60 }, store.sessionStart); m1.update(store.tape);
    out.residuals = { pnfClose: pf.bars.map(x => [x.start, x.open, x.high, x.low, x.close, x.volume, x.trades]), pnfState: pf.state().pnf,
      developing: m1.bars.length ? residual.developingWholeBars(m1.bars, Math.max(0, m1.bars.length - 30), m1.bars.length - 1, 0.7) : null,
      sessImb: residual.sessionImbalanceEdge(m1.bars, { ratio: 3, minVolume: 5, stack: 2 }, us => segmentStart(store.inst.exchange, us / 1000)) }; }
  // Step 6a (docs/TAPE.md): big-trade bubbles with the trailing automatic threshold (orders; 100 ms windows by delta; raw
  // prints split), the Time & Sales rows (grouped and raw, newest 200) and the instant speed with burst context at the data clock.
  const tf = store.tape, t0 = tf.length ? tf.time[0] : 0, sessionOf = ms => segmentStart(store.inst.exchange, ms), clock = tf.length ? tf.time[tf.length - 1] : 0;
  out.tapeflow = {
    bubbles: [{ threshold: 'auto', autoMinSample: 20 }, { group: 'window', windowMs: 100, mode: 'delta', threshold: 'auto', autoMinSample: 20 }, { group: 'raw', mode: 'split', threshold: 8, execMin: 2 }].map(set => bigTradeBubbles(tf, t0, set, { sessionOf })),
    rows: ['order', 'raw'].map(group => tapeRows(tf, tf.length, { group, count: 200 }).rows),
    speed: ['prints', 'contracts', 'orders'].map(unit => instantSpeed(new SpeedIndex(tf), unit, clock, { sessionStartUs: store.sessionStart })),
  };
  out.sessionProfile = [...store.profile]; out.session = store.session; out.last = store.last; out.corrections = store.corrections; out.signals = [...store.signals.values()];
  return JSON.parse(JSON.stringify(out));
}
/** Step 7b rule inputs on the complete bars (docs/PATTERN.md), each through the real evaluation path (inputSeries). */
function step7bInputs(bars, store, seg) {
  const ctx = { sessionOf: seg, periodUs: 60e6, tape: store.tape, exchange: store.inst.exchange, root: store.inst.root || null, calendar: calendar7b, signals: [...store.signals.values()].sort((x, y) => x.time - y.time),
    mbo: store.mboState === 'ready', heat: store.coarse.length ? { columns: store.coarse, base: store.coarseBase } : null };
  return [{ k: 'fp', f: 'buyImb', p: { compare: 'horizontal', zero: 'any', minSize: 2 } }, { k: 'fp', f: 'poc', p: { rows: 2 } }, { k: 'stat', f: 'cotLow', p: { cotFrom: 'last' } }, { k: 'stat', f: 'cotHigh' }, { k: 'stat', f: 'sessionDelta' },
    { k: 'mbo', f: 'iceberg' }, { k: 'mbo', f: 'stop' }, { k: 'mbo', f: 'icebergCum' }, { k: 'mbo', f: 'count', p: { kind: 'any' } }, { k: 'liq', f: 'net', p: { depth: 5 } }, { k: 'time', f: 'sinceRthOpen' },
    { k: 'study', s: 'tdswing', out: 'provHigh', prov: true }, { k: 'study', s: 'tdconfluence', out: 'price' }].map(node => inputSeries(node, bars, ctx))
    // Residuals batch (docs/DEFINITIONS.md#residuals-pattern2): the 11a flow studies read from the store (R1), TD Regime replayed per bar (R2),
    // Initial Balance levels (R3) and MBO availability by time (R6), as a Run on the desk reads them.
    .concat([{ k: 'study', s: 'tdspeed', out: 'speed' }, { k: 'study', s: 'tdpace', out: 'r', p: { baselineMin: 1 } }, { k: 'study', s: 'tdsprint', out: 'V', p: { baselineMin: 1 } }, { k: 'study', s: 'tdscan', out: 'B' },
      { k: 'study', s: 'tdtracker', out: 'depth', p: { columns: '2s' } }, { k: 'study', s: 'tdstops', out: 'runs', p: { minSweeps: 1 } }, { k: 'study', s: 'tdicestop', out: 'stopCum' }, { k: 'regime', f: 'd' }, { k: 'regime', f: 'normal' },
      { k: 'ib', f: 'high', p: { session: 'rth', minutes: 30 }, prov: true }, { k: 'mbo', f: 'iceberg' }].map(node => inputSeries(node, bars, { ...ctx, market: store, mboByTime: true })));
}
/**
 * Everything the DOM ladder derives (docs/DOM.md, step 6b) at a data clock: traded columns since a
 * reset 15 minutes after the first print, the data clock being the newest print or heat column, independent profiles (session, RTH, own reset), big trades, detector marks, context
 * and change references, spread and coverage, Delta Bar / CVD buckets, Book Speed and Spread series.
 */
function domOf(store) {
  const t = store.tape; if (!t.length) return null;
  const now = Math.max(t.time[t.length - 1], (store.fine.at(-1)?.t ?? 0) * 1000), reset = t.time[0] + 15 * 60e6, ex = store.inst.exchange, sorted = m => [...m].sort((a, b) => a[0] - b[0]);
  const profiles = [{ id: 'p1', kind: 'delta', scope: 'session', resetUs: 0 }, { id: 'p2', kind: 'bidask', scope: 'rth', resetUs: 0 }, { id: 'p3', kind: 'volume', scope: 'reset', resetUs: reset }]
    .map(p => sorted(dom.tradedRows(t, dom.profileFromUs(p, store.sessionStart, ex, now)).rows).map(([k, r]) => [k, dom.profileValue(p.kind, r)]));
  const src = dom.bookSource('auto', store.mboState), fmt = k => String(k), cov = dom.coverage(store, src, store.inst, store.source, fmt);
  const cx = dom.instrumentContext({ exchange: ex, tape: t, sessionStartUs: store.sessionStart, stats: store.stats, session: store.session });
  const buckets = new dom.FlowBuckets().update(t, store.sessionStart, 60e6, 'k');
  return { traded: sorted(dom.tradedRows(t, Math.max(reset, store.sessionStart)).rows), profiles, big: sorted(dom.bigTradeRows(t, store.sessionStart, 5)),
    signals: sorted(dom.signalRows(store.signals.values(), now, 600e6)), context: { prior: cx.prior, open: cx.open, volume: cx.volume, trades: cx.trades },
    changes: cx.prior ? [cx.prior.tick - 4, cx.prior.tick + 4].map(k => dom.changeFrom(k, cx.prior.tick, 'percent', store.inst.tickSize, 2)) : null,
    spread: dom.spreadInfo(store.bbo, store.inst.tickSize, { bid: cov.bestBid, ask: cov.bestAsk }), coverage: cov.text,
    deltaBars: dom.deltaBars(buckets, store.sessionStart, now, 60e6, 10), cvd: dom.cvdSeries(buckets, store.sessionStart, now, 60e6, 10),
    speed: dom.bookSpeedSeries(store.fine, now / 1000, 120e3, 4, store.fineRes), spreadSeries: dom.spreadSeries(store.fine, now / 1000, 120e3),
    // Residuals batch (docs/handoff/2026-10-22-residuals-tape-dom2.md): POC Dynamic with its path, Session Imbalance, Volume Swing on
    // 1-minute bars, the E19 strip, CVD of aggressive orders ≥ 2 (aggressor ids where present), Book Speed coverage and EMA spread.
    residuals2: (() => {
      const m1 = new BarBuilder({ kind: 'time', seconds: 60 }, store.sessionStart); m1.update(t);
      const si = sessionImbalanceRows(dom.tradedRows(t, store.sessionStart).rows, studyParams('tdsessimb', { minVolume: 5 }));
      return { poc: new PocDynamic().update(t, store.sessionStart, now, 'k'), sessImb: { ...si, buy: [...si.buy], sell: [...si.sell], stacked: [...si.stacked] },
        vswing: volumeSwingMarks(m1.bars, studyParams('tdvolswing', { reversal: 4 })).legs, ice: iceStopBuckets([...store.signals.values()], store.sessionStart, now, 60e6, 10, store.mboState === 'ready'),
        cvd: dom.cvdSeries(new CvdFlow().update(t, store.sessionStart, 60e6, { unit: 'order', min: 2 }, 'k'), store.sessionStart, now, 60e6, 10), coverage: bookSpeedCoverage(store.fine, now / 1000, 120e3, store.fineRes),
        spread: spreadSmoothed(store.fine, now / 1000, 120e3, store.fineRes, { kind: 'ema', n: 4 }) };
    })() };
}
/** Footprint cells under a size filter (per print and per aggressive order) with their disclosure, and imbalances with the non-default options. */
function footprintOf(bars, store) {
  const digest = c => ({ filter: c.filter, shown: c.shown, total: c.total, rows: [...c.rows].sort((x, y) => x[0] - y[0]) });
  const same = { ...defaultFootprintSettings(), compare: 'horizontal', zeroPolicy: 'any', imbalanceMin: 2 };
  return bars.map(x => { const c = footprintCells(x, 2, { minSize: 3, unit: 'print', tape: store.tape }), i = footprintImbalances(c.rows, same, 2);
    return [digest(c), digest(footprintCells(x, 1, { minSize: 5, unit: 'order', tape: store.tape })), [...i.buy], [...i.sell], i.stackedBuy, i.stackedSell]; });
}
/** Session statistics and trackers at the ETH, RTH and custom-window (08:20–09:40 exchange time) resets, and the segments themselves. */
function resetsOf(bars, store) {
  if (!bars.length) return null;
  const ex = store.inst.exchange, lf = tpoLoadedFrom(bars, store.tape).us, w = { from: anchorText(H13 + 20 * 60e6, ex).slice(11, 16), to: anchorText(H13 + 100 * 60e6, ex).slice(11, 16) };
  return ['eth', 'rth', 'custom'].map(mode => { const seg = u => resetSegmentStart(ex, u / 1000, mode, w);
    return { seg: bars.map(x => seg(x.start)), session: studies.sessionStats(bars, seg, lf), zones: studies.imbalanceZones(bars, 3, 5, 3, { segmentOf: seg, compare: 'horizontal', zero: 'any' }), unfinished: studies.unfinishedLevels(bars, seg) }; });
}
/** The chart's TPO column over the newest session (30-minute observed, and 7-minute range-filled: periods that bars may span), with its value area and split columns; and the RTH-only profile with its window. */
function tpoOf(bars, store, spec) {
  if (!bars.length) return null;
  const { anchorUs: anchor, bars: own } = newestSessionBars(bars, us => segmentStart(store.inst.exchange, us / 1000) * 1000);
  const o = { anchorUs: anchor, tape: store.tape, barSeconds: spec.kind === 'time' ? spec.seconds : null, dataStartUs: bars[0].start, latest: true };
  const withVa = r => ({ ...tpoDigest(r), va: tpoValueArea(r, 70), split: tpoSplitDigest(tpoSplit(r)) });
  const rth = tpoSessionProfile(bars, { session: 'rth', exchange: store.inst.exchange, sessionOpenUs: us => segmentStart(store.inst.exchange, us / 1000) * 1000, periodMinutes: 30, tape: store.tape, barSeconds: o.barSeconds }); // coverage origin derived from the loaded data, as the chart does
  // Profile scopes (previous, last 2 side by side, composite of 2, a custom range inside the recording), ETH and RTH.
  const ex = store.inst.exchange, custom = { customFrom: anchorText(H13 + 10 * 60e6, ex), customTo: anchorText(H13 + 2 * HOUR, ex) };
  const scoped = (session, scope, extra = {}) => { const x = tpoScopeProfile(bars, { session, exchange: ex, sessionOpenUs: us => segmentStart(ex, us / 1000) * 1000, periodMinutes: 30, tape: store.tape, barSeconds: o.barSeconds, scope, ...extra });
    return { scope: x.scope, window: x.window, all: withVa(x.result), units: x.units.map(u => ({ label: u.label, window: u.window, ...withVa(u.result) })) }; };
  const scopes = ['eth', 'rth'].flatMap(s => [scoped(s, 'previous'), scoped(s, 'multiple', { sessions: 2 }), scoped(s, 'composite', { sessions: 2 }), scoped(s, 'custom', custom)]);
  // A custom daily window inside the recording (08:20–09:40 exchange time), its previous window; naked TPO POCs of every
  // session filter (the custom window completes during the recording); the initial balance on the RTH and custom profiles.
  const cw = { windowFrom: anchorText(H13 + 20 * 60e6, ex).slice(11, 16), windowTo: anchorText(H13 + 100 * 60e6, ex).slice(11, 16) };
  scopes.push(scoped('custom', 'current', cw), scoped('custom', 'previous', cw));
  const base = { exchange: ex, sessionOpenUs: us => segmentStart(ex, us / 1000) * 1000, periodMinutes: 30, tape: store.tape, barSeconds: o.barSeconds, ...cw }, at = lastObservationUs(bars[bars.length - 1]);
  const naked = ['eth', 'rth', 'custom'].map(session => { const r = tpoNakedPocs(bars, { ...base, session, max: 3 }); return { levels: r.levels, notes: r.notes.map(n => n.text) }; });
  const ib = ['rth', 'custom'].map(session => { const sc = tpoScopeProfile(bars, { ...base, session }); return tpoIb(sc.units[0], 2, at); });
  return [withVa(computeTpo(own, { ...o, periodMinutes: 30 })), withVa(computeTpo(own, { ...o, periodMinutes: 7, source: 'range' })), { ...withVa(rth.result), window: rth.window }, scopes, { naked, ib }];
}
/** Profile levels (developing POC / VA, naked POC / VA, current-session nodes) at the ETH and RTH-split resets; TPO levels of the RTH profile. */
function levelsOf(bars, store) {
  if (!bars.length) return null;
  const ex = store.inst.exchange, lf = tpoLoadedFrom(bars, store.tape).us;
  const lv = ['eth', 'rth'].map(mode => { const seg = us => segmentStart(ex, us / 1000, mode), r = sessionLevels(bars, { segmentOf: seg, keyUs: 1000, tape: store.tape, loadedFromUs: lf });
    return levelsDigest(r, nakedLevels(bars, r.sessions, { kinds: ['poc', 'vah', 'val'], tape: store.tape, segmentOf: seg }), volumeNodes(r.sessions.at(-1).profile, { smooth: 1, minPct: 5 }).nodes); });
  const rth = tpoSessionProfile(bars, { session: 'rth', exchange: ex, sessionOpenUs: us => segmentStart(ex, us / 1000) * 1000, periodMinutes: 30, tape: store.tape });
  const t = tpoLevels(rth.result, 1, !rth.window.complete);
  // Session volume-profile layouts (latest, each of 3, composite of 3; bid/ask stacked) at the ETH and RTH-split resets.
  const layouts = ['eth', 'rth'].map(mode => { const seg = us => segmentStart(ex, us / 1000, mode), ss = sessionLevels(bars, { segmentOf: seg, keyUs: 1000, tape: store.tape, loadedFromUs: lf, developing: false }).sessions;
    return ['latest', 'multiple', 'composite'].map(layout => layoutDigest(profileLayout(ss, { ...defaultLayoutSettings(), layout, sessions: 3, variant: 'bidask' }))); });
  // Profile scopes: typed ranges (each, and combined with an overlap) across the data and the outage hour; swing legs.
  const text = [[15, 50], [40, 95], [110, 170]].map(([a, b]) => anchorText(H13 + a * 60e6, ex) + ' → ' + anchorText(H13 + b * 60e6, ex)).join('; ');
  const scopes = [false, true].map(combine => layoutDigest(rangesLayout(bars, { ...defaultLayoutSettings(), layout: 'ranges', ranges: text, combine, variant: 'bidask' }, { exchange: ex, tape: store.tape, loadedFromUs: lf, fmt: us => anchorText(us, ex) })));
  scopes.push(layoutDigest(swingsLayout(bars, { ...defaultLayoutSettings(), layout: 'swings', reversal: 4, sessions: 4 })));
  // Levels on drawn profiles (naked POC / VAH / VAL of complete ones, nodes): RTH-split sessions, each typed range, swing legs.
  const seg = us => segmentStart(ex, us / 1000, 'rth'), lvOpts = { naked: true, kinds: ['poc', 'vah', 'val'], nodes: { smooth: 1, minPct: 5 }, tape: store.tape, segmentOf: seg };
  const ss = sessionLevels(bars, { segmentOf: seg, keyUs: 1000, tape: store.tape, loadedFromUs: lf, developing: false }).sessions;
  const scopeLevels = [profileLayout(ss, { ...defaultLayoutSettings(), layout: 'multiple', sessions: 3 }).profiles,
    rangesLayout(bars, { ...defaultLayoutSettings(), layout: 'ranges', ranges: text }, { exchange: ex, tape: store.tape, loadedFromUs: lf, fmt: us => anchorText(us, ex) }).profiles,
    swingsLayout(bars, { ...defaultLayoutSettings(), layout: 'swings', reversal: 4, sessions: 4 }).profiles].map(ps => layoutLevels(bars, ps, lvOpts));
  return { lv, layouts, scopes, scopeLevels, tpo: { runs: t.runs, poorHigh: t.poorHigh, poorLow: t.poorLow, untraded: t.untraded, high: t.high, low: t.low, ledges: t.ledges } };
}
const storeOf = (desk, r, i) => { const m = desk.markets.get(r.ids[i]); const s = new MarketStore(r.ids[i]); s.snapshot({ source: m.source, ...JSON.parse(JSON.stringify(m.snapshot())) }); return s; };

test('state at replay clock C equals the state from a recording ending at C — markets, windows and everything a chart derives', async () => {
  const runtime = await temp(), cut = join(runtime, 'cut');
  try {
    const root = join(runtime, 'live-store'), { endUs } = await recordSimulated(root, { corrections: 0.03 });
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs };
    // Clocks: early, just after a receive-time tie, inside the outage hour, after the outage and GAP, near the end.
    for (const C of [H13 + 20 * 60e6 + 500000, H13 + 35 * 60e6, H13 + HOUR + 30 * 60e6, H13 + 2 * HOUR + 3 * 60e6 + 123456, endUs - 1e6]) {
      const d1 = deskFor(runtime), o1 = await d1.openReplay(range), r1 = d1.replayFor(o1.id);
      await d1.controlReplay({ id: o1.id, action: 'seek', value: C });
      // The same recording cut at C (lines received at or before C only), written by the real recorder.
      await rm(cut, { recursive: true, force: true });
      const lines = [...(await allLines(root, A, H13, C)), ...(await allLines(root, B, H13, C))].sort((x, y) => x[0] - y[0]);
      await recordLines(join(cut, 'live-store'), lines.map(l => [l[0], l.slice(1)]));
      const d2 = deskFor(cut), o2 = await d2.openReplay(range), r2 = d2.replayFor(o2.id);
      await d2.controlReplay({ id: o2.id, action: 'seek', value: C });
      sameState(digests(d1, r1), digests(d2, r2));
      for (const i of [0, 1]) {
        const x = derived(storeOf(d1, r1, i));
        assert.deepEqual(x, derived(storeOf(d2, r2, i)), 'derived values of instrument ' + i + ' at ' + new Date(C / 1000).toISOString());
        // The TPO scopes have data by then (ETH composite and custom; RTH custom once RTH has opened).
        const sc = x['{"kind":"time","seconds":60}'].tpo[3];
        if (C > H13 + HOUR) assert.ok(sc[2].all.rows.length && sc[3].all.rows.length && sc[7].all.rows.length, 'TPO scopes have data at ' + C);
        // Profile levels have data too (the RTH split gives more than one session once regular hours have begun).
        const pl = x['{"kind":"time","seconds":60}'].plevels;
        if (C > H13 + HOUR) assert.ok(pl.lv[0].developing.some(d => d[0] !== null) && pl.lv[1].sessions.length >= 2, 'profile levels have data at ' + C);
        if (C > H13 + HOUR) assert.ok(pl.layouts[1][1].profiles.length >= 2 && pl.layouts[0][2].profiles[0].total > 0, 'profile layouts have data at ' + C);
        if (C > H13 + HOUR) assert.ok(pl.scopes[0].profiles.length >= 2 && pl.scopes[1].profiles[0].total > 0 && pl.scopes[2].profiles.length >= 1, 'profile scopes have data at ' + C);
        // After the first typed range ends (H13 + 50 min) its naked levels exist; after the custom window ends (H13 + 100 min) its naked
        // TPO POC and its IB exist — so the comparison above covers them.
        if (C > H13 + HOUR) assert.ok(pl.scopeLevels[1].levels[0].naked.length === 3 && sc[8].all.rows.length > 0, 'scope levels and the custom window have data at ' + C);
        // The DOM digest has substance: traded rows after the reset, profiles, big trades, both deltas and spread / speed samples.
        if (C > H13 + HOUR) assert.ok(x.dom.traded.length && x.dom.profiles.every(p => p.length) && x.dom.big.length && x.dom.cvd.points.some(v => v !== 0) && x.dom.speed.points.length && x.dom.spreadSeries.points.length && x.dom.coverage.includes('MBP'), 'DOM digest has data at ' + C);
        if (C > H13 + HOUR) assert.ok(x.tapeflow.bubbles.every(b => b.bubbles.length > 0) && x.tapeflow.rows[0].length > 0 && x.tapeflow.speed[0].samples > 0, 'big trades, tape rows and speed have data at ' + C);
        // Own-definition studies have values by then (so the comparison covers them, with the newest bar still forming at C).
        const own = x['{"kind":"time","seconds":60}'].own;
        if (C > H13 + HOUR) assert.ok(own.tdeffort.z.some(v => v != null) && own.tdsessimb.ratio.some(v => v != null) && own.tdvolswing.lastVolume.some(v => v != null) && own.tdswing.high.some(v => v != null), 'own studies have data at ' + C);
        // Step 11a own flow studies have values by then too (speed per bar, liquidity scan, tracker depth, stop-spotter entries).
        const fl = x['{"kind":"time","seconds":60}'].ownFlow;
        // Residuals batch rule inputs have values by then (speed, pace, sprint, tracker depth, stop runs and the RTH IB high through the rule
        // path; the fixture's 250 ms columns lie in the outage hour and its book is often stale, so Scan and TD Regime compare as unknown).
        const ri = x['{"kind":"time","seconds":60}'].inputs7b;
        if (C > H13 + HOUR) assert.ok([13, 14, 15, 17, 18, 22].every(j => ri[j].some(v => v != null)), 'residuals rule inputs have data at ' + C);
        if (C > H13 + HOUR) assert.ok(fl.tdspeed.speed.some(v => v != null) && fl.tdspeedi.instant.some(v => v != null) && fl.tdscan.B.some(v => v != null) && fl.tdtracker.depth.some(v => v != null) && fl.tdpace.r.some(v => v != null) && fl.tdsprint.V.some(v => v != null), 'own flow studies have data at ' + C + ': ' + JSON.stringify(Object.fromEntries(Object.entries(fl).map(([k, v]) => [k, v.error || Object.keys(v)]))));
        // Chart residuals: point-and-figure columns from 1-minute closes, developing levels and the session imbalance ratio have data.
        if (C > H13 + HOUR) assert.ok(x.residuals.pnfClose.length >= 1 && x.residuals.developing.poc.some(v => v != null) && x.residuals.sessImb.ratio !== null, 'chart residuals have data at ' + C);
        const extra = x['{"kind":"time","seconds":60}'].tpo[4];
        if (C > H13 + 2 * HOUR) assert.ok(extra.naked[2].levels.length >= 1 && extra.ib[1].ib && extra.ib[1].ib.status === 'completed', 'naked TPO POC and IB of the custom window at ' + C);
      }
      // Substance: there is data, and some of it was corrected, by C (except at the earliest clocks).
      const es = d1.markets.get(o1.ids[0]); assert.ok(es.tape.length > 100);
      await shutdown(d1, d2);
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a late print keeps its source time and is placed at the previous print\'s time (here the 13:11 bar, the one open when it arrived) — never earlier than the tape', async () => {
  // Receive 13:11:05 a trade whose exchange time is 13:10:50: the 13:10 bar was already followed by
  // 13:11:00 prints, so the late print is placed at 13:11:00 (bar coordinate 13:11), flagged, its source time kept.
  const runtime = await temp();
  try {
    const t = (us, price, size, side, src = us) => ['T', A, 'U', src, price, size, side, '', '', '', us, 0, 0, 0];
    await recordLines(join(runtime, 'live-store'), [
      [H13 + 600e6, t(H13 + 600e6, 6000, 1, 'B')], [H13 + 660e6, t(H13 + 660e6, 6000.25, 2, 'S')], [H13 + 665e6, t(H13 + 665e6, 6000.5, 3, 'B', H13 + 650e6)],
    ]);
    const d = deskFor(runtime), o = await d.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + HOUR }), r = d.replayFor(o.id);
    await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 664e6 });
    let s = storeOf(d, r, 0), bars = new BarBuilder({ kind: 'time', seconds: 60 }, 0); bars.update(s.tape);
    assert.deepEqual(bars.bars.map(b => [b.start, b.volume, b.late]), [[H13 + 600e6, 1, 0], [H13 + 660e6, 2, 0]], 'not yet received at 13:11:04');
    await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 666e6 });
    s = storeOf(d, r, 0); bars = new BarBuilder({ kind: 'time', seconds: 60 }, 0); bars.update(s.tape);
    assert.deepEqual(bars.bars.map(b => [b.start, b.volume, b.late]), [[H13 + 600e6, 1, 0], [H13 + 660e6, 5, 1]]);
    assert.deepEqual([s.tape.time[2], s.tape.lateSource.get(2)], [H13 + 660e6, H13 + 650e6]);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

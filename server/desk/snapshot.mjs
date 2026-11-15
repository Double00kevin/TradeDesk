// TraderBot read-only desk snapshot — GET /api/desk/snapshot (docs/handoff/2026-10-29-traderbot-snapshot-spec.md, the
// approved acceptance contract; this file is its implementation, docs/SNAPSHOT_API.md its field contract).
//
// A bounded, whitelisted read model over the live DeskService state: discovery (the bare URL) and one explicit
// source-qualified market's context (?market=rithmic%7CCME%3AMNQZ6). It reuses the live Market, the shared bar /
// footprint / profile / imbalance calculations (src/core) and the cached GEX results; it never calls market.snapshot(),
// attaches a client, drains signals or dirty sets, requests history or chains, refreshes GEX, subscribes, adds or removes an
// instrument, writes to disk, or logs a successful request. Everything it keeps is derived and bounded: at most MAX_ENTRIES
// market read models (1 m / 5 m time bars trimmed to the reported window), one cooperative warm job at a time in
// SLICE_MS slices, a 250 ms response reuse that keeps its capture time, and small telemetry counters.
//
// Clocks (contract §4): `sourceTimeMs` is the exchange / provider event time; `observedMs` is when the desk applied the line
// (lineObserver, set at DeskService.applyLine — live lines only; history back-fill and restored state keep null);
// `capturedAtMs` is when this read model captured the market; `generatedAtMs` is when the response was built. A retained
// value keeps its own time: nothing here stamps old data with Date.now().

import { randomUUID } from 'node:crypto';
import { TimeBarBuilder, timeBucket } from '../../src/core/timebars.mjs';
import { footprintCells } from '../../src/core/barcalc.mjs';
import { imbalances } from '../../src/core/orderflow.mjs';
import { finishProfile } from '../../src/core/profile.mjs';
import { FLAG } from '../../src/core/tape.mjs';
import { toPrice, gridBands } from '../../src/core/instrument.mjs';
import { sessionKey, sessionFor, tradingDate, rthWindow } from '../../src/core/session.mjs';
import { SIGNAL_RULES_VERSION } from './signals.mjs';
import { VIEWS, viewRoute } from './wingman.mjs';

export const SNAPSHOT_SCHEMA_VERSION = 1;
export const PRESET_ID = 'traderbot-live-v1';
export const TIME_ZONE = 'America/Chicago';
/** Contract bounds (§4–§6). */
export const LIMITS = Object.freeze({
  discoveryMarkets: 32, bars1m: 30, bars5m: 12, footprintRows: 20, signals: 25, bookLevels: 5, bookWindow: 20, bookMakers: 10, gexLevels: 20,
  marketParam: 64, responseBytes: 64 * 1024, entries: 4, reuseMs: 250, ratePerSecond: 2, burst: 4, staleMs: 5000, chainStaleMs: 5 * 60e3,
});
/** Cooperative warm-up: rows per piece and the longest synchronous slice; a request catches up by itself only this many rows. */
export const SLICE_MS = 5, CHUNK_ROWS = 4096, SYNC_ROWS = 20000;
/** The canonical preset (§5): declared choices, not Kevin's chart settings. */
export const PRESET = Object.freeze({
  id: PRESET_ID, sessionBasis: 'engine session (exchange calendar); figures from the desk-observed session tape', bars: [60, 300],
  sizeFilter: 0, footprint: { rowTicks: 1, imbalanceRatio: 3, imbalanceMin: 5, stack: 3, compare: 'diagonal', zero: 'minimum', unit: 'print' },
  poc: 'most volume per row; ties → the lower price (src/core/profile.mjs finishProfile)',
  barCompletion: 'data clock: a bar is complete once the market data time (last print / BBO / stats time) reached its end; never wall time',
  versions: { timeBars: 'src/core/timebars.mjs', footprint: 'src/core/barcalc.mjs footprintCells', imbalances: 'src/core/orderflow.mjs imbalances', signalRules: SIGNAL_RULES_VERSION },
});
const MARKET_ID = /^[a-z][a-z0-9-]{1,31}\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/;
const SIDE_MEANING = {
  sweep: 'aggressor direction: 1 = buy aggressor trading up through offers, -1 = sell aggressor trading down through bids',
  absorption: 'absorbing passive side: 1 = resting buyers at the bid absorbed sell aggression, -1 = resting sellers at the ask absorbed buy aggression (not the aggressor side)',
  iceberg: 'the resting (passive) order side: 1 = resting bid, -1 = resting offer',
};
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ms = us => (typeof us === 'number' && Number.isFinite(us) && us > 0 ? Math.round(us / 1000) : null);
const iso = t => (t == null ? null : new Date(t).toISOString());
/** A tick index as a numeric price on the instrument grid (priceDecimals keeps 6000.25 exact, never 6000.2500000001). */
const priceOf = (inst, tick) => (tick == null || !Number.isFinite(tick) ? null : Number(toPrice(inst, tick).toFixed(Math.min(10, inst.priceDecimals))));
/** A value in price units that may lie between ticks (VWAP): not rounded onto the grid, kept finite. */
const between = (inst, ticks) => (ticks == null || !Number.isFinite(ticks) ? null : Number((ticks * inst.tickSize).toFixed(Math.min(10, inst.priceDecimals + 4))));
const section = (state, data, reason, extra = {}) => ({ state, reason: reason ?? null, data, ...extra });
/**
 * Provider and source text never reaches a response as it is (contract §4: no arbitrary provider exception strings). A
 * reason is kept only when it is one of the desk's own fixed ids (lower-case words and dashes); anything else becomes the
 * fixed code 'source-text-withheld'. A label (an instrument description, a GEX label built by the desk) is kept only when
 * it is short text of letters, digits and plain punctuation (no angle brackets, backslashes, quotes or control characters); otherwise it is withheld too.
 */
export const fixedCode = v => (typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,39}$/.test(v) ? v : v == null || v === '' ? null : 'source-text-withheld');
export const boundedLabel = v => (typeof v === 'string' && v.length <= 160 && /^[A-Za-z0-9 ,.;:()/\u00d7\u00b7#'\u2019=+%&_*^$\u03c3\u2212\u2192\u2013\u00b1\u2264-]+$/.test(v) ? v : v == null || v === '' ? null : 'label-withheld'); // \u00b1 and \u2264: selection words on gamma labels (describeSelection) // desk-built sentences and reference descriptions: letters, digits, plain punctuation; never angle brackets, backslashes, quotes or control characters
/** The alert engine's data clock (server/desk/alerts.mjs dataTime): the latest data time the market has applied, µs. */
export const dataTimeUs = m => Math.max(m.tape.length ? m.tape.time[m.tape.length - 1] : 0, m.bbo?.time || 0, m.stats?.lastTime || 0);
/** The read-model revision of a market: anything that changes bar / footprint results rebuilds them (§6). */
export const revisionOf = m => `${m.insertSeq || 0}:${m.correctionSeq || 0}:${m.sessionStart || 0}:${m.inst.key}:${m.inst.tickSize}`;
/** The market's aggressor-side provenance as a fixed code (DeskService.SIDE_BASIS): exchange-stated | none | synthetic | unknown. */
export function sideBasisCode(m) { return fixedCode(m?.sideBasis || 'unknown') || 'unknown'; }
/** Live market identity (§4): a market of a running non-simulated source, never a replay (checked by state, not by prefix). */
export function isLiveMarket(desk, id, market) {
  if (!market || desk.markets.get(id) !== market) return false;
  if (market.replayClock || market.replayPosition || String(id).startsWith('replay-')) return false;
  if (market.source === 'sim' || !desk.sources?.has(market.source)) return false;
  return true;
}

/** A market's subscription as fixed codes: the ACK text of a refusal is provider text and is never forwarded. */
/** Reference fields from a provider's REF row: a date, a currency code, a short symbol-like token, or null. */
const dateCode = v => (typeof v === 'string' && /^[0-9]{8}$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) ? v : typeof v === 'number' && Number.isInteger(v) && v > 19000000 && v < 30000000 ? String(v) : null);
const currencyCode = v => (typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : null);
const token = v => (typeof v === 'string' && /^[A-Za-z0-9 ._/-]{1,40}$/.test(v) ? v : null);
const subscriptionOf = m => { const st = fixedCode(m.subscription?.state) ?? 'none'; return { state: st, reason: st === 'refused' ? 'source-refused' : st === 'waiting' ? 'source-not-running' : null }; };

/** One market's derived bars: a TimeBarBuilder per period, advanced in bounded pieces; trimmed to the reported window. */
class BarsEntry {
  constructor(seconds, keep) { this.seconds = seconds; this.keep = keep; this.builder = null; this.revision = null; }
  remaining(market) { return this.builder && this.revision === revisionOf(market) ? market.tape.length - this.builder.processed : market.tape.length; }
  /** Advance at most `rows` rows (one piece). Returns rows still to do. */
  advance(market, rows) {
    const rev = revisionOf(market);
    if (!this.builder || this.revision !== rev) { this.builder = new TimeBarBuilder(this.seconds, market.sessionStart); this.revision = rev; }
    const b = this.builder, t = market.tape, limit = Math.min(t.length, b.processed + rows);
    if (limit > b.processed) b.update({ length: limit, time: t.time, tick: t.tick, size: t.size, side: t.side, flags: t.flags }, rev);
    if (b.bars.length > this.keep) b.bars.splice(0, b.bars.length - this.keep);
    return t.length - b.processed;
  }
}

export class SnapshotReadModel {
  constructor(desk, { now = () => Date.now(), log = m => console.error(m), reuseMs = LIMITS.reuseMs } = {}) {
    this.desk = desk; this.now = now; this.log = log; this.reuseMs = reuseMs; // reuseMs: tests with a frozen clock pass 0
    this.entries = new Map(); // market id → { market, bars60, bars300, usedAt, response }
    this.discoveryResponse = null; // { body, atMs }
    this.warming = null; // the one cooperative warm job (an entry)
    this.observed = new WeakMap(); // Market → { tradeMs, bboMs, bookMs, mboMs, lineMs } (desk application times of live lines)
    this.bucket = { tokens: LIMITS.burst, at: now() };
    this.telemetry = { readOnly: true, requests: 0, ok: 0, reused: 0, warming: 0, badRequest: 0, notFound: 0, rateLimited: 0, unavailable: 0, internal: 0, lastErrorAtMs: null, warmJobs: 0, handleMs: [] , logSuppressed: 0 };
    this.logged = new Map(); // error code → last log time (one line per minute per code)
    desk.lineObserver = (market, line, changed, imagesBefore) => this.observe(market, line, changed, imagesBefore);
  }
  /**
   * DeskService.applyLine hook: desk application time per component, live lines only. `changed` is Market.apply's own answer
   * (true when the line changed client-visible state), so a dropped print, a history row (its window, not the tape), a trade
   * image or a level update before the book's image stamps nothing. Constant work; no state on the Market.
   */
  observe(market, line, changed = true, imagesBefore = null) {
    let o = this.observed.get(market); if (!o) this.observed.set(market, o = { tradeMs: null, bboMs: null, bookMs: null, mboMs: null, lineMs: null });
    const t = this.now(); o.lineMs = t;
    // QI: Market.apply answers true for every image line; the call site hands over the book's image count from before the line, so only an applied image (PriceBook.images advanced) counts.
    switch (line[0]) { case 'T': case 'TC': case 'LP': if (changed) o.tradeMs = t; break; case 'BB': o.bboMs = t; break; case 'Q': if (changed) o.bookMs = t; break; case 'QI': if (imagesBefore !== null && market.book.images !== imagesBefore) o.bookMs = t; break; case 'D': case 'DE': o.mboMs = t; break; }
  }
  observedOf(market) { return this.observed.get(market) || { tradeMs: null, bboMs: null, bookMs: null, mboMs: null, lineMs: null }; }
  /** Bounded telemetry for /api/desk/metrics (read-only; counters only). */
  metrics() {
    const h = this.telemetry.handleMs.slice().sort((a, b) => a - b), p = q => (h.length ? h[Math.min(h.length - 1, Math.floor(q * h.length))] : null);
    const { handleMs: _h, ...rest } = this.telemetry;
    return { ...rest, entries: this.entries.size, warmingNow: Boolean(this.warming), handle: { samples: h.length, p50Ms: p(0.5), p95Ms: p(0.95), maxMs: h.length ? h[h.length - 1] : null } };
  }
  noteHandle(msTaken) { const a = this.telemetry.handleMs; a.push(Math.round(msTaken * 100) / 100); if (a.length > 256) a.shift(); }
  /** One log line per error code per minute; the rest are counted (quiet telemetry). */
  logError(code, detail) {
    const t = this.now(), last = this.logged.get(code) || 0;
    if (t - last < 60e3) { this.telemetry.logSuppressed++; return; }
    this.logged.set(code, t); if (this.logged.size > 32) this.logged.delete(this.logged.keys().next().value);
    this.log('[snapshot] ' + code + (detail ? ': ' + detail : '') + (this.telemetry.logSuppressed ? ' (' + this.telemetry.logSuppressed + ' earlier lines suppressed)' : ''));
  }
  /** Token bucket: LIMITS.ratePerSecond sustained, LIMITS.burst at once. Returns 0 when admitted, else seconds to wait. */
  admit() {
    const b = this.bucket, t = this.now();
    b.tokens = Math.min(LIMITS.burst, b.tokens + Math.max(0, t - b.at) / 1000 * LIMITS.ratePerSecond); b.at = t;
    if (b.tokens >= 1) { b.tokens -= 1; return 0; }
    return Math.max(1, Math.ceil((1 - b.tokens) / LIMITS.ratePerSecond));
  }
  envelope(body, capturedAtMs) {
    const t = this.now();
    return { schemaVersion: SNAPSHOT_SCHEMA_VERSION, responseId: randomUUID(), readOnly: true, generatedAtMs: t, generatedAt: iso(t), capturedAtMs, capturedAt: iso(capturedAtMs), ageMs: Math.max(0, t - capturedAtMs), timeZone: TIME_ZONE, ...body };
  }
  feeds() {
    const out = {};
    for (const [name, s] of Object.entries(this.desk.sourceStatus || {})) out[name] = { state: fixedCode(s?.state) ?? 'unknown', reason: fixedCode(s?.reason), sinceMs: num(s?.since), since: iso(num(s?.since)), lastUpdateMs: null, lastUpdateBasis: 'no source-wide heartbeat contract; per-component times are in the market sections' };
    return out;
  }

  // ---- discovery ---------------------------------------------------------------------------------------------------------
  discovery() {
    const hit = this.discoveryResponse, t = this.now();
    if (hit && this.reuseMs > 0 && t >= hit.atMs && t - hit.atMs <= this.reuseMs) { this.telemetry.reused++; return this.envelope(hit.body, hit.atMs); }
    this.sweep();
    const desk = this.desk, live = [], excluded = { replays: 0, simulators: 0, other: 0 };
    for (const [id, m] of desk.markets) {
      if (isLiveMarket(desk, id, m)) live.push([id, m]);
      else if (String(id).startsWith('replay-') || m.replayClock) excluded.replays++; else if (m.source === 'sim') excluded.simulators++; else excluded.other++;
    }
    live.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const markets = [];
    for (const [id, m] of live.slice(0, LIMITS.discoveryMarkets)) {
      try {
        markets.push({ id, source: m.source, exchange: token(m.inst.exchange), symbol: token(m.inst.symbol), root: token(m.inst.root), type: boundedLabel(m.inst.type), description: boundedLabel(m.inst.description), expiration: dateCode(m.inst.expiration),
          tickSize: num(m.inst.tickSize), priceDecimals: num(m.inst.priceDecimals), variableTick: Boolean(gridBands(m.inst)), referenceSource: fixedCode(m.inst.source),
          subscription: subscriptionOf(m),
          capabilities: { depth: Boolean(m.depth), mbo: Boolean(m.wantMbo), mboAvailable: m.mboAvailable ?? null, trades: m.source === 'schwab' ? 'quote-only' : 'trades', side: sideBasisCode(m), history: fixedCode(m.historyState), book: fixedCode(m.book.state), mboState: fixedCode(m.mbo.state) },
          lastSourceTimeMs: ms(m.stats?.lastTime), snapshotUrl: '/api/desk/snapshot?market=' + encodeURIComponent(id) });
      } catch (err) { excluded.malformed = (excluded.malformed || 0) + 1; this.logError('discovery-market', err?.message); } // one malformed market never fails the list
    }
    const skipped = excluded.malformed || 0; // marketCount counts the live markets the list could describe; truncated means more live markets exist than the bound (one beyond it is never described, so never counted as malformed)
    const body = { mode: 'live', hub: { pid: process.pid, uptimeS: Math.round(process.uptime()) }, feeds: this.feeds(),
      recorder: desk.recorder ? { enabled: Boolean(desk.recorder.enabled), failures: desk.recorder.failures ?? 0 } : null,
      markets, marketCount: live.length - skipped, truncated: live.length > LIMITS.discoveryMarkets, excluded, preset: PRESET.id,
      usage: { parameter: 'market', form: 'GET /api/desk/snapshot?market=<source>|<EXCHANGE:SYMBOL> (URL-encoded)', example: markets[0]?.snapshotUrl ?? '/api/desk/snapshot?market=rithmic%7CCME%3AMNQZ6', note: 'The example id is the first live market present, or a form example; it is not proof that instrument is watched.' },
      deskViews: { parameter: 'view', names: VIEWS, form: 'GET /api/desk/snapshot?view=<name> (stock and news take symbol=; size takes entry= and stop=)', note: 'the rest of the desk for an AI reader: start with view=rules (the rules file and how to read this summary)' },
      notes: ['discovery-only', 'no-implicit-market-selection', 'replays-and-simulators-excluded'] };
    this.discoveryResponse = { body, atMs: t };
    return this.envelope(body, t);
  }

  // ---- market context ----------------------------------------------------------------------------------------------------
  entryFor(id, market) {
    let e = this.entries.get(id);
    if (e && e.market !== market) { this.drop(id, e); e = null; } // replaced (remove / re-add, source switch): the old derived state goes
    if (!e) {
      e = { id, market, bars60: new BarsEntry(60, LIMITS.bars1m + 2), bars300: new BarsEntry(300, LIMITS.bars5m + 2), usedAt: this.now(), response: null, dropped: false };
      this.entries.set(id, e);
      // Least recently used goes, never the entry just made (ties: the earliest made).
      while (this.entries.size > LIMITS.entries) { let oldest = null; for (const x of this.entries.values()) if (x !== e && (!oldest || x.usedAt < oldest.usedAt)) oldest = x; this.drop(oldest.id, oldest); }
    }
    e.usedAt = this.now(); return e;
  }
  drop(id, e) { e.dropped = true; this.entries.delete(id); if (this.warming === e) this.warming = null; }
  /** Evict entries whose market is gone or replaced (called per request; no timer). */
  sweep() { for (const [id, e] of this.entries) if (this.desk.markets.get(id) !== e.market) this.drop(id, e); }
  /** Rows the bars still have to process for the market as it is now. */
  behind(e) { return Math.max(e.bars60.remaining(e.market), e.bars300.remaining(e.market)); }
  /** Advance both builders for at most SLICE_MS. Returns rows still behind. */
  slice(e) {
    const start = performance.now();
    do { e.bars60.advance(e.market, CHUNK_ROWS); e.bars300.advance(e.market, CHUNK_ROWS); } while (this.behind(e) > 0 && performance.now() - start < SLICE_MS);
    return this.behind(e);
  }
  /** The one cooperative warm job: SLICE_MS pieces with an event-loop turn between them; ends when caught up, dropped or replaced. */
  warm(e) {
    if (this.warming) return; // one at a time (§6); the next request schedules again
    this.warming = e; this.telemetry.warmJobs++;
    const step = () => {
      if (this.warming !== e) return;
      if (e.dropped || this.desk.markets.get(e.id) !== e.market) { this.warming = null; return; }
      let left = 0; try { left = this.slice(e); } catch (err) { this.warming = null; this.logError('warm-failed', err?.message); return; }
      if (left > 0) setImmediate(step); else this.warming = null;
    };
    setImmediate(step);
  }
  /**
   * The context of one live market. A request catches up only a small lag itself (SYNC_ROWS within SLICE_MS); a larger one
   * (first read of a full day, a history insert, a correction, a session change) gets `warming` bars and footprint now while
   * the warm job runs between requests. Every section is read from the same synchronous capture.
   */
  marketContext(id) {
    const desk = this.desk, market = desk.markets.get(id);
    if (!market) return { status: 404, body: { error: 'market-not-watched', reason: 'market-not-watched', market: id } };
    if (!isLiveMarket(desk, id, market)) return { status: 404, body: { error: 'market-not-live', reason: 'market-not-live', market: id, note: 'simulated and replayed markets are outside this contract' } };
    this.sweep();
    const e = this.entryFor(id, market), t = this.now();
    if (e.response && this.reuseMs > 0 && t >= e.response.atMs && t - e.response.atMs <= this.reuseMs && e.response.revision === revisionOf(market) && e.response.tapeLength === market.tape.length) { this.telemetry.reused++; return { status: 200, body: this.envelope(e.response.body, e.response.atMs) }; }
    let barsState = 'ready';
    if (this.behind(e) > 0 || !e.bars60.builder || !e.bars300.builder) { // an empty tape still needs its builders made
      if (this.behind(e) <= SYNC_ROWS && this.slice(e) === 0) barsState = 'ready';
      else { barsState = 'warming'; this.telemetry.warming++; this.warm(e); }
    }
    const captured = this.now(), body = this.buildContext(id, market, e, barsState, captured);
    e.response = { body, atMs: captured, revision: revisionOf(market), tapeLength: market.tape.length };
    return { status: 200, body: this.envelope(body, captured) };
  }
  buildContext(id, market, e, barsState, now) {
    const m = market, inst = m.inst, observed = this.observedOf(m), revision = revisionOf(m), dataUs = dataTimeUs(m);
    const source = this.desk.sourceStatus?.[m.source] || {};
    const sections = {
      price: this.priceSection(m, observed, now),
      session: this.sessionSection(m, e, now),
      bars1m: this.barsSection(m, e.bars60, LIMITS.bars1m, barsState, dataUs, now),
      bars5m: this.barsSection(m, e.bars300, LIMITS.bars5m, barsState, dataUs, now),
      footprint5m: this.footprintSection(m, e.bars300, barsState, dataUs, now),
      orderFlow: this.orderFlowSection(m, now),
      book: this.bookSection(m, observed, now),
      gex: this.gexSection(id, now),
    };
    const by = { stale: [], unavailable: [], warming: [], partial: [] };
    for (const [name, s] of Object.entries(sections)) if (by[s.state]) by[s.state].push(name);
    const status = sections.price.state === 'unavailable' ? 'unavailable' : (sections.price.state === 'stale' || sections.book.state === 'stale') ? 'stale' : (by.unavailable.length || by.warming.length || by.partial.length || by.stale.length) ? 'partial' : 'ok';
    const key = sessionKey(inst.exchange, inst.root || inst.symbol), startMs = m.sessionStart ? m.sessionStart / 1000 : null;
    return {
      market: { id, source: m.source, exchange: token(inst.exchange), symbol: token(inst.symbol), root: token(inst.root), type: boundedLabel(inst.type), description: boundedLabel(inst.description), expiration: dateCode(inst.expiration), currency: currencyCode(inst.currency), pointValue: num(inst.pointValue),
        tickSize: num(inst.tickSize), priceDecimals: num(inst.priceDecimals), display: fixedCode(inst.display), variableTick: Boolean(gridBands(inst)), referenceSource: fixedCode(inst.source), quantityUnit: inst.type === 'Stock' ? 'shares' : 'contracts' },
      mode: 'live', feeds: { [m.source]: this.feeds()[m.source] ?? { state: 'unknown', reason: null, sinceMs: null, since: null }, all: this.feeds() },
      subscription: { ...subscriptionOf(m), subscribed: Boolean(m.subscribed) },
      sourceAlert: m.sourceAlert ? { code: num(m.sourceAlert.code), atMs: num(m.sourceAlert.at), at: iso(num(m.sourceAlert.at)), text: 'the source reported a service error for this instrument (message withheld)' } : null,
      bookRefused: num(m.bookRefused), sourceState: fixedCode(source.state) ?? 'unknown', aggregated: source.aggregated ?? null,
      readModel: { revision: { tape: m.tape.length, inserts: m.insertSeq || 0, corrections: m.correctionSeq || 0, signals: m.signals?.version ?? 0, sessionStartMs: startMs, key: revision }, capturedAtMs: now, dataTimeMs: ms(dataUs), bars: barsState, observed: { lastLineMs: observed.lineMs } },
      analysisPreset: { ...PRESET, session: { startMs, start: iso(startMs), tradingDate: startMs ? tradingDate(key, startMs) : null, zone: sessionFor(key).zone, sessionKey: key, rth: startMs ? rthWindow(key, startMs).map(x => ({ ms: x, iso: iso(x) })) : null }, includeConditionTrades: m.includeConditionTrades !== false },
      freshness: { status, thresholdMs: LIMITS.staleMs, basis: 'a section is stale when its newest source event is older than thresholdMs at capture; a quiet market is stale by this policy without the feed having failed — read feeds and subscription separately', ...by },
      sections,
      notes: ['observed-tape-not-exchange-totals', 'signals-are-tradedesk-rules', 'snapshot-is-not-an-event-stream', 'levels-are-displayed-not-persistent'],
      viewBasis: 'canonical-live-market', matchesActiveWindow: null, activeWindowReason: 'active-view-not-observed',
    };
  }
  // ---- sections ----------------------------------------------------------------------------------------------------------
  priceSection(m, observed, now) {
    const inst = m.inst, t = m.tape, n = t.length, prov = {};
    // One retained observation: the tape's last row with its own (corrected) values, times and flags; a trade image (a price
    // reference with no print behind it) only while the tape is empty. Market.lastTick is not combined with a row's fields.
    let last = null;
    if (n) {
      const i = n - 1, f = t.flags[i], meta = t.meta?.get(i), sourceUs = t.lateSource.get(i) ?? t.time[i];
      last = { price: priceOf(inst, t.tick[i]), tick: t.tick[i], sourceTimeMs: ms(sourceUs), sourceTimeUs: num(sourceUs), receivedMs: meta ? ms(meta[2]) : null, observedMs: f & FLAG.HISTORY ? null : observed.tradeMs,
        size: !(f & FLAG.PRICE_ONLY) ? t.size[i] : null, side: !(f & FLAG.PRICE_ONLY) ? t.side[i] : null,
        flags: { history: Boolean(f & FLAG.HISTORY), priceOnly: Boolean(f & FLAG.PRICE_ONLY), condition: Boolean(f & FLAG.CONDITION), cancelled: Boolean(f & FLAG.CANCELLED), corrected: Boolean(f & FLAG.CORRECTED), uncertain: Boolean(f & FLAG.UNCERTAIN), late: Boolean(f & FLAG.LATE) },
        provenance: f & FLAG.HISTORY ? 'history-backfill' : f & FLAG.PRICE_ONLY ? 'level-1-last-price' : 'live-print', sideBasis: sideBasisCode(m) };
    } else if (m.lastTick != null) {
      last = { price: priceOf(inst, m.lastTick), tick: m.lastTick, sourceTimeMs: null, sourceTimeUs: null, receivedMs: null, observedMs: null, size: null, side: null, flags: null, provenance: 'trade-image' };
    }
    const bboMs = ms(m.bbo.time), bid = m.bbo.bid != null ? { price: priceOf(inst, m.bbo.bid), tick: m.bbo.bid, size: num(m.bbo.bidSize), sourceTimeMs: bboMs, observedMs: observed.bboMs } : null;
    const ask = m.bbo.ask != null ? { price: priceOf(inst, m.bbo.ask), tick: m.bbo.ask, size: num(m.bbo.askSize), sourceTimeMs: bboMs, observedMs: observed.bboMs } : null;
    const s = m.stats, sv = m.sessionValues || {};
    const ref = (field, observedTick) => {
      const v = sv[field], current = v && s[field] != null, tick = current ? s[field] : observedTick ?? null;
      return { price: priceOf(inst, tick), tick: tick ?? null, provenance: current ? 'provider' : observedTick != null ? 'observed-session-tape' : null, providerValue: v ? priceOf(inst, v.value) : null, providerSessionStartMs: v ? v.sessionStart : null, providerCurrentSession: v ? current : null };
    };
    const first = Math.min(m.sessionIndex, n) < n ? t.tick[Math.min(m.sessionIndex, n)] : null;
    prov.open = ref('open', first); prov.high = ref('high', m.sessionHigh); prov.low = ref('low', m.sessionLow);
    const close = sv.close ? { price: priceOf(inst, sv.close.value), sessionStartMs: sv.close.sessionStart, current: s.close != null, meaning: 'provider CL value; its session is stated — not relabelled as prior close' } : null;
    const settle = s.settle != null ? { price: priceOf(inst, s.settle), date: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$|^[0-9]{8}$/.test(s.settleDate || '') ? s.settleDate : null, meaning: 'settlement price (SP): a futures settlement, or a stock\'s previous close as the Schwab source dates it; not the previous session\'s last print' } : null;
    const ageMs = last?.sourceTimeMs != null ? Math.max(0, now - last.sourceTimeMs) : null, bboAge = bboMs != null ? Math.max(0, now - bboMs) : null;
    const data = { last, bid, ask, bidAskTimesIndependent: false, bboTimeBasis: 'one shared BBO source time for both sides (the newer side update)', spreadTicks: m.spreadTicks(), spread: between(inst, m.spreadTicks()),
      session: { open: prov.open, high: prov.high, low: prov.low, notCurrent: (s.notCurrent || []).map(fixedCode), marketMode: fixedCode(s.marketMode), openInterest: num(s.openInterest) }, close, settle,
      priorClose: null, changePercent: null, priorCloseReason: 'prior-close-identity-unproven', ageMs, bboAgeMs: bboAge };
    if (!last && !bid && !ask) return section('unavailable', null, m.subscribed ? 'no-prints-or-quotes-yet' : 'not-subscribed', { thresholdMs: LIMITS.staleMs, revision: m.tape.length });
    // Per component (§4): the last print and the BBO are judged separately (`stale.last`, `stale.bbo`; null = that component never
    // arrived). The section is stale only when every component present is over the threshold: a thin contract with a live quote and
    // a print minutes old is `ok` with the reason naming the old component, not a failed feed.
    const lastStale = ageMs == null ? null : ageMs > LIMITS.staleMs, bboStale = bboAge == null ? null : bboAge > LIMITS.staleMs;
    data.stale = { last: lastStale, bbo: bboStale };
    const present = [lastStale, bboStale].filter(x => x !== null), stale = present.length > 0 && present.every(Boolean);
    const reason = stale ? 'age-over-threshold' : !last ? 'no-print-yet' : (!bid || !ask) ? 'bbo-side-missing' : lastStale ? 'last-print-age-over-threshold' : bboStale ? 'bbo-age-over-threshold' : null;
    return section(stale ? 'stale' : (!last || !bid || !ask) ? 'partial' : 'ok', data, reason, { thresholdMs: LIMITS.staleMs, revision: m.tape.length, provenance: 'live market state (tape, BBO, provider session values)' });
  }
  /** Cancelled prints at or after the session index: Market.cancelledFrom scans the correction log, so its result is kept per revision in the entry (the log changes the revision). */
  cancelledCount(m, e, s0) {
    const key = revisionOf(m) + ':' + s0;
    if (e.cancelled?.key !== key) e.cancelled = { key, count: m.cancelledFrom(s0) };
    return e.cancelled.count;
  }
  sessionSection(m, e, now) {
    const inst = m.inst, t = m.tape, s0 = Math.min(m.sessionIndex, t.length), base = m.sessionBase;
    const volume = t.volume - base.volume, buy = t.buyVolume - base.buy, sell = t.sellVolume - base.sell, unknown = volume - buy - sell;
    const startMs = m.sessionStart ? m.sessionStart / 1000 : null, key = sessionKey(inst.exchange, inst.root || inst.symbol);
    const quoteOnly = m.source === 'schwab';
    const vwapTicks = volume > 0 ? m.pv / volume : null, vwap = between(inst, vwapTicks);
    const lastTick = m.lastTick, distanceTicks = vwapTicks != null && lastTick != null ? Number((lastTick - vwapTicks).toFixed(4)) : null;
    const history = { state: m.historyState, failed: Boolean(m.historyFailed), windowsOpen: m.historyWindows?.size ?? 0, ambiguous: m.historyAmbiguous || 0, sideConflicts: m.historySideConflicts || 0, dropped: m.historyDropped || 0, knownIds: m.historyKnownIds || 0, last: m.historyLast ? { rows: num(m.historyLast.rows), inserted: num(m.historyLast.inserted), result: fixedCode(m.historyLast.result) } : null };
    const data = { startMs, start: iso(startMs), tradingDate: startMs ? tradingDate(key, startMs) : null, zone: sessionFor(key).zone, segment: 'eth',
      volume: quoteOnly ? null : volume, buy: quoteOnly ? null : buy, sell: quoteOnly ? null : sell, unknown: quoteOnly ? null : unknown, delta: quoteOnly ? null : buy - sell, trades: t.length - s0 - this.cancelledCount(m, e, s0),
      exchangeVolume: m.stats.exchangeVolume != null ? { value: num(m.stats.exchangeVolume), source: fixedCode(m.stats.exchangeVolumeSource), meaning: 'provider session volume (TV / minute bars) for the current session; not the observed tape total' } : null,
      vwap: quoteOnly ? null : vwap, vwapTicks: quoteOnly ? null : (vwapTicks == null ? null : Number(vwapTicks.toFixed(6))), priceToVwapTicks: quoteOnly ? null : distanceTicks, priceToVwap: quoteOnly ? null : between(inst, distanceTicks),
      vwapBasis: quoteOnly ? 'quote-only source: no traded volume, no VWAP' : 'Σ price × size ÷ Σ size over the session tape the desk observed (cancelled prints excluded, corrected values, condition trades ' + (m.includeConditionTrades !== false ? 'included' : 'excluded') + '); may lie between ticks',
      coverage: 'observed tape totals (history back-fill + live prints); not exchange totals', sideBasis: sideBasisCode(m), unknownSideMeaning: 'volume whose aggressor side the source did not report', history, correctionSeq: m.correctionSeq || 0, corrections: m.corrections?.length || 0, quoteOnly };
    if (startMs == null) return section('unavailable', null, 'no-session-established');
    if (quoteOnly) return section('partial', data, 'quote-only-source', { revision: t.length, provenance: 'engine session; level-1 prints' });
    if (volume <= 0) return section(m.historyState === 'loading' ? 'warming' : 'partial', data, m.historyState === 'loading' ? 'history-loading' : 'no-session-volume', { revision: t.length });
    return section(m.historyState === 'loading' ? 'partial' : m.historyState === 'failed' ? 'partial' : 'ok', data, m.historyState === 'loading' ? 'history-loading' : m.historyState === 'failed' ? 'history-failed' : null, { revision: t.length, provenance: 'engine session figures (Market session tape)' });
  }
  barsSection(m, entry, count, barsState, dataUs, now) {
    const inst = m.inst, quoteOnly = m.source === 'schwab';
    if (barsState !== 'ready' || !entry.builder) return section('warming', null, 'read-model-warming', { requested: count, period: entry.seconds, revision: revisionOf(m) });
    const b = entry.builder, all = b.bars, completed = b.completed(dataUs), period = entry.seconds * 1e6, from = Math.max(0, all.length - count);
    const bars = [];
    for (let i = from; i < all.length; i++) {
      const x = all[i], done = i < completed, minutes = quoteOnly ? this.minuteVolume(m, x.start, entry.seconds) : null;
      bars.push({ startMs: ms(x.start), start: iso(ms(x.start)), endMs: ms(x.start + period), lastPrintMs: ms(x.end), state: done ? 'completed' : 'forming', priorSession: m.sessionStart ? x.start < m.sessionStart : false,
        open: priceOf(inst, x.open), high: priceOf(inst, x.high), low: priceOf(inst, x.low), close: priceOf(inst, x.close),
        volume: quoteOnly ? minutes.volume : x.volume, buy: quoteOnly ? null : x.buy, sell: quoteOnly ? null : x.sell, unknown: quoteOnly ? null : x.volume - x.buy - x.sell, delta: quoteOnly ? null : x.buy - x.sell,
        trades: x.trades, history: Boolean(x.history), corrected: x.corrected || 0, uncertain: Boolean(x.uncertain), late: x.late || 0, ...(quoteOnly ? { volumeSource: minutes.source, volumeMinutes: minutes.minutes, volumeComplete: minutes.complete } : {}) });
    }
    let gaps = 0; for (let i = 1; i < bars.length; i++) gaps += Math.max(0, Math.round((bars[i].startMs - bars[i - 1].startMs) / (entry.seconds * 1000)) - 1);
    const sessionStartMs = m.sessionStart ? m.sessionStart / 1000 : null;
    const coverage = { requested: count, returned: bars.length, missingIntervalsInWindow: gaps, firstBarStartsAtSession: bars.length && sessionStartMs != null ? bars[0].startMs <= sessionStartMs : null, priorSessionBars: bars.filter(x => x.priorSession).length, history: m.historyState, historyFailed: Boolean(m.historyFailed), fewerBecause: bars.length < count ? (m.historyState === 'loading' ? 'history-loading' : m.historyState === 'failed' ? 'history-failed' : 'session-has-fewer-bars') : null,
      quoteOnly, sideBasis: sideBasisCode(m), capability: quoteOnly ? 'quote-only: OHLC from level-1 last prices; volume from provider minute bars when present; no aggressor side' : 'trades with aggressor side where the source reports it', noFlatBars: true, completion: PRESET.barCompletion };
    const extra = { period: entry.seconds, revision: revisionOf(m), dataTimeMs: ms(dataUs), computedAtMs: now, coverage, truncated: all.length > count };
    if (!bars.length) return section(m.historyState === 'loading' ? 'warming' : 'unavailable', [], m.historyState === 'loading' ? 'history-loading' : 'no-prints-in-session', extra);
    const partial = m.historyState === 'loading' || m.historyState === 'failed' || quoteOnly;
    return section(partial ? 'partial' : 'ok', bars, m.historyState === 'loading' ? 'history-loading' : m.historyState === 'failed' ? 'history-failed' : quoteOnly ? 'quote-only-source' : null, extra);
  }
  /** Provider minute volume (Schwab MB lines) inside [start, start + seconds) for a quote-only market. */
  minuteVolume(m, startUs, seconds) {
    const n = Math.max(1, Math.round(seconds / 60)); let volume = 0, minutes = 0;
    for (let k = 0; k < n; k++) { const v = m.minuteVolume?.get(startUs + k * 60e6); if (v != null) { volume += v; minutes++; } }
    return { volume: minutes ? volume : null, minutes, complete: minutes === n, source: minutes ? 'provider-minute-bars' : null };
  }
  footprintSection(m, entry, barsState, dataUs, now) {
    const inst = m.inst, quoteOnly = m.source === 'schwab', p = PRESET.footprint;
    if (barsState !== 'ready' || !entry.builder) return section('warming', null, 'read-model-warming', { revision: revisionOf(m) });
    if (quoteOnly) return section('unavailable', null, 'quote-only-source', { revision: revisionOf(m), settings: p });
    const t = m.tape, s0 = Math.min(m.sessionIndex, t.length);
    const sessionDelta = (t.buyVolume - m.sessionBase.buy) - (t.sellVolume - m.sessionBase.sell);
    if (!dataUs || !m.sessionStart) return section('unavailable', null, 'no-session-established', { revision: revisionOf(m) });
    const currentStart = timeBucket(dataUs, entry.seconds, m.sessionStart), last = entry.builder.bars[entry.builder.bars.length - 1] || null;
    const bar = last && last.start === currentStart ? last : null;
    const base = { barStartMs: ms(currentStart), barStart: iso(ms(currentStart)), barEndMs: ms(currentStart + entry.seconds * 1e6), barId: inst.key + ':' + entry.seconds + ':' + ms(currentStart), state: 'forming', stateBasis: 'the bucket containing the data clock is by definition not complete; completed 5 m bars are in bars5m',
      sessionCumulativeDelta: sessionDelta, sessionCumulativeDeltaMeaning: 'session buy − sell volume on the observed tape (separate from the bar delta)', settings: { ...p, sizeFilter: PRESET.sizeFilter }, pocRule: PRESET.poc };
    if (!bar) return section('ok', { ...base, barDelta: null, poc: null, rows: [], imbalances: [], stacks: { buy: [], sell: [] }, prints: 0, volume: 0, coverage: { priced: 0, volume: 0, unknownSide: 0, profileComplete: true, sideBasis: sideBasisCode(m) } }, 'no-prints-in-current-bar', { revision: revisionOf(m), dataTimeMs: ms(dataUs), computedAtMs: now });
    const cells = footprintCells(bar, p.rowTicks, { minSize: 0 }), rows = cells.rows, total = cells.priced;
    const poc = finishProfile(rows, total).poc, imb = imbalances(rows, p.imbalanceRatio, p.imbalanceMin, p.rowTicks, p.stack, { compare: p.compare, zero: p.zero });
    const marked = [...new Set([...imb.buy, ...imb.sell])], ref = bar.close;
    marked.sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref) || a - b); // nearest the bar's last price first; ties → the lower row
    const keep = marked.slice(0, LIMITS.footprintRows).sort((a, b) => b - a);
    const rowsOut = keep.map(tk => { const r = rows.get(tk); return { price: priceOf(inst, tk), tick: tk, sell: r[0], buy: r[1], unknown: r[2], buyImbalance: imb.buy.has(tk), sellImbalance: imb.sell.has(tk) }; });
    const unknownSide = bar.volume - bar.buy - bar.sell, complete = total >= bar.volume && !bar.history;
    const data = { ...base, barDelta: bar.buy - bar.sell, barVolume: bar.volume, buy: bar.buy, sell: bar.sell, unknown: unknownSide, prints: bar.trades, open: priceOf(inst, bar.open), high: priceOf(inst, bar.high), low: priceOf(inst, bar.low), close: priceOf(inst, bar.close),
      poc: priceOf(inst, poc), pocTick: poc, rows: rowsOut, imbalanceRows: marked.length, stacks: { buy: imb.stackedBuy.map(([a, b]) => [priceOf(inst, a), priceOf(inst, b)]), sell: imb.stackedSell.map(([a, b]) => [priceOf(inst, a), priceOf(inst, b)]) },
      coverage: { priced: total, volume: bar.volume, unknownSide, profileComplete: complete, history: Boolean(bar.history), sideBasis: sideBasisCode(m), unknownAggressor: unknownSide > 0 ? 'rows with unknown-side volume carry it in `unknown`; it joins the POC volume but not imbalances' : null } };
    return section(complete ? 'ok' : 'partial', data, complete ? null : 'profile-incomplete', { revision: revisionOf(m), dataTimeMs: ms(dataUs), computedAtMs: now, truncated: marked.length > LIMITS.footprintRows });
  }
  orderFlowSection(m, now) {
    const inst = m.inst, eng = m.signals, list = eng?.list || [];
    if (!eng) return section('unavailable', null, 'no-signal-engine');
    // The LIMITS.signals most recently updated (u, the engine's update revision): bounded selection, no full sort, no drain.
    const top = [];
    for (const s of list) {
      if (top.length < LIMITS.signals) { top.push(s); if (top.length === LIMITS.signals) top.sort((a, b) => b.u - a.u); continue; }
      if (s.u <= top[top.length - 1].u) continue;
      let i = top.length - 1; while (i > 0 && top[i - 1].u < s.u) { top[i] = top[i - 1]; i--; } top[i] = s;
    }
    if (top.length < LIMITS.signals) top.sort((a, b) => b.u - a.u);
    const rows = top.map(s => {
      const d = s.detail || {}, kind = s.kind, detail = kind === 'sweep' ? { fromPrice: priceOf(inst, d.from), toPrice: priceOf(inst, d.to), levels: d.levels ?? null, prints: d.prints ?? null, stopRun: Boolean(d.stopRun), stopRunWithdrawnMs: ms(d.stopRunWithdrawn), grouping: d.grouping ?? null }
        : kind === 'absorption' ? { shown: d.shown ?? null, prints: d.prints ?? null, windowMs: d.windowUs != null ? d.windowUs / 1000 : null, broken: Boolean(d.broken), threshold: d.threshold ?? null }
        : { shown: d.shown ?? null, reloads: d.reloads ?? null, refills: d.refills ?? null, readds: d.readds ?? null, overfill: Boolean(d.overfill), ordersInChain: Array.isArray(d.orders) ? d.orders.length : 1 };
      const evidence = kind === 'iceberg' ? (d.basis || 'unclassified') : kind === 'sweep' ? (d.grouping === 'order-id' ? 'native-order-id' : 'inferred-time-side') + (d.stopRun ? '+stop-run-inferred' : '') : 'mbp-volume-rule';
      return { id: s.id, kind, eventTimeMs: ms(s.time), knownAtMs: ms(s.at), updateRevision: s.u, price: priceOf(inst, s.tick), tick: s.tick, side: s.side, sideMeaning: SIDE_MEANING[kind] || null, size: s.size,
        status: s.withdrawn != null ? 'withdrawn' : d.status === 'revised (correction)' ? 'revised' : d.broken ? 'broken' : 'active', withdrawnAtMs: ms(s.withdrawn), revisions: (s.revisions || []).length, lastRevision: s.revisions?.length ? { atMs: ms(s.revisions[s.revisions.length - 1][0]), size: s.revisions[s.revisions.length - 1][1] } : null,
        corrections: (d.corrections || []).length, evidence, sizeChanges: s.hist?.length ?? null, sizeHistoryGap: s.histGap ? s.histGap.map(ms) : null, detail };
    });
    const data = { signals: rows, counts: { ...eng.counts }, kept: list.length, keepLimit: eng.o?.keep ?? null, revised: eng.revised || 0, rulesVersion: SIGNAL_RULES_VERSION, engineVersion: eng.version, dataTimeMs: ms(eng.now),
      order: 'the ' + LIMITS.signals + ' most recently updated signals (highest update revision first); a withdrawn or revised signal surfaces by its update', dedupe: 'identify a signal by id; a row seen again with a higher updateRevision is an update, not a new signal; absence from this window proves nothing',
      meaning: 'TradeDesk order-flow rules v' + SIGNAL_RULES_VERSION + ' (server/desk/signals.mjs), not exchange-verified labels; not an event stream' };
    return section('ok', data, null, { revision: eng.version, truncated: list.length > LIMITS.signals, window: LIMITS.signals });
  }
  bookSection(m, observed, now) {
    const inst = m.inst, book = m.book, state = book.state, bboMs = ms(m.bbo.time);
    // Maker lists of the image (Schwab books; server/desk/book-makers.mjs): per level, at most LIMITS.bookMakers rows, largest first; null on sources without them.
    const detail = this.desk.bookMakers?.get(m.id) || null;
    const makersOf = (side, tk) => { const list = detail ? (side ? detail.asks : detail.bids).get(tk) : null; return list ? list.slice(0, LIMITS.bookMakers).map(([v, id, size, t]) => ({ venue: fixedCode(v), id: fixedCode(id), size: num(size), quoteTimeMs: ms(t) })) : null; };
    const pick = (map, counts, bestFirst, side) => { // the LIMITS.bookWindow nearest levels per side by one pass (bounded insertion), then the LIMITS.bookLevels largest within them
      const near = [];
      for (const tk of map.keys()) {
        if (near.length < LIMITS.bookWindow) { near.push(tk); if (near.length === LIMITS.bookWindow) near.sort(bestFirst); continue; }
        if (bestFirst(tk, near[near.length - 1]) >= 0) continue;
        let i = near.length - 1; while (i > 0 && bestFirst(tk, near[i - 1]) < 0) { near[i] = near[i - 1]; i--; } near[i] = tk;
      }
      if (near.length < LIMITS.bookWindow) near.sort(bestFirst);
      const rows = near.map((tk, depth) => ({ price: priceOf(inst, tk), tick: tk, size: map.get(tk) || 0, orders: counts.get(tk) || 0, depth: depth + 1 }));
      const large = rows.slice().sort((a, b) => b.size - a.size || a.depth - b.depth).slice(0, LIMITS.bookLevels).map(r => ({ ...r, makers: makersOf(side, r.tick) }));
      return { large, available: map.size, window: near.length };
    };
    const bids = pick(book.bids, book.bidOrders, (a, b) => b - a, 0), asks = pick(book.asks, book.askOrders, (a, b) => a - b, 1);
    const venues = detail?.venues ? Object.fromEntries(Object.entries(detail.venues).map(([code, t]) => [fixedCode(code), ms(t)])) : null;
    const data = { bbo: { bid: m.bbo.bid != null ? { price: priceOf(inst, m.bbo.bid), size: num(m.bbo.bidSize) } : null, ask: m.bbo.ask != null ? { price: priceOf(inst, m.bbo.ask), size: num(m.bbo.askSize) } : null, sourceTimeMs: bboMs, observedMs: observed.bboMs },
      state, depthWindow: LIMITS.bookWindow, largePerSide: LIMITS.bookLevels, ranking: 'by displayed size within the nearest ' + LIMITS.bookWindow + ' levels; ties → the level nearer the inside',
      bids: bids.large, asks: asks.large, levelsAvailable: { bids: bids.available, asks: asks.available }, levelsInWindow: { bids: bids.window, asks: asks.window },
      imageTimeMs: ms(book.imageTime), images: book.images, updates: book.updates, levelsObservedMs: observed.bookMs, levelsSourceTimeMs: null, levelsSourceTimeReason: 'market-by-price level updates carry no retained source time; the image time and the desk observation time are given',
      wait: m.bookWait ? { reason: fixedCode(m.bookWait.reason), sinceMs: ms(m.bookWait.atUs) } : null, rebuilt: m.bookRebuilt ? { reason: fixedCode(m.bookRebuilt.reason), fromMs: ms(m.bookRebuilt.fromUs), toMs: ms(m.bookRebuilt.toUs), dropped: num(m.bookRebuilt.dropped) } : null, refused: num(m.bookRefused),
      mbo: { state: m.mbo.state, available: m.mboAvailable ?? null, observedMs: observed.mboMs }, meaning: 'displayed market-by-price levels at capture; not persistent walls, not hidden orders',
      venues, makersPerLevel: LIMITS.bookMakers, makersMeaning: 'Schwab books only: each level lists the market-maker quotes behind it (venue Q Nasdaq book / N NYSE book / N+Q the same quote in both, maker id, shares, quote time as milliseconds since midnight in New York, not a date and time), largest first, at most ' + LIMITS.bookMakers + '; the size is the NYSE and Nasdaq books added together — not the whole market; null on sources without maker lists' };
    const extra = { revision: book.updates + ':' + book.images, thresholdMs: LIMITS.staleMs, provenance: 'PriceBook (market-by-price) + BBO' };
    if (!m.depth) return section('unavailable', null, 'depth-not-requested', extra);
    if (m.bookRefused != null) return section('unavailable', null, 'book-refused', { ...extra, rp: num(m.bookRefused) });
    if (state === 'empty') return section('unavailable', null, m.bookWait ? 'awaiting-image' : 'book-empty', extra);
    if (state === 'rebuilding') return section('partial', data, 'book-rebuilding', extra);
    const age = observed.bookMs != null ? now - observed.bookMs : (bboMs != null ? now - bboMs : null);
    const stale = age == null || age > LIMITS.staleMs;
    return section(stale ? 'stale' : 'ok', data, stale ? 'age-over-threshold' : null, { ...extra, ageMs: age });
  }
  gexSection(id, now) {
    const gex = this.desk.gex, r = gex?.results?.get(id) ?? null;
    if (!r) return section('unavailable', null, 'not-cached', { provenance: 'GexService.results (cached only; a GET never fetches, subscribes or refreshes)' });
    const capturedAtMs = num(r.capturedAt), chainAgeMs = capturedAtMs != null ? Math.max(0, now - capturedAtMs) : null;
    const levels = (r.levels || []).slice(0, LIMITS.gexLevels).map(l => ({ kind: fixedCode(l.kind), label: boundedLabel(l.label), sourceStrike: num(l.source), price: num(l.price), zeroDte: Boolean(l.zeroDte), value: num(l.value) }));
    const fop = r.source === 'cme' || r.source === 'schwab-fop'; // options on the future: strikes are the market's own, whatever the symbol conventions
    const projected = !fop && r.source === 'schwab' && ((r.ratio != null && r.ratio !== 1) || (r.projectedTo && r.chainSymbol && r.projectedTo !== r.chainSymbol));
    const sym = v => (typeof v === 'string' && /^[A-Za-z0-9 ._/-]{1,40}$/.test(v) ? v : null);
    const data = { source: fixedCode(r.source), status: fixedCode(r.status), label: boundedLabel(r.label), summaryWithheld: true, underlying: sym(r.underlying), chainSymbol: sym(r.chainSymbol), projectedTo: sym(r.projectedTo), spot: num(r.spot), spotBasis: boundedLabel(r.spotBasis), ratio: num(r.ratio),
      basis: fop ? 'options on the future (' + (r.source === 'cme' ? 'CME feed' : 'Schwab futures-option quotes') + '; strikes are the market\'s own); signed-GEX proxy, not dealer positioning' : projected ? 'projected ETF signed-GEX proxy: option strikes of ' + (sym(r.chainSymbol) || sym(r.underlying)) + ' mapped onto ' + sym(r.projectedTo) + ' by the ratio; not futures options and not dealer positioning' : 'the underlying\'s own option chain; signed-GEX proxy, not dealer positioning',
      method: r.method ? { id: boundedLabel(r.method.id), sign: boundedLabel(r.method.sign), units: boundedLabel(r.method.units), greeks: boundedLabel(r.method.greeks), selection: boundedLabel(r.method.selection), projection: boundedLabel(r.method.projection) } : null,
      capturedAtMs, capturedAt: iso(capturedAtMs), capturedAtMeaning: 'chain receipt at the desk, not an exchange quote time', computedAtMs: num(r.computedAt), computedAt: iso(num(r.computedAt)), chainAgeMs, chainStaleMs: LIMITS.chainStaleMs,
      liveOptions: r.liveOptions ? { atMs: num(r.liveOptions.at), updated: Boolean(r.liveOptions.updated), symbols: sym(String(r.liveOptions.symbols ?? '')) } : null, delayed: typeof r.delayed === 'boolean' ? r.delayed : fixedCode(r.delayed),
      levels, levelCount: (r.levels || []).length, totals: r.totals ? { call: num(r.totals.call), put: num(r.totals.put), net: num(r.totals.net) } : null, contracts: num(r.contracts), profileStrikes: Array.isArray(r.profile) ? r.profile.length : null,
      analyticsAsOfMs: num(r.analytics?.asOf) };
    const stale = r.status === 'stale' || (chainAgeMs != null && chainAgeMs > LIMITS.chainStaleMs);
    const state = r.status === 'unavailable' || r.status === 'error' ? 'unavailable' : r.status === 'loading' ? 'warming' : stale ? 'stale' : 'ok';
    return section(state, state === 'unavailable' ? null : data, state === 'unavailable' ? 'result-unavailable' : state === 'warming' ? 'result-loading' : stale ? 'chain-age-over-threshold' : null, { revision: r.stamp ?? r.computedAt ?? null, truncated: (r.levels || []).length > LIMITS.gexLevels, provenance: 'GexService cached result; a recent computation does not reset the chain age' });
  }
}

/**
 * The HTTP route (server/hub.mjs): method, query validation, rate limit, size bound, sanitized errors, quiet telemetry.
 * `send(status, data)` is the hub's JSON sender; headers that the contract requires (Allow, Retry-After) go on `res` first.
 */
export function snapshotRoute({ req, res, url, desk, model, views = null, send }) {
  const t0 = performance.now(), T = model?.telemetry;
  if (T) T.requests++;
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); if (T) T.badRequest++; return send(405, { error: 'method-not-allowed', reason: 'get-only' }); }
  if (!desk || !model) { if (T) T.unavailable++; return send(503, { error: 'desk-unavailable', reason: 'desk-not-running' }); }
  // The desk views (wingman.mjs): the watch panels, stock card, filings, halts, headlines, calendar, prep, journal, rules, share size.
  if (views && url.searchParams.has('view')) return viewRoute({ res, url, model, views, send, maxBytes: LIMITS.responseBytes, t0 });
  const keys = [...url.searchParams.keys()];
  for (const k of keys) if (k !== 'market') { T.badRequest++; return send(400, { error: 'invalid-query', reason: 'unknown-parameter' }); }
  const all = url.searchParams.getAll('market');
  if (all.length > 1) { T.badRequest++; return send(400, { error: 'invalid-query', reason: 'repeated-parameter' }); }
  const market = all.length ? all[0] : null;
  if (market !== null && (market.length > LIMITS.marketParam || !MARKET_ID.test(market))) { T.badRequest++; return send(400, { error: 'invalid-query', reason: 'malformed-market' }); }
  const wait = model.admit();
  if (wait) { res.setHeader('Retry-After', String(wait)); T.rateLimited++; return send(429, { error: 'rate-limited', reason: 'rate-limited', retryAfterS: wait }); }
  try {
    const r = market === null ? { status: 200, body: model.discovery() } : model.marketContext(market);
    if (r.status === 404) { T.notFound++; return send(404, r.body); }
    const text = JSON.stringify(r.body);
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > LIMITS.responseBytes) { T.internal++; T.lastErrorAtMs = model.now(); model.logError('response-too-large', bytes + ' bytes'); return send(500, { error: 'internal', reason: 'response-too-large' }); }
    T.ok++; model.noteHandle(performance.now() - t0);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(text);
  } catch (e) {
    T.internal++; T.lastErrorAtMs = model.now(); model.logError('internal', e?.message);
    return send(500, { error: 'internal', reason: 'internal-error' });
  }
}

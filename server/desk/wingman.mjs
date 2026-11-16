// AI wingman desk views — GET /api/desk/snapshot?view=… (docs/SNAPSHOT_API.md "Desk views"; Kevin, 2026-11-15).
//
// The market snapshot (snapshot.mjs) covers one market's price, bars, order flow, book and gamma. These views cover the
// rest of the desk an AI is asked about: the nine watch panels, the Stock card, Filings and Halts, headlines, the Calendar,
// the Prep panel's saved plans, the journal's trades, Kevin's rules file, and his share-size rule. Read-only: a view
// reads what a reader already holds and never makes a request of its own, never writes, and never changes a setting.
//
// How a view gets a panel's data. Each panel reader (breadth.mjs, stock-card.mjs, catalysts.mjs, news.mjs,
// events-calendar.mjs) asks its sources only while something watches it, at its own polite pace, through the desk's own
// Schwab request limiter. A view becomes one more watcher of that reader for LEASE_MS (three minutes, renewed by each
// read), exactly as an open panel would be, and then lets go. So a view never adds a request a panel would not have made,
// costs nothing when the panel is already open, and the first read of a sleeping reader answers `warming` or `stale` with
// the time of what it holds; the next read, seconds later, has fresh numbers.
//
// The positions view is the one exception to "answers at once" (Kevin, 2026-11-16: its first ask after a quiet spell
// returned positions minutes old). When what the Schwab account reader holds is missing or older than its stale limit,
// the view wakes the reader as before and then waits for the round of reads that waking starts (positions and fills),
// for at most VIEW_LIMITS.positionsWaitMs (8 s), before answering. It still makes no request of its own: the reader
// asks exactly what it would have asked anyway. It does not wait when the read is already fresh, when Schwab is not
// connected, or when Schwab is refusing. If the 8 s pass first, it answers as before (`stale` or `warming`).
//
// Never in a reply: balances, account numbers, file names of journal imports (a broker puts the account in the name),
// the SEC contact address, keys or tokens, and any headline that is or came through an X post.

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { READING_RULES, closedTrips, ctDay, ctText, dayResult, isXPost, parseRules, shareSize, tidy, withoutLongNumbers } from '../../src/core/wingman.mjs';
import { PREP_KEY } from '../../src/core/prep.mjs';
import { CARD_SYMBOL } from './stock-card.mjs';
import { readJournal, journalPath } from './journal-store.mjs';
import { ACCOUNT_LIMITS } from './schwab-account.mjs';

export const VIEWS = Object.freeze(['rules', 'watch', 'stock', 'catalysts', 'news', 'calendar', 'prep', 'journal', 'positions', 'size']);
export const VIEW_LIMITS = Object.freeze({ leaseMs: 180e3, sweepMs: 15e3, positionsWaitMs: 8000, aiCards: 2, filings: 40, halts: 60, headlinesMine: 30, headlines: 40, headlinesMacro: 20, headlinesSymbol: 60, title: 240,
  events: 80, eventDays: 8, earnings: 60, earningsDays: 3, preps: 12, prepNotes: 4000, trades: 40, fills: 60, days: 20, rulesText: 24000 });
export const RULES_FILE = 'kevin-rules.md';
const PRICE = /^\d{1,6}(\.\d{1,4})?$/, DAY = 86400e3;
const iso = t => (t == null ? null : new Date(t).toISOString());
const time = t => (typeof t === 'number' && Number.isFinite(t) && t > 0 ? t : null);
/** A moment as { …Ms, …CT } under one name: every time an AI reads has its Central text beside it. */
const at = (name, t) => ({ [name + 'Ms']: time(t), [name + 'CT']: ctText(t) });

/** One section: the snapshot contract's state / reason / data, with its data time (also in Central time), its age and the desk's warnings. */
function section(now, state, data, reason, { dataTimeMs = null, warnings = [], ...extra } = {}) {
  const t = time(dataTimeMs);
  return { state, reason: reason ?? null, dataTimeMs: t, dataTime: iso(t), dataTimeCT: ctText(t), ageMs: t == null ? null : Math.max(0, now - t), warnings: warnings.filter(Boolean).map(w => tidy(String(w), { text: 400 })), data, ...extra };
}
/** A reader's own source state as a section state. `has`: it holds something to show. */
function sourceState(state, has) {
  switch (state) {
    case 'ok': return ['ok', null];
    case 'closed': return ['ok', 'source-closed'];
    case 'stale': return [has ? 'stale' : 'unavailable', 'source-not-answering'];
    case 'starting': return [has ? 'partial' : 'warming', 'reader-starting'];
    case 'off': return ['unavailable', 'source-off'];
    case 'blocked': return [has ? 'stale' : 'unavailable', 'source-refused'];
    default: return [has ? 'stale' : 'unavailable', 'source-error'];
  }
}
/** The numbers in a panel that carry the desk's own `bad` or `stale` mark, by their path. */
function marks(value, path = '', out = { bad: [], stale: [] }, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return out;
  if (Array.isArray(value)) { value.forEach((x, i) => marks(x, path + '[' + (x?.symbol || x?.root || x?.key || i) + ']', out, depth + 1)); return out; }
  if (value.bad === true) out.bad.push(path); if (value.stale === true) out.stale.push(path);
  for (const [k, x] of Object.entries(value)) if (x && typeof x === 'object') marks(x, path ? path + '.' + k : k, out, depth + 1);
  return out;
}

export class WingmanViews {
  constructor({ desk, now = () => Date.now(), leaseMs = VIEW_LIMITS.leaseMs, positionsWaitMs = VIEW_LIMITS.positionsWaitMs, runtime = desk.runtime } = {}) {
    this.desk = desk; this.now = now; this.leaseMs = leaseMs; this.positionsWaitMs = positionsWaitMs; this.runtime = runtime;
    this.leases = new Map(); this.timer = null; this.files = new Map(); // key → { until, release }; path → { stamp, value }
  }

  // ---- leases: a view watches a reader for a while, like an open panel --------------------------------------------------
  /** Watch `key`'s reader (or renew the watch). Returns true when this call started it. `add` may throw (a full reader). */
  hold(key, add, release) {
    let lease = this.leases.get(key), started = false;
    if (!lease) { const client = { wingman: true, send() {} }; add(client); lease = { release: () => release(client) }; this.leases.set(key, lease); started = true; }
    lease.until = this.now() + this.leaseMs;
    if (!this.timer) { this.timer = setInterval(() => this.sweep(), VIEW_LIMITS.sweepMs); this.timer.unref?.(); }
    return started;
  }
  drop(key) { const lease = this.leases.get(key); if (!lease) return; this.leases.delete(key); try { lease.release(); } catch { /* the reader is already stopped */ } }
  /** Let go of every watch whose time is up; the timer stops with the last one. */
  sweep() {
    const now = this.now();
    for (const [key, lease] of this.leases) if (now >= lease.until) this.drop(key);
    if (!this.leases.size && this.timer) { clearInterval(this.timer); this.timer = null; }
  }
  stop() { for (const key of [...this.leases.keys()]) this.drop(key); this.sweep(); }
  /** Whether a real window (not a view) watches a reader. */
  panelOpen(reader) { return [...(reader.watchers || [])].some(c => !c.wingman); }
  /** A reader's snapshot: the one it last published when that is recent, else built now from what it holds (no request is made). */
  current(reader, maxAgeMs) { const l = reader.last, now = this.now(); return l && reader.timer && now - l.at >= 0 && now - l.at <= maxAgeMs ? l : reader.snapshot(); }

  /** A file's parsed value, read again only when the file changed. null when there is no file. */
  async file(path, parse) {
    let s; try { s = await stat(path); } catch { this.files.delete(path); return null; }
    const stamp = s.mtimeMs + ':' + s.size, hit = this.files.get(path);
    if (hit?.stamp === stamp) return hit.value;
    const value = { mtimeMs: Math.round(s.mtimeMs), ...(await parse(path)) };
    this.files.set(path, { stamp, value }); return value;
  }

  // ---- the views -------------------------------------------------------------------------------------------------------
  /** Query → { view, params } or { error }. One of each parameter at most; nothing unknown. */
  static parse(searchParams) {
    const allowed = new Set(['view', 'symbol', 'entry', 'stop']);
    for (const k of searchParams.keys()) { if (!allowed.has(k)) return { error: 'unknown-parameter' }; if (searchParams.getAll(k).length > 1) return { error: 'repeated-parameter' }; }
    const view = searchParams.get('view'), symbol = searchParams.get('symbol'), entry = searchParams.get('entry'), stop = searchParams.get('stop');
    if (!VIEWS.includes(view)) return { error: 'unknown-view' };
    if (symbol !== null && !(view === 'stock' || view === 'news')) return { error: 'unknown-parameter' };
    if (symbol !== null && !CARD_SYMBOL.test(symbol)) return { error: 'malformed-symbol' };
    if ((entry !== null || stop !== null) && view !== 'size') return { error: 'unknown-parameter' };
    if (view === 'size' && (!PRICE.test(entry ?? '') || !PRICE.test(stop ?? ''))) return { error: 'malformed-price' };
    return { view, params: { symbol, entry: entry === null ? null : Number(entry), stop: stop === null ? null : Number(stop) } };
  }
  /** One view's reply body (the route adds the snapshot envelope: schemaVersion, readOnly, the clocks). */
  async build(view, params = {}) {
    const now = this.now(); this.sweep();
    const sections = await this[view + 'View'](now, params), answered = this.now(); // the positions view may have waited for a read
    const by = { ok: [], partial: [], stale: [], warming: [], unavailable: [] };
    for (const [name, s] of Object.entries(sections)) (by[s.state] || by.unavailable).push(name);
    const n = Object.keys(sections).length;
    const status = by.unavailable.length === n ? 'unavailable' : by.stale.length ? 'stale' : by.ok.length === n ? 'ok' : 'partial';
    return { mode: 'live', view, params: Object.fromEntries(Object.entries(params).filter(([, v]) => v != null)), nowCT: ctText(answered),
      freshness: { status, basis: 'each section is judged by its own reader\'s rule (a panel reader says when a number is old); read each section\'s state, dataTimeCT and warnings', ...by },
      sections, reading: READING_RULES,
      notes: ['read-only', 'times-are-given-in-central-time', 'no-balances-no-account-numbers', 'x-posts-never-included', 'a-view-watches-a-reader-for-' + Math.round(this.leaseMs / 1000) + 's-like-an-open-panel'] };
  }

  /** Kevin's rules file and the reading rules. */
  async rulesFile() {
    return this.file(join(this.runtime, 'desk', RULES_FILE), async path => { const text = await readFile(path, 'utf8'); return { text, figures: parseRules(text) }; });
  }
  async rulesView(now) {
    const f = await this.rulesFile().catch(() => null);
    if (!f) return { rules: section(now, 'unavailable', null, 'rules-file-missing', { warnings: ['Kevin\'s rules file (runtime/desk/' + RULES_FILE + ') could not be read. Every rule is "not written yet" until it can be.'] }) };
    const text = withoutLongNumbers(f.text), cut = text.length > VIEW_LIMITS.rulesText;
    return { rules: section(now, 'ok', { file: 'runtime/desk/' + RULES_FILE, ...at('lastChanged', f.mtimeMs), text: cut ? text.slice(0, VIEW_LIMITS.rulesText) : text, truncated: cut, figures: f.figures,
      howToRead: 'This text is Kevin\'s rules as he last saved them. Quote the last-changed date. The Drive documents it lists are living documents: read them yourself when you can, and flag any difference instead of choosing.' },
    null, { dataTimeMs: f.mtimeMs, warnings: [cut ? 'The rules file is longer than this reply carries; the end is cut off.' : null, f.figures.missing.length ? 'The rules file does not state: ' + f.figures.missing.join(', ') + ' (not written yet).' : null] }) };
  }
  async sizeView(now, { entry, stop }) {
    const f = await this.rulesFile().catch(() => null);
    if (!f) return { shareSize: section(now, 'unavailable', null, 'rules-file-missing', { warnings: ['The risk figure comes from Kevin\'s rules file, which could not be read. No size is worked out.'] }) };
    const r = shareSize({ entry, stop, rules: f.figures });
    if (!r.ok) return { shareSize: section(now, 'unavailable', null, r.reason, { dataTimeMs: f.mtimeMs, warnings: [r.note] }) };
    return { shareSize: section(now, 'ok', { ...r, ...at('rulesLastChanged', f.mtimeMs), meaning: 'arithmetic from Kevin\'s own rule, for a long stock trade; not advice and not an instruction to trade' }, null, { dataTimeMs: f.mtimeMs, warnings: r.notes }) };
  }

  /** The nine watch panels (breadth.mjs): Regime, Anchors, Internals, Fear, Futures, Sectors, Themes, Macro, Mega-caps. */
  async watchView(now) {
    const b = this.desk.breadth, names = ['regime', 'anchors', 'internals', 'fear', 'futures', 'sectors', 'themes', 'macro', 'megacaps'];
    const started = this.hold('breadth', c => b.add(c), c => b.remove(c)), s = b.last;
    const all = (state, reason, extra) => Object.fromEntries(names.map(n => [n, section(now, state, null, reason, extra)]));
    if (!s) return all('warming', 'reader-starting', { warnings: ['The watch panels were not being read. The desk has started reading them for this request; ask again in a few seconds.'] });
    const idle = now - s.at > 5000, quotesAt = time(b.quotesAt), closed = s.state === 'closed';
    const common = [];
    if (idle) common.push('This is the picture the desk last held, from ' + ctText(s.at) + ': no watch panel was open' + (started ? ', so the desk has just started reading again. Ask again in a few seconds for current numbers.' : '.'));
    if (s.error) common.push('Schwab: ' + s.error + '.');
    else if (s.feedStale && !idle) common.push('Schwab\'s quotes are older than the desk\'s ' + s.settings?.staleSeconds + '-second limit.');
    const closeNote = closed ? 'Regular stock hours are closed: this panel shows the picture as of the close' + (s.closedAsOf ? ' (' + ctText(s.closedAsOf) + ')' : '') + ', unchanged until the next 8:30 AM CT open.' : null;
    const one = (name, data, { asOfClose = true, notes = [] } = {}) => {
      if (data == null) return section(now, 'unavailable', null, 'panel-not-computed', { dataTimeMs: quotesAt, warnings: common });
      const m = marks(data), warnings = [...common, asOfClose ? closeNote : null, ...notes.filter(x => typeof x === 'string')];
      if (m.bad.length) warnings.push('Bad data from Schwab (a number that is not a real value; do not use): ' + m.bad.slice(0, 12).join(', ') + '.');
      if (m.stale.length) warnings.push('Marked stale by the desk: ' + m.stale.slice(0, 20).join(', ') + (m.stale.length > 20 ? ' and ' + (m.stale.length - 20) + ' more' : '') + '.');
      const state = idle || s.error || s.feedStale ? (quotesAt ? 'stale' : 'unavailable') : m.stale.length || m.bad.length ? 'partial' : 'ok';
      const reason = idle ? 'reader-was-idle' : s.error ? 'schwab-not-answering' : s.feedStale ? 'quotes-older-than-limit' : m.bad.length ? 'bad-data-marked' : m.stale.length ? 'some-numbers-stale' : closed && asOfClose ? 'as-of-the-close' : null;
      return section(now, state, state === 'unavailable' ? null : tidy(data, { omit: ['funds', 'hold'], list: 45 }), reason, { dataTimeMs: quotesAt, warnings, ...(asOfClose ? at('asOfClose', closed ? s.closedAsOf : null) : {}) });
    };
    return {
      regime: one('regime', s.regime && { ...s.regime, session: s.session, marketHours: s.state, thresholds: s.settings }, { notes: [s.regime?.note] }),
      anchors: one('anchors', s.anchors), internals: one('internals', s.internals), fear: one('fear', s.fear),
      futures: one('futures', s.futures, { asOfClose: false, notes: s.futures?.notes || [] }),
      sectors: one('sectors', s.rotation?.sectors), themes: one('themes', s.rotation?.themes),
      macro: one('macro', s.macro, { asOfClose: false, notes: s.macro?.notes || [] }),
      megacaps: one('megacaps', s.megacaps),
    };
  }

  /** The Stock card (stock-card.mjs): every card a window shows, or one named stock (read for LEASE_MS when no window shows it). */
  async stockView(now, { symbol }) {
    const r = this.desk.stockCards, out = {};
    if (symbol && !r.entries.has(symbol)) {
      const mine = [...this.leases.keys()].filter(k => k.startsWith('card:'));
      if (mine.length >= VIEW_LIMITS.aiCards) this.drop(mine[0]); // the earliest asked goes: a view never holds more than aiCards cards
      try { this.hold('card:' + symbol, c => r.add(c, symbol), c => r.remove(c, symbol)); }
      catch { return { [symbol]: section(now, 'unavailable', null, 'card-limit', { warnings: ['The desk reads at most six stock cards at once and all six are in use. Close a Stock card panel, or ask about one of the open ones.'] }) }; }
    } else if (symbol && this.leases.has('card:' + symbol)) this.hold('card:' + symbol, () => {}, () => {});
    const shown = symbol ? [symbol] : [...r.entries.keys()];
    if (!shown.length) return { cards: section(now, 'unavailable', null, 'no-card-open', { warnings: ['No Stock card panel is open. Name a stock (symbol=…) to have the desk read its card.'] }) };
    for (const sym of shown) {
      const e = r.entries.get(sym), snap = r.snapshot(e), card = snap.card, quoteAt = time(snap.quoteAt), trading = card && card.phase && card.phase !== 'closed';
      const old = quoteAt != null && now - quoteAt > (trading ? 60e3 : 5 * 60e3), warnings = [snap.note || null];
      if (card && card.kind === 'other') warnings.push('Schwab does not list ' + sym + ' as a stock or fund: the card has nothing to show (stocks only).');
      if (card && card.kind !== 'other' && !snap.companyRead) warnings.push('Company numbers (float, average volume) have not been read yet.');
      if (old) warnings.push('The quote is from ' + ctText(quoteAt) + ', older than the card\'s own pace.');
      for (const rule of card?.rules || []) if (rule.pass == null && rule.why) warnings.push(rule.label + ': not known (' + rule.why + ').');
      const state = !card ? (snap.state === 'error' ? 'unavailable' : 'warming') : old ? 'stale' : snap.state === 'error' ? 'partial' : 'ok';
      const reason = !card ? (snap.state === 'error' ? 'schwab-not-answering' : 'card-starting') : old ? 'quote-old' : snap.state === 'error' ? 'schwab-partly-answering' : null;
      out[sym] = section(now, state, card ? { ...tidy(card), shownInAPanel: [...e.clients].some(c => !c.wingman), ...at('bars', snap.barsAt), rulesMeaning: 'the five momentum checks of the Stock card (the desk\'s screen for a stock in play), each pass / fail / not known; not a signal to trade' } : null, reason, { dataTimeMs: quoteAt, warnings });
    }
    return out;
  }

  /** Filings and Halts (catalysts.mjs). */
  async catalystsView(now) {
    const c = this.desk.catalysts; this.hold('catalysts', x => c.add(x), x => c.remove(x));
    const s = this.current(c, 6000), f = s.filings, h = s.halts;
    const filing = r => ({ ...at('at', r.at), form: r.form, kind: r.kind, label: r.label, tickers: r.tickers, company: r.name, filedBy: r.by || null, mine: r.mine, items: (r.items || []).map(i => i.n), link: r.link });
    const [fState, fReason] = sourceState(f.state, f.total > 0);
    const filings = section(now, fState, fState === 'unavailable' || fState === 'warming' ? null : tidy({ myStocks: s.mine, mine: f.mine.slice(0, VIEW_LIMITS.filings).map(filing), offerings: f.offerings.slice(0, VIEW_LIMITS.filings).map(filing), held: f.total, mineTotal: f.mine.length, offeringsTotal: f.offerings.length,
      meaning: 'mine = filings about Kevin\'s own stocks (the desk\'s stocks and the tickers he typed) in the last week; offerings = share-sale filings by any company in the last three days. Source: SEC EDGAR.' }, { list: VIEW_LIMITS.filings }), fReason,
    { dataTimeMs: f.lastOk, warnings: [f.note, f.state === 'stale' ? 'The SEC list has not answered since ' + ctText(f.lastOk) + '.' : null], truncated: f.mine.length > VIEW_LIMITS.filings || f.offerings.length > VIEW_LIMITS.filings });
    const rows = [...h.rows].sort((a, b) => Number(b.mine) - Number(a.mine) || b.haltAt - a.haltAt);
    const [hState, hReason] = sourceState(h.state, h.rows.length > 0 || h.lastOk > 0);
    const halts = section(now, hState, hState === 'unavailable' || hState === 'warming' ? null : tidy({ rows: rows.slice(0, VIEW_LIMITS.halts).map(r => ({ symbol: r.symbol, name: r.name, market: r.market, code: r.code, reason: r.reason, kind: r.kind, ...at('haltAt', r.haltAt), ...at('resumeQuoteAt', r.resumeQuoteAt), ...at('resumeTradeAt', r.resumeTradeAt), reopening: r.reopening, mine: r.mine, schwabStatus: r.schwab })),
      total: h.rows.length, source: h.source || null, meaning: 'today\'s halts on the exchange list (every US-listed stock), Kevin\'s own stocks first; schwabStatus is Schwab\'s own trading flag for a stock the desk follows' }, { list: VIEW_LIMITS.halts }), hReason,
    { dataTimeMs: h.lastOk, warnings: [h.note, h.state === 'stale' ? 'The halt list has not answered since ' + ctText(h.lastOk) + '.' : null], truncated: h.rows.length > VIEW_LIMITS.halts });
    return { filings, halts };
  }

  /** Headlines (news.mjs). X posts never; sources that are off are named. `symbol`: only headlines naming that ticker. */
  async newsView(now, { symbol }) {
    const n = this.desk.news; this.hold('news', x => n.add(x), x => n.remove(x));
    const s = this.current(n, 11000), seen = new Set(), all = [];
    let excluded = 0;
    for (const story of [...s.mineItems, ...s.items, ...s.macro]) { if (seen.has(story.id)) continue; seen.add(story.id); if (isXPost(story)) { excluded++; continue; } all.push(story); }
    all.sort((a, b) => b.at - a.at);
    const row = x => ({ ...at('at', x.at), title: tidy(x.title, { text: VIEW_LIMITS.title }), tickers: x.tickers, sources: x.sources, pressRelease: Boolean(x.press), macro: Boolean(x.macro), mine: Boolean(x.mine) });
    const sources = s.sources.map(x => ({ id: x.id, name: x.name, state: x.state, live: Boolean(x.live), note: x.note || null, ...at('lastOk', x.lastOk) }));
    const on = sources.filter(x => x.state !== 'off'), good = on.filter(x => x.state === 'ok'), lastOk = Math.max(0, ...sources.map(x => x.lastOkMs || 0));
    const warnings = sources.filter(x => x.state !== 'ok').map(x => x.name + (x.state === 'off' ? ' is off' : x.state === 'starting' ? ' has not answered yet' : ' is not answering (' + x.state + ')') + (x.note ? ': ' + x.note : '') + '.');
    const state = !on.length ? 'unavailable' : !good.length ? (all.length ? 'stale' : on.every(x => x.state === 'starting') ? 'warming' : 'unavailable') : good.length < on.length ? 'partial' : 'ok';
    const reason = state === 'ok' ? null : state === 'warming' ? 'reader-starting' : state === 'partial' ? 'some-sources-not-answering' : 'no-source-answering';
    const data = symbol
      ? { symbol, items: all.filter(x => x.tickers.includes(symbol)).slice(0, VIEW_LIMITS.headlinesSymbol).map(row) }
      : { mine: all.filter(x => x.mine).slice(0, VIEW_LIMITS.headlinesMine).map(row), stocks: all.filter(x => !x.mine && !x.macro).slice(0, VIEW_LIMITS.headlines).map(row), macro: all.filter(x => x.macro).slice(0, VIEW_LIMITS.headlinesMacro).map(row) };
    return { headlines: section(now, state, state === 'unavailable' || state === 'warming' ? null : { ...data, held: all.length, myStocks: s.mine, sources, sourcesOff: sources.filter(x => x.state === 'off').map(x => x.name), excludedXPosts: excluded,
      meaning: 'headlines only (never the story), newest first, each with the time its publisher gave; a ticker is never guessed from a company name. X posts are never included.' }, reason, { dataTimeMs: lastOk || null, warnings }) };
  }

  /** The Calendar (events-calendar.mjs): economic releases and earnings dates. */
  async calendarView(now) {
    const c = this.desk.eventsCalendar; this.hold('calendar', x => c.add(x), x => c.remove(x));
    const s = this.current(c, 11000), today = ctDay(now);
    const src = s.sources.map(x => ({ id: x.id, name: x.name, state: x.state, note: x.note || null, items: x.items, ...at('lastOk', x.lastOk) }));
    const judge = list => {
      const good = list.filter(x => x.state === 'ok'), has = list.some(x => x.items > 0), lastOk = Math.max(0, ...list.map(x => x.lastOkMs || 0));
      const state = good.length === list.length ? 'ok' : has ? (good.length ? 'partial' : 'stale') : list.every(x => x.state === 'starting') ? 'warming' : 'unavailable';
      return { state, reason: state === 'ok' ? null : state === 'warming' ? 'reader-starting' : state === 'partial' ? 'some-sources-not-answering' : 'no-source-answering', lastOk: lastOk || null,
        warnings: list.filter(x => x.state !== 'ok').map(x => x.name + (x.state === 'starting' ? ' has not answered yet' : x.state === 'off' ? ' is off' : ' is not answering (' + x.state + ')') + (x.note ? ': ' + x.note : '') + '.') };
    };
    const event = e => ({ ...at('at', e.at), title: e.title, importance: e.importance, forecast: e.forecast || null, previous: e.previous || null, source: e.source });
    const window = s.events.filter(e => e.at < now + VIEW_LIMITS.eventDays * DAY), econ = judge(src.filter(x => x.id !== 'nasdaq')), next = s.events.find(e => e.importance === 'high' && e.at > now);
    const economic = section(now, econ.state, econ.state === 'unavailable' || econ.state === 'warming' ? null : tidy({ todayCT: today, today: window.filter(e => ctDay(e.at) === today).map(event), nextHighImportance: next ? event(next) : null, events: window.slice(0, VIEW_LIMITS.events).map(event), sources: src.filter(x => x.id !== 'nasdaq'),
      meaning: 'US economic releases from yesterday to ' + VIEW_LIMITS.eventDays + ' days ahead, oldest first. No source gives the released number fast enough: there is never an "actual" here, only the forecast and the previous value. Forex Factory is unofficial.' }, { list: VIEW_LIMITS.events }),
    econ.reason, { dataTimeMs: econ.lastOk, warnings: econ.warnings, truncated: window.length > VIEW_LIMITS.events });
    const days = s.earningsDays.slice(0, VIEW_LIMITS.earningsDays), rows = s.earnings.filter(r => days.includes(r.date)), earn = judge(src.filter(x => x.id === 'nasdaq'));
    const picked = [...rows.filter(r => r.mine || r.mega), ...rows.filter(r => !r.mine && !r.mega)].slice(0, VIEW_LIMITS.earnings).sort((a, b) => a.date.localeCompare(b.date));
    const earnings = section(now, earn.state, earn.state === 'unavailable' || earn.state === 'warming' ? null : tidy({ days, rows: picked.map(r => ({ date: r.date, when: r.when, symbol: r.symbol, name: r.name, mine: r.mine, megaCap: r.mega, epsForecast: r.eps || null })),
      meaning: 'companies reporting on the next ' + VIEW_LIMITS.earningsDays + ' business days: Kevin\'s stocks and the mega-caps first, then the biggest companies. when = before the open, after the close, or unknown. Nasdaq.com does not mark a date confirmed or projected.' }, { list: VIEW_LIMITS.earnings }),
    earn.reason, { dataTimeMs: earn.lastOk, warnings: earn.warnings, truncated: rows.length > VIEW_LIMITS.earnings });
    return { economic, earnings };
  }

  /** The Prep panel's saved plans: prior-session levels as they stood at the save, bias, key levels, notes (the browser's copy mirrored to the desk). */
  async prepView(now) {
    const mirror = await this.file(join(this.runtime, 'desk', 'browser-state.json'), async path => {
      const j = JSON.parse(await readFile(path, 'utf8')), raw = j?.keys?.[PREP_KEY]; let preps = [];
      try { const v = raw ? JSON.parse(raw) : null; if (Array.isArray(v?.preps)) preps = v.preps; } catch { /* unreadable prep store: shown as none */ }
      return { savedAt: Date.parse(j?.savedAt) || null, preps };
    }).catch(() => null);
    if (!mirror) return { prep: section(now, 'unavailable', null, 'no-browser-copy', { warnings: ['The desk holds no copy of the browser\'s saved preps yet (the main desk window sends one when it saves).'] }) };
    const latest = new Map();
    for (const p of mirror.preps) { if (!p || typeof p.symbol !== 'string' || typeof p.date !== 'string') continue; const k = p.symbol + '@' + p.date, cur = latest.get(k); if (!cur || (p.version || 0) > (cur.version || 0)) latest.set(k, { ...p, versions: (cur?.versions || 0) + 1 }); else cur.versions++; }
    const list = [...latest.values()].sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || 0) - (a.savedAt || 0)).slice(0, VIEW_LIMITS.preps);
    const data = tidy({ preps: list.map(p => ({ symbol: p.symbol, exchange: p.exchange ?? null, market: p.market ?? null, forSession: p.date, version: p.version ?? null, versions: p.versions, ...at('savedAt', p.savedAt), dataSource: p.source ?? null, bias: p.bias || null,
      priorSessionLevels: p.levels ?? null, keyLevels: (p.keyLevels || []).slice(0, 20).map(k => ({ price: k.price, label: k.label })), notes: withoutLongNumbers(String(p.notes || '')).slice(0, VIEW_LIMITS.prepNotes) })), total: latest.size,
    meaning: 'Kevin\'s own saved preps, the latest version for each market and session, newest session first. priorSessionLevels are the prior completed session\'s levels from the desk\'s own data as they stood when he saved; bias, key levels and notes are his words.' }, { text: VIEW_LIMITS.prepNotes, list: 20 });
    return { prep: section(now, 'ok', data, list.length ? null : 'no-prep-saved', { dataTimeMs: mirror.savedAt ?? mirror.mtimeMs, warnings: ['Preps live in the browser; this is the copy the desk last received (' + ctText(mirror.savedAt ?? mirror.mtimeMs) + '). A prep saved after that is not here yet.', list.length ? null : 'No prep has been saved.'] }) };
  }

  /** The journal's closed trades and results. Imported fills only (the evening CSV); never an account, never a file name. */
  async journalView(now) {
    let j; try { j = await this.file(journalPath(this.runtime), async () => { const d = await readJournal(this.runtime); return { fills: d?.executions || [], table: d?.settings?.instruments || {}, importedAt: typeof d?.importedAt === 'number' ? d.importedAt : Date.parse(d?.importedAt) || null }; }); }
    catch { return { journal: section(now, 'unavailable', null, 'journal-unreadable', { warnings: ['The saved journal could not be read.'] }) }; }
    if (!j) return { journal: section(now, 'unavailable', null, 'no-journal-yet', { warnings: ['Nothing has been imported into the journal yet.'] }) };
    const fills = [...j.fills].sort((a, b) => a.time - b.time), { trips, open } = closedTrips(fills, j.table), rules = (await this.rulesFile().catch(() => null))?.figures || null;
    const today = ctDay(now), days = [...new Set(trips.map(t => ctDay(t.exitTime)))].sort().slice(-VIEW_LIMITS.days);
    const priced = trips.filter(t => t.pnl != null), usd = priced.filter(t => t.currency == null || t.currency === 'USD');
    const trade = t => ({ symbol: t.symbol, direction: t.direction > 0 ? 'long' : 'short', qty: t.qty, entry: t.entry, exit: t.exit, ...at('entry', t.entryTime), ...at('exit', t.exitTime), points: t.points, result: t.pnl, commission: t.commission, net: t.net, currency: t.currency, fills: t.fills });
    const openBy = new Map(); for (const o of open) openBy.set(o.symbol, (openBy.get(o.symbol) || 0) + o.qty);
    const data = tidy({ today: dayResult(trips, today, rules?.dailyStop ?? null), days: days.map(d => dayResult(trips, d)).reverse(), trades: trips.slice(-VIEW_LIMITS.trades).reverse().map(trade),
      totals: { closedTrades: trips.length, withDollarResult: usd.length, wins: usd.filter(t => t.pnl > 0).length, losses: usd.filter(t => t.pnl < 0).length, gross: usd.length ? Math.round(usd.reduce((n, t) => n + t.pnl, 0) * 100) / 100 : null, notPriced: trips.length - usd.length },
      notClosedInJournal: [...openBy].filter(([, q]) => q !== 0).map(([symbol, qty]) => ({ symbol, qty })), fills: fills.length, ...at('lastImport', j.importedAt),
      meaning: 'closed trades worked out from the imported fills, flat to flat, newest first. result is before commissions; net only when every commission is known. A trade with no known multiplier has a result of null and is counted in notPriced, never guessed.' }, { list: VIEW_LIMITS.trades });
    return { journal: section(now, 'ok', data, fills.length ? null : 'journal-empty', { dataTimeMs: j.importedAt ?? j.mtimeMs, truncated: trips.length > VIEW_LIMITS.trades,
      warnings: ['The journal holds only what was imported (the evening file). Trades made since the last import are not in it, so "today" here is not a live figure and cannot show whether the daily stop has been reached right now.', fills.length ? null : 'The journal has no fills.'] }) };
  }

  /**
   * Schwab positions, today's fills and the day's closed result (schwab-account.mjs), read while a view watches. Only
   * symbol, kind, quantity, average price, fills and closed trades: no balance, no account number, no order id.
   * A first ask after a quiet spell waits (at most positionsWaitMs) for the reads its own waking started, so it answers
   * with a fresh read instead of the old one; see the top of this file.
   */
  async positionsView(now) {
    const r = this.desk.schwabAccount;
    if (!r) { const off = { warnings: ['This desk has no Schwab account reader.'] }; return { positions: section(now, 'unavailable', null, 'no-account-reader', off), fills: section(now, 'unavailable', null, 'no-account-reader', off) }; }
    const started = this.hold('schwab-account', c => r.add(c), c => r.remove(c));
    // Missing or old, a round of reads under way, Schwab connected, and not refusing (a note left from before the reader
    // slept does not count: the round just started is the fresh try). Then wait for that round; no request is added.
    const aged = t => !t || now - t > ACCOUNT_LIMITS.staleMs, wanting = r.positions == null || r.fills == null || aged(r.positionsAt) || aged(r.tradesAt);
    if (wanting && r.busy && r.connected() && (started || !(r.positionsNote || r.tradesNote))) { await r.settled(this.positionsWaitMs); now = this.now(); }
    const rules = (await this.rulesFile().catch(() => null))?.figures || null, s = r.snapshot(rules?.dailyStop ?? null), stale = t => now - t > ACCOUNT_LIMITS.staleMs;
    const judge = (at, note, has) => !has ? (note ? ['unavailable', 'schwab-not-answering'] : ['warming', 'reader-starting']) : note || stale(at) ? ['stale', note ? 'schwab-not-answering' : 'read-older-than-limit'] : ['ok', null];
    const p = s.positions, [pState, pReason] = judge(p.at, p.note, p.rows != null);
    const positions = section(now, pState, p.rows == null ? null : tidy({ rows: p.rows, count: p.rows.length, accountsRead: s.accounts, scope: s.scope,
      meaning: 'open positions in the Schwab accounts read (see scope), one row per position. quantity is signed (negative = short); averagePrice is Schwab\'s average cost per share or contract. No balances and no account numbers are read into this summary.' }, { list: 80 }),
    pReason, { dataTimeMs: p.at, warnings: [p.note ? 'Schwab: ' + p.note + '.' : null, p.rows != null && !p.note && stale(p.at) ? 'Positions were last read at ' + ctText(p.at) + '.' : null, pState === 'warming' ? 'Positions were not being read. The desk has started; ask again in a few seconds.' : null] });
    const t = s.trades, [tState, tReason] = judge(t.at, t.note, t.read);
    const trade = x => ({ symbol: x.symbol, kind: x.kind, direction: x.direction > 0 ? 'long' : 'short', qty: x.qty, entry: x.entry, exit: x.exit, ...at('entry', x.entryTime), ...at('exit', x.exitTime), points: x.points, result: x.pnl, fees: x.commission, net: x.net });
    const fill = x => ({ ...at('at', x.time), symbol: x.symbol, kind: x.kind, side: x.side > 0 ? 'buy' : 'sell', qty: x.qty, price: x.price, fees: x.commission, effect: x.closing ? 'closing' : x.opening ? 'opening' : null });
    const warnings = [t.note ? 'Schwab: ' + t.note + '.' : null, t.read && !t.note && stale(t.at) ? 'Fills were last read at ' + ctText(t.at) + '.' : null, tState === 'warming' ? 'Fills were not being read. The desk has started; ask again in a few seconds.' : null];
    if (t.read) {
      if (rules?.dailyStop == null) warnings.push('The rules file does not state the daily stop (not written yet): the result is given with no limit beside it.');
      else if (t.stocks.stopReached) warnings.push('Stocks: today\'s closed trades are at or past the daily stop in the rules file (' + t.stocks.dailyStop + ').');
      if (t.orphansToday.length) warnings.push('Not in the result: ' + t.orphansToday.length + ' closing fill(s) today (' + [...new Set(t.orphansToday.map(o => o.symbol))].slice(0, 8).join(', ') + ') closed a position opened more than ' + s.windowDays + ' days ago, so its cost is not known here.');
      if (t.stocks.notPriced + t.futures.notPriced + t.other > 0) warnings.push('Some closed trades have no dollar result here (a multiplier the desk does not know, or a kind that is neither a stock nor a future).');
      if (t.futures.closedTrades) warnings.push('The daily stop in the rules file is written under Stocks: futures results are shown apart and are not counted against it.');
    }
    const fills = section(now, tState, !t.read ? null : tidy({ dayCT: t.day, stocksToday: t.stocks, futuresToday: t.futures, closedTrades: t.closed.slice(-VIEW_LIMITS.trades).reverse().map(trade), fills: t.fills.slice(-VIEW_LIMITS.fills).reverse().map(fill), fillsToday: t.fills.length, scope: s.scope,
      meaning: 'today is the Central calendar day. Fills are Schwab\'s executed trades, newest first. Closed trades are worked out flat to flat from the last ' + s.windowDays + ' days of fills, so a position opened earlier this week is paired correctly. The result counts closed trades only: an open losing position is not in it (Kevin\'s rule). stopReached and roomLeft compare the stocks result with the daily stop in his rules file.' }, { list: VIEW_LIMITS.fills }),
    tReason, { dataTimeMs: t.at, warnings, truncated: t.read && (t.fills.length > VIEW_LIMITS.fills || t.closed.length > VIEW_LIMITS.trades) });
    return { positions, fills };
  }
}

/**
 * The HTTP side of ?view=… (called by snapshotRoute after its method and desk checks): the same rate limit, size bound,
 * envelope, sanitized errors and quiet telemetry as the market snapshot.
 */
export async function viewRoute({ res, url, model, views, send, maxBytes, t0 = performance.now() }) {
  const T = model.telemetry, q = WingmanViews.parse(url.searchParams);
  if (q.error) { T.badRequest++; return send(400, { error: 'invalid-query', reason: q.error, views: VIEWS }); }
  const wait = model.admit();
  if (wait) { res.setHeader('Retry-After', String(wait)); T.rateLimited++; return send(429, { error: 'rate-limited', reason: 'rate-limited', retryAfterS: wait }); }
  try {
    const body = await views.build(q.view, q.params), text = JSON.stringify(model.envelope(body, model.now())), bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > maxBytes) { T.internal++; T.lastErrorAtMs = model.now(); model.logError('response-too-large', q.view + ' ' + bytes + ' bytes'); return send(500, { error: 'internal', reason: 'response-too-large' }); }
    T.ok++; T.views = (T.views || 0) + 1; model.noteHandle(performance.now() - t0);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(text);
  } catch (e) {
    T.internal++; T.lastErrorAtMs = model.now(); model.logError('internal', 'view ' + q.view + ': ' + e?.message);
    return send(500, { error: 'internal', reason: 'internal-error' });
  }
}

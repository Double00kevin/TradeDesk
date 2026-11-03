// Asset adapters (F17.04; rules and contract: docs/ADAPTERS.md): the declaration a new instrument source gives the desk,
// a registry, a conformance run over the lines it emits, and the simulator as the reference adapter. Not a replay-engine
// source: nothing here changes how lines are applied to a market.

import { Simulator } from './simulator.mjs';
import { CAPS } from '../../src/core/capabilities.mjs';

export const ADAPTER_API = 1;
export const RESERVED_SOURCES = ['rithmic', 'sim', 'schwab', 'alpaca'];
export const CAP_STATES = ['yes', 'entitlement', 'conditional', 'not-implemented', 'no', 'synthetic', 'unknown'];
// 'LP' (level-1 last price) and 'MB' (provider minute bar) are the desk's own lines from level-1 sources (server/desk/schwab.mjs, alpaca.mjs).
// 'TS' (tape short): a minute's provider bar counts prints the source did not deliver; the desk fetches that minute back (not recorded: the back-fill's own lines are).
export const LINE_TYPES = new Set(['S', 'T', 'TC', 'TX', 'TR', 'BB', 'QI', 'Q', 'QE', 'D', 'DE', 'HI', 'LO', 'OP', 'CL', 'SP', 'OI', 'TV', 'MM', 'LP', 'MB', 'TS',
  'BAR', 'BARE', 'REF', 'INC', 'SR', 'EX', 'OL', 'IU', 'VAP', 'HTE', 'ACK', 'AGG', 'GAP', 'SCAP', 'SE']);
const SOURCE_STATES = ['connecting', 'connected', 'reconnecting', 'degraded', 'stopped', 'error', 'unavailable'];

/** Problems with an adapter declaration (rule A1); empty when it is valid. `builtin` allows the reserved ids. */
export function validateDeclaration(a, { builtin = false } = {}) {
  const e = [];
  if (!a || typeof a !== 'object') return ['declaration: not an object'];
  if (a.api !== ADAPTER_API) e.push('declaration: unsupported adapter API ' + a.api + ' (this desk: ' + ADAPTER_API + ')');
  if (typeof a.id !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(a.id) || a.id.startsWith('replay-')) e.push('declaration: invalid source id ' + JSON.stringify(a.id));
  else if (!builtin && RESERVED_SOURCES.includes(a.id)) e.push('declaration: source id ' + a.id + ' is reserved for a built-in source');
  if (typeof a.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(a.version)) e.push('declaration: version must be major.minor.patch');
  if (typeof a.label !== 'string' || !a.label || a.label.length > 60) e.push('declaration: label must be 1–60 characters');
  if (!a.capabilities || typeof a.capabilities !== 'object') e.push('declaration: no capabilities');
  else for (const [key] of CAPS) {
    const c = a.capabilities[key];
    if (!Array.isArray(c) || !CAP_STATES.includes(c[0]) || typeof c[1] !== 'string' || !c[1]) e.push('declaration: capability ' + key + ' must be [state, reason] with a state in ' + CAP_STATES.join('/'));
  }
  if (a.capabilities) for (const key of Object.keys(a.capabilities)) if (!CAPS.some(([k]) => k === key)) e.push('declaration: unknown capability ' + key);
  if (!Array.isArray(a.exchanges) || !a.exchanges.length || a.exchanges.some(x => typeof x !== 'string' || !/^[A-Z0-9]{2,10}$/.test(x))) e.push('declaration: exchanges must list exchange codes');
  if (!a.example || typeof a.example.ex !== 'string' || typeof a.example.sym !== 'string' || !a.example.sym) e.push('declaration: example { ex, sym } missing');
  else if (Array.isArray(a.exchanges) && !a.exchanges.includes(a.example.ex)) e.push('declaration: example exchange ' + a.example.ex + ' is not in exchanges');
  if (typeof a.create !== 'function') e.push('declaration: create(options) missing');
  return e;
}

/** Registered sources by id (built-in and added). No instrument allowlist: any EX:SYM the source accepts is a market. */
export class AdapterRegistry {
  constructor(builtins = [simAdapter]) { this.adapters = new Map(); for (const a of builtins) this.register(a, { builtin: true }); }
  register(adapter, { builtin = false } = {}) {
    const errors = validateDeclaration(adapter, { builtin });
    if (errors.length) throw Error('Adapter refused: ' + errors.join('; '));
    if (this.adapters.has(adapter.id)) throw Error('Adapter refused: source id ' + adapter.id + ' is already registered');
    this.adapters.set(adapter.id, adapter); return adapter;
  }
  get(id) { return this.adapters.get(id) || null; }
  has(id) { return this.adapters.has(id); }
  list() { return [...this.adapters.values()]; }
  /** What the desk shows for a source: identity, label and the declared capability rows. */
  describe(id) { const a = this.get(id); return a && { adapter: { id: a.id, version: a.version, label: a.label }, capabilities: structuredClone(a.capabilities), exchanges: [...a.exchanges] }; }
}

const usable = (a, key) => a.capabilities?.[key]?.[0] !== 'no';
const near = (x, step) => Math.abs(x / step - Math.round(x / step)) <= 1e-9 * Math.max(1, Math.abs(x / step));

/**
 * Line checker for one adapter (rules A2–A11). feed(line) records errors; finish() adds the end-of-run checks.
 * Exported so a recorded run of a real source can be checked the same way.
 */
export function lineChecker(adapter) {
  const errors = [], counts = { lines: 0, trades: 0, history: 0, book: 0, mbo: 0, late: 0 }, seen = new Set();
  const err = (rule, text, line) => { const key = rule + text; if (seen.has(key)) return; seen.add(key); errors.push(text + ' (' + rule + ': ' + JSON.stringify(line).slice(0, 160) + ')'); };
  let connected = false;
  const keys = new Map(); // key → { tick, point, image, mbo, last }
  const k = key => { let s = keys.get(key); if (!s) keys.set(key, s = { tick: null, point: null, image: false, mbo: 'none', last: -Infinity }); return s; };
  const openTrades = new Map(); // request id → key
  const pendingAcks = new Map(); // request id → op
  const ordered = (key, time, line) => {
    const s = k(key);
    if (!Number.isFinite(time)) { err('A7', 'out-of-order source time: no source time', line); return; }
    if (time < s.last) { if (adapter.latePrints && (line[0] === 'T' || line[0] === 'TC')) counts.late++; else err('A7', 'out-of-order source time for ' + key, line); }
    else s.last = time;
  };
  const cap = (key, line) => { if (!usable(adapter, key)) err('A9', 'undeclared capability used: ' + key, line); };
  function feed(line) {
    counts.lines++;
    if (!Array.isArray(line) || typeof line[0] !== 'string' || !LINE_TYPES.has(line[0])) { err('A2', 'unknown line type', line); return; }
    const type = line[0];
    if (type === 'S') { if (!SOURCE_STATES.includes(line[1])) err('A2', 'unknown line type: S state ' + line[1], line); if (line[1] === 'connected' || line[1] === 'degraded') connected = true; return; }
    if (type === 'ACK') { pendingAcks.delete(line[1]); return; }
    if (type === 'SE') { if (typeof line[1] !== 'string' || !line[1].includes(':')) err('A2', 'unknown line type: SE without an instrument key', line); return; } // a service error about one instrument (a status, not market data)
    if (type === 'AGG') return;
    if (!connected) err('A3', 'market line before connected', line);
    switch (type) {
      case 'REF': { const row = line[3]; if (Array.isArray(row) && row[0] && row[1]) { const p = Number(row[8]); if (p > 0) k(row[0] + ':' + row[1]).point = p; } return; }
      case 'INC': { const rows = line[4]; const tick = Array.isArray(rows) && rows.length ? Number(rows[0]?.[4]) : NaN; if (tick > 0) k(line[2]).tick = tick; return; }
      case 'T': case 'TC': {
        cap('trades', line); const key = line[1], s = k(key), cb = line[2], side = line[6];
        if (side !== 'B' && side !== 'S' && side !== '') err('A8', 'invalid aggressor side ' + JSON.stringify(side) + ' (unknown must be "")', line);
        else if (side !== '' && !usable(adapter, 'side')) err('A8', 'side assigned though the adapter declares no aggressor side', line);
        if (!(Number.isInteger(line[5]) && line[5] > 0)) err('A2', 'unknown line type: trade size must be a positive whole number', line);
        if (!(Number.isInteger(line[3]) && line[3] > 1e15)) err('A7', 'out-of-order source time: source time must be whole µs since epoch', line);
        if (s.tick == null) err('A5', 'no tick size for ' + key + ' before its first trade', line);
        if (s.point == null) err('A5', 'no point value for ' + key + ' before its first trade', line);
        if (!Number.isFinite(line[4]) || (s.tick && !near(line[4], s.tick))) err('A11', 'price off the tick grid of ' + key, line);
        if (cb === 'H') {
          cap('tradeHistory', line); counts.history++;
          if (openTrades.get(line[13]) !== key) err('A10', 'history row outside a request', line);
        } else { counts.trades++; if (cb === 'U') ordered(key, line[3], line); }
        return;
      }
      case 'TX': case 'TR': cap('corrections', line); return;
      case 'BB': cap('quotes', line); if (line[8] === 'U') ordered(line[1], line[7], line); return;
      case 'QI': cap('depth', line); k(line[1]).image = true; counts.book++; return;
      case 'Q': {
        cap('depth', line); const s = k(line[1]);
        if (!s.image) err('A6', 'book delta before image for ' + line[1], line);
        if (s.tick && !near(line[3], s.tick)) err('A11', 'price off the tick grid of ' + line[1], line);
        if (line[8] === 'U') ordered(line[1], line[9], line); counts.book++; return;
      }
      case 'D': {
        cap('mbo', line); const s = k(line[1]), cb = line[10];
        if (cb === 'I') { if (s.mbo !== 'ready') s.mbo = 'rebuilding'; }
        else { if (s.mbo !== 'ready') err('A6', 'MBO delta before rebuild for ' + line[1], line); if (cb === 'U') ordered(line[1], line[9], line); }
        counts.mbo++; return;
      }
      case 'DE': cap('mbo', line); k(line[1]).mbo = 'ready'; return;
      case 'BAR': cap('barHistory', line); return;
      case 'HTE': if (!openTrades.has(line[1])) err('A10', 'history row outside a request: HTE for an unknown request', line); openTrades.delete(line[1]); return;
      default: return;
    }
  }
  return {
    feed, errors, counts,
    /** The run sent this command (expects an ACK; a 'trades' request opens a history window for its key). */
    sent(command) { pendingAcks.set(command.id, command.op); if (command.op === 'trades') openTrades.set(command.id, command.ex + ':' + command.sym); },
    finish({ waitHistory = true } = {}) {
      for (const [id, op] of pendingAcks) err('A4', 'no ACK for ' + op + ' request ' + id, { id, op });
      if (waitHistory) for (const [id, key] of openTrades) err('A10', 'no HTE for trades request ' + id + ' (' + key + ')', { id, key });
      return { ok: !errors.length, errors: [...errors], counts: { ...counts } };
    },
  };
}

/**
 * Conformance run (docs/ADAPTERS.md#conformance): declaration, then a short run with the desk's own clock — start, sub the
 * example, trades history and bars when declared, `runMs` of source time, unsub, stop.
 * @returns {Promise<{ ok: boolean, errors: string[], counts: any }>}
 */
export async function checkAdapter(adapter, { runMs = 2000, startUs = Date.UTC(2026, 9, 14, 14, 30) * 1000, stepMs = 50, realTime = false } = {}) {
  const declared = validateDeclaration(adapter, { builtin: RESERVED_SOURCES.includes(adapter?.id) });
  if (declared.length) return { ok: false, errors: declared, counts: {} };
  let now = startUs; const clock = () => now;
  const source = adapter.create({ clock });
  const check = lineChecker(adapter); let stopped = false;
  const off = source.onLine(line => { if (stopped && line?.[0] === 'S' && line[1] === 'stopped') stopped = 'reported'; check.feed(line); });
  const advance = async ms => {
    if (typeof source.pump === 'function' && !realTime) { for (let t = 0; t < ms; t += stepMs) { now += stepMs * 1000; source.pump(now); } }
    else await new Promise(r => setTimeout(r, ms));
  };
  let id = 1; const send = c => { const command = { ...c, id: id++ }; check.sent(command); source.send(command); };
  // Real-time sources run their own timers; a pump-driven one is stepped only here.
  const timers = typeof source.pump === 'function' && !realTime;
  await source.start();
  if (timers && source.timer) { clearInterval(source.timer); }
  await advance(stepMs);
  const { ex, sym } = adapter.example;
  send({ op: 'sub', ex, sym, depth: true, mbo: true });
  if (usable(adapter, 'tradeHistory')) send({ op: 'trades', ex, sym, start: Math.floor(now / 1e6) - 3600, end: 0 });
  if (usable(adapter, 'barHistory')) send({ op: 'bars', ex, sym, type: 'minute', period: 1, start: Math.floor(now / 1e6) - 1800, end: Math.floor(now / 1e6), profile: false });
  await advance(runMs);
  send({ op: 'unsub', ex, sym });
  await advance(stepMs);
  stopped = true; await source.stop();
  off();
  const result = check.finish();
  if (stopped !== 'reported') { result.errors.push('no S stopped after stop() (A12)'); result.ok = false; }
  return result;
}

/** The reference adapter: the desk's simulator, unchanged (same object DeskService used before adapters existed). */
export const simAdapter = Object.freeze({
  api: ADAPTER_API, id: 'sim', version: '1.0.0', label: 'Simulated (offline)',
  capabilities: Object.fromEntries(CAPS.map(([key]) => [key, key === 'sequence' ? ['no', 'The simulator has no sequence contract.']
    : key === 'entitlement' ? ['synthetic', 'Simulated offline data: no entitlement applies.'] : ['synthetic', 'Simulated offline data: not market behaviour.']])),
  exchanges: ['CME', 'CBOT', 'NYMEX', 'COMEX', 'EUREX'],
  example: { ex: 'CME', sym: 'ESZ6' },
  latePrints: false, connectOnWatch: true,
  create: (options = {}) => new Simulator(options),
});

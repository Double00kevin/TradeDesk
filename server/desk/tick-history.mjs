// Tick history of earlier sessions (F06.04; TradeDesk's rule: docs/DEFINITIONS.md#tick-history). On demand only: the
// provider's trade history (`trades` with a start and an end — the Rithmic bridge's replayTrades, Worker.cs) of N earlier
// trading sessions, one request per session, newest earlier session first. The prints are returned to the asking chart:
// never merged into the market's tape and never recorded (the replay engine is not involved). Stated limits below.
import { sessionStart, sessionKey } from '../../src/core/session.mjs';
import { splitKey } from '../../src/core/instrument.mjs';

export const TICK_HISTORY_LIMITS = Object.freeze({ maxSessions: 5, maxPrints: 1_000_000, timeoutMs: 300_000 });

/**
 * The windows [fromUs, toUs) of the `n` trading sessions before the one starting at `currentStartUs`, newest first:
 * session k ends where session k − 1 starts and starts at the session start containing the instant before its end.
 */
export function earlierSessions(key, currentStartUs, n) {
  const out = []; let to = currentStartUs;
  for (let k = 0; k < n; k++) {
    const from = sessionStart(key, to / 1000 - 1) * 1000;
    if (!(from < to)) break;
    out.push({ fromUs: from, toUs: to }); to = from;
  }
  return out;
}

/** One session's prints as columns (µs, ticks, sizes, sides −1 / 0 / +1), sorted by source time (stable). */
function columns(rows) {
  rows.sort((a, b) => a[0] - b[0] || a[4] - b[4]);
  return { time: rows.map(r => r[0]), tick: rows.map(r => r[1]), size: rows.map(r => r[2]), side: rows.map(r => r[3]) };
}

/** The open tick-history requests of a desk: history lines of their request ids are taken here, not given to a market. */
export class TickHistoryRequests {
  constructor() { this.open = new Map(); }
  /** Whether a source line belongs to an open tick-history request (consumed: not applied, not recorded). */
  take(name, line) {
    const type = line[0];
    if ((type === 'T' || type === 'TC') && line[2] === 'H') { const r = this.open.get(name + ':' + line[13]); if (!r) return false; r.add(line); return true; }
    if (type === 'HTE') { const r = this.open.get(name + ':' + line[1]); if (!r) return false; r.end(line[3]); return true; }
    return false;
  }
  /**
   * Ask a source for one window's prints. `send(command)` sends to the source (false: not connected). Resolves with
   * { rows, condition, outside, rp } — rows [µs, tick, size, side, order] inside the window — or rejects (refused, timeout).
   */
  one(name, send, id, { exchange, symbol, fromUs, toUs, tickSize, timeoutMs = TICK_HISTORY_LIMITS.timeoutMs }) {
    return new Promise((resolve, reject) => {
      const k = name + ':' + id, rows = []; let condition = 0, outside = 0;
      const timer = setTimeout(() => { this.open.delete(k); reject(Error('timeout after ' + Math.round(timeoutMs / 1000) + ' s')); }, timeoutMs);
      this.open.set(k, {
        add: line => {
          if (line[0] === 'TC') { condition++; return; } // condition trades left out (counted)
          const t = line[3]; if (!(t >= fromUs && t < toUs)) { outside++; return; }
          rows.push([t, Math.round(line[4] / tickSize), line[5], line[6] === 'B' ? 1 : line[6] === 'S' ? -1 : 0, rows.length]);
        },
        end: rp => { clearTimeout(timer); this.open.delete(k); if (rp !== 0 && rp !== 7 && rp != null && !rows.length) reject(Error('rp ' + rp)); else resolve({ rows, condition, outside, rp }); },
        fail: e => { clearTimeout(timer); this.open.delete(k); reject(e); },
      });
      if (send({ op: 'trades', id, ex: exchange, sym: symbol, start: Math.floor(fromUs / 1e6), end: Math.ceil(toUs / 1e6) }) === false) this.open.get(k)?.fail(Error(name + ' not connected'));
    });
  }
  /** Refuse an ACK'd request (ACK false). */
  refuse(name, id, reason) { this.open.get(name + ':' + id)?.fail(Error(reason || 'refused')); }
}

/**
 * The `tick-history` hub request: { id: market id, sessions: N }. Replies { sessions: [{ fromUs, toUs, status, prints,
 * condition, outside, reason?, time, tick, size, side }] (oldest first), limits, truncated }.
 * @param {any} service DeskService (markets, sources, nextRequest, tickHistory)
 */
export async function tickHistoryRequest(service, m, limits = TICK_HISTORY_LIMITS) {
  const [name, key] = String(m.id || '').split('|');
  if (!key) throw Error('Unknown market');
  if (name.startsWith('replay-')) throw Error('Tick history is not offered on a replay chart (a replay\'s earlier sessions are other recordings)');
  const market = service.markets.get(m.id); if (!market) throw Error('Unknown market');
  const source = service.sources.get(name); if (!source) throw Error('Unknown source ' + name);
  const { exchange, symbol } = splitKey(key), n = Math.max(1, Math.min(limits.maxSessions, Math.floor(Number(m.sessions) || 1)));
  const windows = earlierSessions(sessionKey(exchange, market.inst.root || symbol), market.sessionStart, n), out = [];
  let total = 0, truncated = false;
  for (const w of windows) { // newest earlier session first: the limit keeps the nearest sessions
    if (truncated) { out.push({ ...w, status: 'limit', reason: 'limit reached (' + limits.maxPrints + ' prints)', prints: 0 }); continue; }
    try {
      const r = await service.tickHistory.one(name, c => source.send(c), service.nextRequest++, { exchange, symbol, ...w, tickSize: market.inst.tickSize, timeoutMs: limits.timeoutMs });
      if (total + r.rows.length > limits.maxPrints) { truncated = true; out.push({ ...w, status: 'limit', reason: 'limit reached (' + limits.maxPrints + ' prints)', prints: 0 }); continue; }
      total += r.rows.length;
      out.push({ ...w, status: 'ok', prints: r.rows.length, condition: r.condition, outside: r.outside, ...columns(r.rows) });
    } catch (e) { out.push({ ...w, status: 'failed', reason: String(e?.message || e), prints: 0 }); }
  }
  return { ok: true, sessions: out.reverse(), limits: { ...limits }, truncated, total };
}

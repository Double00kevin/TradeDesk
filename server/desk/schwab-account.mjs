// Schwab positions and executed trades, read-only (Kevin, 2026-11-15; rules: src/core/wingman.mjs schwabPositions,
// schwabFills). Like the panel readers it asks Schwab only while something watches it, through the desk's own request
// limiter. What it costs of the desk's 110 Schwab requests a minute while watched:
//   the accounts' path ids             once a day
//   positions (every linked account)   every 15 s      1 request
//   executed trades, per account       every 30 s      1 request each (the last 10 days, so a position opened earlier in
//                                                      the week still pairs with the fill that closes it)
// so about 10 a minute for three accounts. Nothing is recorded and nothing is written to disk.
//
// What it keeps: positions (symbol, kind, quantity, average price), fills, and the closed trades worked from them. What it
// never keeps: balances, account numbers (Schwab's reply is reduced as it arrives), order ids. The accounts' path ids
// stay in this object's memory only, to ask with; they are never logged, sent or shown. It has no way to send anything
// to Schwab but these three GETs.

import { closedTrips, ctDay, dayResult, schwabFills, schwabPositions } from '../../src/core/wingman.mjs';

const DAY = 86400e3;
export const ACCOUNT_LIMITS = Object.freeze({ positionsMs: 15e3, tradesMs: 30e3, windowDays: 10, retryMs: 15e3, staleMs: 90e3 });
const PLAIN = { 'login-needed': 'Schwab login has expired', throttle: 'Schwab asked the desk to slow down', 'http-401': 'Schwab refused the read (the app may not be approved to read accounts)', 'http-403': 'Schwab refused the read (the app may not be approved to read accounts)' };
const plain = e => PLAIN[e?.message] || 'Schwab did not answer (' + String(e?.message || e).replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 40) + ')';

export class SchwabAccountReader {
  /** api(): the SchwabApi (accountNumbers, accountsWithPositions, accountTrades); connected(): whether Schwab is connected now. */
  constructor({ api, connected, now = () => Date.now(), log = text => console.log(text), tickMs = 1000 }) {
    Object.assign(this, { api, connected, now, log, tickMs });
    this.watchers = new Set(); this.timer = null; this.busy = false;
    this.ids = null; this.idsDay = ''; // the accounts' path ids, in memory only
    this.positions = null; this.positionsAt = 0; this.positionsTry = 0; this.positionsNote = '';
    this.fills = null; this.tradesAt = 0; this.tradesTry = 0; this.tradesNote = ''; this.accounts = 0;
  }
  add(client) { this.watchers.add(client); if (!this.timer) { this.timer = setInterval(() => void this.tick(), this.tickMs); this.timer.unref?.(); void this.tick(); } }
  remove(client) { this.watchers.delete(client); if (!this.watchers.size) this.stop(); }
  stop() { clearInterval(this.timer); this.timer = null; }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      const now = this.now(), L = ACCOUNT_LIMITS;
      if (!this.connected()) { this.positionsNote = this.tradesNote = 'Schwab is not connected'; return; }
      const api = this.api(), fail = (what, e) => { const note = plain(e); if (this[what + 'Note'] !== note) this.log('[schwab account] ' + what + ' not read: ' + note); this[what + 'Note'] = note; };
      if (now - this.positionsTry >= (this.positionsNote ? L.retryMs : L.positionsMs)) {
        this.positionsTry = now;
        try { const reply = await api.accountsWithPositions(); this.positions = schwabPositions(reply); this.accounts = Array.isArray(reply) ? reply.length : 0; this.positionsAt = this.now(); this.positionsNote = ''; }
        catch (e) { fail('positions', e); }
      }
      if (now - this.tradesTry >= (this.tradesNote ? L.retryMs : L.tradesMs)) {
        this.tradesTry = now;
        try {
          if (!this.ids || this.idsDay !== ctDay(now)) { const list = await api.accountNumbers(); this.ids = (Array.isArray(list) ? list : []).map(x => x?.hashValue).filter(h => typeof h === 'string' && h); this.idsDay = ctDay(now); }
          const fills = [];
          for (const [i, id] of this.ids.entries()) fills.push(...schwabFills(await api.accountTrades(id, now - L.windowDays * DAY, now + 60e3), 'a' + i));
          this.fills = fills.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id)); this.tradesAt = this.now(); this.tradesNote = '';
        } catch (e) { fail('trades', e); }
      }
    } finally { this.busy = false; }
  }

  /**
   * What the reader holds, with nothing that names an account: positions; today's fills and closed trades (Central day);
   * today's closed result for stocks against `dailyStop`, and for futures apart. Closed trades only: an open position's
   * loss is not in the result (Kevin's rule).
   */
  snapshot(dailyStop = null) {
    const now = this.now(), today = ctDay(now), fills = this.fills || [];
    const { trips, orphans } = closedTrips(fills), kindOf = new Map(fills.map(f => [f.symbol, f.kind]));
    const closed = trips.filter(t => ctDay(t.exitTime) === today).map(t => ({ ...t, kind: kindOf.get(t.symbol) || 'other' }));
    const of = kind => closed.filter(t => t.kind === kind);
    return {
      at: now, accounts: this.accounts, windowDays: ACCOUNT_LIMITS.windowDays,
      positions: { at: this.positionsAt || null, note: this.positionsNote, rows: this.positions },
      trades: { at: this.tradesAt || null, note: this.tradesNote, read: this.fills != null, day: today,
        fills: fills.filter(f => ctDay(f.time) === today).map(({ account: _a, id: _i, multiplier: _m, currency: _c, ...f }) => f),
        closed, stocks: dayResult(of('stock'), today, dailyStop), futures: dayResult(of('future'), today, null), other: of('other').length,
        orphansToday: orphans.filter(o => ctDay(o.time) === today).map(({ symbol, qty }) => ({ symbol, qty })) },
    };
  }
}

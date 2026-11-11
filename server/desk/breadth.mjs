// Breadth reader for the watch panels (Regime, Anchors, Internals, Fear). It asks Schwab for the numbers the panels need,
// applies Kevin's rules (src/core/breadth.mjs) and sends one snapshot to every window that has a breadth panel open.
// Read-only market data: nothing here is recorded, and nothing is fed to the charts or the engine.
//
// What it asks, while at least one panel is open and Schwab is connected:
//   every second    one quote request for all the symbols below
//   every minute    today's regular-hours 1-minute bars of the seven anchors (VWAP from the 8:30 CT open, opening range)
//                   and of $TICK (cumulative TICK); every 10 minutes outside market hours
//   once a day      daily bars of SPY and QQQ (the 20-day average, yesterday's high and low)
//   at the start    the last hour of 1-minute history for VIX and advancers/decliners, so the 15-minute look-back checks
//                   have their history at once, also after a desk restart
// All of it goes through the desk's own Schwab request limiter (SchwabApi.slot).

import { rthWindow } from '../../src/core/session.mjs';
import { ANCHORS, REGIME_SYMBOLS, breadthSnapshot, lastSession, normaliseBreadthSettings, nyDay, usable } from '../../src/core/breadth.mjs';

export const BREADTH_QUOTES = [...ANCHORS, '$TICK', '$TICQE', '$ADVN', '$DECN', '$ADVQE', '$DECQE', '$UVOL', '$DVOL', '$UVOQE', '$DVOQE', '$TRIN', '$TRIQE', '$VIX', '$VXN', '$VIX9D', '$VIX3M'];
const DAY = 86400e3, MINUTE_PARAMS = { periodType: 'day', frequencyType: 'minute', frequency: '1', needExtendedHoursData: 'false' };
const PLAIN = { 'login-needed': 'Schwab login has expired', throttle: 'Schwab asked the desk to slow down' };

/** Schwab's quote reply → { symbol: { last, open, prevClose, t } }; t is the newer of the trade and quote times. */
export function readQuotes(reply) {
  const out = {};
  for (const [sym, d] of Object.entries(reply || {})) {
    const q = d?.quote; if (!q) continue;
    out[sym] = { last: q.lastPrice ?? null, open: q.openPrice ?? null, prevClose: q.closePrice ?? null, t: Math.max(Number(q.tradeTime) || 0, Number(q.quoteTime) || 0) || null };
  }
  return out;
}
/** Minute bars → look-back samples at each bar's close time; `value` picks the number (null = skip the bar). */
const samplesOf = (bars, value) => bars.map(b => ({ t: b.datetime + 60e3, v: value(b) })).filter(x => usable(x.v));
/** Advancers minus decliners per minute, from the two symbols' bars matched by time. */
function netSamples(up, down) { const d = new Map(down.map(b => [b.datetime, b.close])); return samplesOf(up.filter(b => d.has(b.datetime)), b => b.close - d.get(b.datetime)); }

export class BreadthReader {
  /**
   * api()        the SchwabApi (quotes, history, priceHistory)
   * connected()  whether Schwab is connected now
   * settings()   the saved breadth settings (any shape; normalised here)
   */
  constructor({ api, connected, settings, now = () => Date.now(), pollMs = 1000, window = ms => rthWindow('US', ms), log = text => console.log(text) }) {
    this.api = api; this.connected = connected; this.settings = settings; this.now = now; this.pollMs = pollMs; this.window = window; this.log = log;
    this.watchers = new Set(); this.timer = null; this.busy = false; this.slowBusy = false;
    this.quotes = {}; this.quotesAt = null; this.error = null; this.last = null;
    this.minute = {}; this.minuteAt = 0; this.daily = {}; this.dailyDay = ''; this.samples = { vix: [], adN: [], adQ: [] }; this.seeded = false;
  }
  add(client) { this.watchers.add(client); if (!this.timer) { this.timer = setInterval(() => void this.tick(), this.pollMs); void this.tick(); } return this.last; }
  remove(client) { this.watchers.delete(client); if (!this.watchers.size) this.stop(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  state(now) { const [open, close] = this.window(now); return now >= open && now < close ? 'open' : 'closed'; }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      if (!this.connected()) this.error = 'Schwab is not connected';
      else {
        this.quotes = readQuotes(await this.api().quotes(BREADTH_QUOTES)); this.quotesAt = this.now(); this.error = null;
        this.sample(this.quotesAt);
        void this.slow();
      }
    } catch (e) { this.error = PLAIN[e.message] || 'Schwab did not answer (' + e.message + ')'; }
    finally { this.busy = false; }
    this.publish();
  }
  /** One look-back sample every 10 seconds in market hours; 45 minutes are kept. A gap of 3 minutes asks for the history again. */
  sample(now) {
    if (this.state(now) !== 'open') return;
    const q = this.quotes, net = (a, b) => usable(q[a]?.last) && usable(q[b]?.last) ? q[a].last - q[b].last : null;
    const next = { vix: q.$VIX?.last, adN: net('$ADVN', '$DECN'), adQ: net('$ADVQE', '$DECQE') };
    for (const [k, v] of Object.entries(next)) {
      const list = this.samples[k], lastT = list.at(-1)?.t ?? 0;
      if (lastT && now - lastT > 180e3) this.seeded = false;
      if (usable(v) && now - lastT >= 10e3) list.push({ t: now, v });
      while (list.length && now - list[0].t > 45 * 60e3) list.shift();
    }
  }
  /** The history requests: one run at a time, never awaited by the 1-second quote. */
  async slow() {
    if (this.slowBusy) return;
    const now = this.now(), open = this.state(now) === 'open', day = nyDay(now);
    const minuteDue = now - this.minuteAt >= (open ? 60e3 : 600e3);
    if (!minuteDue && this.dailyDay === day && this.seeded) return;
    this.slowBusy = true;
    try {
      const api = this.api();
      if (this.dailyDay !== day) {
        for (const sym of REGIME_SYMBOLS) { const r = await api.history(sym, 'daily', now - 45 * DAY, now); this.daily[sym] = (r?.candles || []).filter(b => nyDay(b.datetime) < day).sort((a, b) => a.datetime - b.datetime); }
        this.dailyDay = day;
      }
      const bars = async (sym, from) => lastSession((await api.priceHistory(sym, { ...MINUTE_PARAMS, startDate: String(from), endDate: String(now) }))?.candles);
      if (!this.seeded) {
        const from = now - 5 * DAY, [vix, an, dn, aq, dq] = [await bars('$VIX', from), await bars('$ADVN', from), await bars('$DECN', from), await bars('$ADVQE', from), await bars('$DECQE', from)];
        const merge = (key, seeds) => { const first = seeds[0]?.t ?? Infinity, last = seeds.at(-1)?.t ?? -Infinity; this.samples[key] = [...seeds, ...this.samples[key].filter(x => x.t < first || x.t > last)].sort((a, b) => a.t - b.t).filter(x => x.t > (seeds.at(-1)?.t ?? now) - 60 * 60e3); };
        merge('vix', samplesOf(vix, b => b.close)); merge('adN', netSamples(an, dn)); merge('adQ', netSamples(aq, dq));
        this.seeded = true;
      }
      if (minuteDue) {
        // In market hours 20 hours back is enough for today's bars. Outside them the whole last session is needed (its open
        // for VWAP, its last minute for the close), which can be days back over a weekend or holiday.
        const from = open && this.minute.SPY ? now - 20 * 3600e3 : now - 5 * DAY;
        for (const sym of [...ANCHORS, '$TICK']) { const b = await bars(sym, from); if (b.length) this.minute[sym] = b; }
        this.minuteAt = now;
      }
    } catch (e) { this.minuteAt = now - (open ? 60e3 : 600e3) + 15e3; this.log('[breadth] history not read: ' + e.message + ' (tried again in 15 s)'); }
    finally { this.slowBusy = false; }
  }
  snapshot() {
    const now = this.now();
    return breadthSnapshot({ now, state: this.state(now), quotes: this.quotes, minute: this.minute, daily: this.daily, samples: this.samples, settings: normaliseBreadthSettings(this.settings()), quotesAt: this.quotesAt, error: this.error });
  }
  publish() {
    this.last = { t: 'breadth', ...this.snapshot() };
    for (const c of this.watchers) { try { c.send(this.last); } catch { /* window closing */ } }
  }
}

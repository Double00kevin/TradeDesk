// Alpaca's live headlines (Kevin, 2026-11-15): one connection the desk keeps open whenever it runs. Alpaca sends each
// headline as it is published. The desk signs in with Kevin's own keys, asks for every headline, and hands them to the
// headlines reader (news.mjs). It reads news only; nothing here can place an order.
//
// Kept honest three ways: a lost connection is tried again (5 s, doubling to 60 s; refused keys every 10 minutes); the
// latest headlines are asked for once when it connects, to fill the gap; and every minute the same question is asked
// again as a check. Whatever the check finds that the desk does not have (and that is over 30 s old, so not simply still
// on its way) is handed on at once.
//
// The check finding headlines first is normal, not a fault: counted over two hours on 2026-11-16, about a third of
// Alpaca's headlines never came down the live connection at all, and opening a new connection (13 times) did not change
// that. So a new connection is opened only when this one looks dead: it has sent no headline at all for 10 minutes
// while the check brought at least one in that time. At most one such replacement per 10 minutes. One request a minute
// is far inside Alpaca's free-plan limit (200 a minute, docs.alpaca.markets "About Market Data API", read 2026-11-16).
//
// The keys are read from a file outside git (.env.alpaca: ALPACA_KEY=..., ALPACA_SECRET=...) each time the desk
// connects, so new keys need no restart. They are never logged.
//
// Evidence (2026-11-16): it counts, in memory since the desk started, how each headline reached it: by the live
// connection, first by the fill after a connect, or first by the one-minute check; how late the live ones were; and how
// many live frames could not be read. One line, "[news] Alpaca arrivals: ...", goes to the desk log every 30 minutes
// and at shutdown; what the check finds is said there and nowhere else. No headline text.

import { readFile } from 'node:fs/promises';

export const ALPACA_STREAM = 'wss://stream.data.alpaca.markets/v1beta1/news';
export const ALPACA_LATEST = 'https://data.alpaca.markets/v1beta1/news?limit=50&sort=desc&include_content=false';
const DEAD_MS = 600e3; // a live connection silent this long, while the check finds headlines, is replaced
const REFUSED = { 402: 'Alpaca refused the keys', 404: 'Alpaca did not answer the sign-in in time', 406: 'Alpaca allows one connection at a time and another is open', 409: 'this Alpaca plan does not include live news' };

/** The two keys out of the file's text, either way round (the key starts "PK" or "AK"); null when one is missing. */
export function alpacaKeys(text) {
  const env = Object.fromEntries(String(text || '').split(/\r?\n/).map(l => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map(m => [m[1], m[2].replace(/^["']|["']$/g, '')]));
  let key = env.ALPACA_KEY || '', secret = env.ALPACA_SECRET || ''; if (!key || !secret) return null;
  if (/^[PA]K/.test(secret) && !/^[PA]K/.test(key)) [key, secret] = [secret, key];
  return { key, secret };
}
export const readAlpacaKeys = file => readFile(file, 'utf8').then(alpacaKeys, () => null);

/** A headline's own time: when it was published, or when it was last changed if that is later. NaN when it carries neither. */
export function headlineTime(x) { const t = [Date.parse(x?.created_at), Date.parse(x?.updated_at)].filter(Number.isFinite); return t.length ? Math.max(...t) : NaN; }
const clockCT = ms => ms ? new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23' }) + ' CT' : 'never';
const seconds = ms => Math.round(ms / 1000) + ' s';

export class AlpacaNews {
  /**
   * keys(): the two keys or null. onItems(list, live): Alpaca's headline objects; returns how many were new to the desk.
   * onState(state, note): 'starting' | 'ok' | 'error' | 'off'.
   */
  constructor({ keys, onItems, onState = () => {}, WebSocket = globalThis.WebSocket, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now(), log = text => console.log(text), checkMs = 60e3, retryMs = 5000, reportMs = 1800e3, setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { keys, onItems, onState, WebSocket, fetch, now, log, checkMs, retryMs, reportMs, setTimer, clearTimer });
    this.ws = null; this.running = false; this.wait = retryMs; this.retry = null; this.check = null; this.report = null; this.signedIn = false; this.auth = null; this.replacedAt = 0; this.heardAt = 0; this.state = '';
    // How headlines reached the desk since it started. live.n: every headline the connection sent; live.fresh: those the
    // desk did not already have. fill / check: asked = times asked, fresh = headlines the desk first got that way.
    // replaced: connections replaced as dead. heardAt (above): when this connection signed in or last sent a headline.
    // delays: the latest 5,000 live delays (for the median). frames: every live frame; notText and unread are among them.
    this.arrivals = { since: 0, connects: 0, replaced: 0, live: { n: 0, fresh: 0, last: 0 }, fill: { asked: 0, fresh: 0, last: 0 }, check: { asked: 0, fresh: 0, last: 0 }, delay: { n: 0, max: 0 }, delays: [], frames: 0, notText: 0, unread: 0, unreadLast: 0, unreadKind: '' };
  }
  start() { if (this.running) return; this.running = true; if (!this.arrivals.since) this.arrivals.since = this.now(); this.reportLater(); void this.connect(); }
  stop() { if (this.running) this.log(this.arrivalsLine()); this.running = false; this.clearTimer(this.retry); this.clearTimer(this.check); this.clearTimer(this.report); this.retry = this.check = this.report = null; this.drop(); }
  reportLater() { this.clearTimer(this.report); this.report = this.setTimer(() => { this.report = null; if (!this.running) return; this.log(this.arrivalsLine()); this.reportLater(); }, this.reportMs); }

  /** The evidence line for the desk log: counts and times only, never a key or a headline. */
  arrivalsLine() {
    const a = this.arrivals, mins = Math.max(0, Math.round((this.now() - (a.since || this.now())) / 60e3)), sorted = [...a.delays].sort((x, y) => x - y);
    const delay = a.delay.n ? a.delay.n + ' timed, median ' + seconds(sorted[Math.floor((sorted.length - 1) / 2)]) + ', largest ' + seconds(a.delay.max) : 'none timed';
    return '[news] Alpaca arrivals: in ' + Math.floor(mins / 60) + ' h ' + mins % 60 + ' min, connected ' + a.connects + ' time(s), silent connection replaced ' + a.replaced + ' time(s)'
      + '; live connection ' + a.live.n + ' headline(s), ' + a.live.fresh + ' new to the desk, last ' + clockCT(a.live.last)
      + '; fill after connecting first brought ' + a.fill.fresh + ' (asked ' + a.fill.asked + ' time(s)), last ' + clockCT(a.fill.last)
      + '; one-minute check first brought ' + a.check.fresh + ' (asked ' + a.check.asked + ' time(s)), last ' + clockCT(a.check.last)
      + '; live delay ' + delay
      + '; live frames ' + a.frames + ', not understood ' + a.unread + (a.unread ? ' (last ' + clockCT(a.unreadLast) + ', ' + a.unreadKind + ')' : '') + ', not text ' + a.notText;
  }
  drop() { const ws = this.ws; this.ws = null; this.signedIn = false; if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch { /* already closed */ } } }
  say(state, note = '') { const text = state + '|' + note; if (text !== this.state && state !== 'ok') this.log('[news] Alpaca live headlines: ' + (note || state)); this.state = text; this.onState(state, note); }

  async connect() {
    this.clearTimer(this.retry); this.retry = null; if (!this.running) return;
    const auth = await this.keys(); if (!this.running) return;
    if (!auth) { this.say('off', 'Off: no Alpaca keys. Put ALPACA_KEY and ALPACA_SECRET in the file .env.alpaca in the desk folder.'); return this.again(60e3); }
    this.auth = auth; this.drop();
    if (!this.state) this.say('starting');
    let ws; try { ws = this.ws = new this.WebSocket(ALPACA_STREAM); } catch (e) { this.say('error', 'could not open the connection (' + e.message + ')'); return this.again(); }
    ws.onmessage = ev => { if (ws === this.ws) this.message(ev.data); };
    ws.onerror = () => {}; // a close always follows
    ws.onclose = () => { if (ws !== this.ws) return; this.ws = null; this.signedIn = false; this.say('error', 'the connection closed; connecting again'); this.again(); };
  }
  again(ms) { if (!this.running || this.retry) return; const wait = ms ?? this.wait; if (ms == null) this.wait = Math.min(this.wait * 2, 60e3); this.retry = this.setTimer(() => { this.retry = null; void this.connect(); }, wait); }
  send(o) { try { this.ws?.send(JSON.stringify(o)); } catch { /* closing: the close handler connects again */ } }

  message(data) {
    const a = this.arrivals, at = this.now(), text = typeof data === 'string'; a.frames++; if (!text) a.notText++;
    let list; try { list = JSON.parse(text ? data : Buffer.from(data).toString('utf8')); } catch { a.unread++; a.unreadLast = at; a.unreadKind = text ? 'text that is not JSON' : 'not text: ' + String(data?.constructor?.name || typeof data).slice(0, 20); return; }
    const news = [];
    for (const m of [].concat(list)) {
      if (m?.T === 'n') news.push(m);
      else if (m?.T === 'success' && m.msg === 'connected') this.send({ action: 'auth', key: this.auth.key, secret: this.auth.secret });
      else if (m?.T === 'success' && m.msg === 'authenticated') this.send({ action: 'subscribe', news: ['*'] });
      else if (m?.T === 'subscription') { a.connects++; this.signedIn = true; this.heardAt = at; this.wait = this.retryMs; this.log('[news] Alpaca live headlines connected'); this.say('ok'); void this.latest(false); this.schedule(); }
      else if (m?.T === 'error') { const why = REFUSED[m.code] || 'Alpaca answered: ' + String(m.msg || m.code).slice(0, 80); this.drop(); this.say('error', why + '; trying again in ' + (m.code === 402 || m.code === 409 ? '10 minutes' : 'a minute')); this.again(m.code === 402 || m.code === 409 ? 600e3 : 60e3); }
    }
    if (news.length) {
      a.live.n += news.length; a.live.last = this.heardAt = at;
      for (const m of news) { const t = headlineTime(m); if (!Number.isFinite(t)) continue; const d = Math.max(0, at - t); a.delay.n++; if (d > a.delay.max) a.delay.max = d; a.delays.push(d); }
      if (a.delays.length > 5000) a.delays.splice(0, a.delays.length - 5000);
      a.live.fresh += this.onItems(news, true) || 0; if (this.signedIn) this.say('ok');
    }
  }
  schedule() { this.clearTimer(this.check); this.check = this.setTimer(() => { this.check = null; if (this.running && this.signedIn) void this.latest(true).then(() => { if (this.running && this.signedIn) this.schedule(); }); }, this.checkMs); }

  /** The latest headlines by request: the fill after connecting, and (checking) the one-minute check. */
  async latest(checking) {
    try {
      const r = await this.fetch(ALPACA_LATEST, { headers: { 'APCA-API-KEY-ID': this.auth.key, 'APCA-API-SECRET-KEY': this.auth.secret, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('http ' + r.status);
      const list = (await r.json())?.news; if (!Array.isArray(list)) throw new Error('the reply was not the headline list');
      // A headline published in the last 30 s may simply not have come down the connection yet.
      const fresh = this.onItems(checking ? list.filter(x => this.now() - Date.parse(x.created_at) > 30e3) : list, false) || 0;
      const how = checking ? this.arrivals.check : this.arrivals.fill; how.asked++; if (fresh) { how.fresh += fresh; how.last = this.now(); }
      if (this.signedIn) this.say('ok');
      // Dead: nothing at all from the live connection for 10 minutes, while the check brought something in that time.
      const now = this.now(), found = this.arrivals.check.last;
      if (checking && this.signedIn && now - this.heardAt >= DEAD_MS && found > this.heardAt && now - found <= DEAD_MS && now - this.replacedAt >= DEAD_MS) {
        this.replacedAt = now; this.arrivals.replaced++;
        this.log('[news] Alpaca live headlines: the connection sent no headline for ' + Math.round((now - this.heardAt) / 60e3) + ' min while the check brought some; opening a new connection');
        void this.connect();
      }
    } catch (e) { this.log('[news] Alpaca\'s latest headlines not read: ' + e.message); }
  }
}

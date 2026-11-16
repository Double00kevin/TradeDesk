// Alpaca's live headlines (Kevin, 2026-11-15): one connection the desk keeps open whenever it runs. Alpaca sends each
// headline as it is published. The desk signs in with Kevin's own keys, asks for every headline, and hands them to the
// headlines reader (news.mjs). It reads news only; nothing here can place an order.
//
// Kept honest three ways: a lost connection is tried again (5 s, doubling to 60 s; refused keys every 10 minutes); the
// latest headlines are asked for once when it connects, to fill what was missed; and every two minutes the same
// question is asked again as a check, so a connection that has gone silent without closing is found and replaced.
//
// What the check counts as missed (corrected 2026-11-16). Alpaca's latest list shows a headline before the live
// connection sends it: measured live, a headline normally arrives about 78 s (median) after its created_at. So a
// headline in the list that the connection has not sent yet is usually just on its way. It is missed only when both
// are true: it was already in the list at an earlier check (two minutes or more ago) and still has not come, and it is
// more than 5 minutes old (about four times the normal delay, to leave room for the slow ones). Its age is counted
// from the later of its updated_at and created_at: the list is ordered by update time, so an article created long ago
// and updated just now comes back to the top, and the connection may be about to send that update. Until then the check
// leaves it for the connection to deliver and does not hand it to the desk. A missed headline is handed to the desk,
// and the connection is replaced (at most once in 10 minutes). A silent connection is so found 5 to 7 minutes after
// the first headline it failed to send.
//
// The keys are read from a file outside git (.env.alpaca: ALPACA_KEY=..., ALPACA_SECRET=...) each time the desk
// connects, so new keys need no restart. They are never logged.

import { readFile } from 'node:fs/promises';

export const ALPACA_STREAM = 'wss://stream.data.alpaca.markets/v1beta1/news';
export const ALPACA_LATEST = 'https://data.alpaca.markets/v1beta1/news?limit=50&sort=desc&include_content=false';
/** overdueMs: a headline the connection has not sent is "missed" only when older than this. remembered: headline ids kept, to know what has come. */
export const ALPACA_CHECK = Object.freeze({ overdueMs: 300e3, remembered: 2000 });
const idOf = x => String(x?.id ?? x?.url ?? x?.headline ?? '');
/** When a headline was last published: the later of updated_at and created_at; 0 when neither reads as a time. */
const publishedAt = x => Math.max(Date.parse(x?.updated_at) || 0, Date.parse(x?.created_at) || 0);
const REFUSED = { 402: 'Alpaca refused the keys', 404: 'Alpaca did not answer the sign-in in time', 406: 'Alpaca allows one connection at a time and another is open', 409: 'this Alpaca plan does not include live news' };

/** The two keys out of the file's text, either way round (the key starts "PK" or "AK"); null when one is missing. */
export function alpacaKeys(text) {
  const env = Object.fromEntries(String(text || '').split(/\r?\n/).map(l => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map(m => [m[1], m[2].replace(/^["']|["']$/g, '')]));
  let key = env.ALPACA_KEY || '', secret = env.ALPACA_SECRET || ''; if (!key || !secret) return null;
  if (/^[PA]K/.test(secret) && !/^[PA]K/.test(key)) [key, secret] = [secret, key];
  return { key, secret };
}
export const readAlpacaKeys = file => readFile(file, 'utf8').then(alpacaKeys, () => null);

export class AlpacaNews {
  /**
   * keys(): the two keys or null. onItems(list, live): Alpaca's headline objects; returns how many were new to the desk.
   * onState(state, note): 'starting' | 'ok' | 'error' | 'off'.
   */
  constructor({ keys, onItems, onState = () => {}, WebSocket = globalThis.WebSocket, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now(), log = text => console.log(text), checkMs = 120e3, retryMs = 5000, setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { keys, onItems, onState, WebSocket, fetch, now, log, checkMs, retryMs, setTimer, clearTimer });
    this.ws = null; this.running = false; this.wait = retryMs; this.retry = null; this.check = null; this.signedIn = false; this.auth = null; this.replacedAt = 0; this.state = '';
    this.got = new Set(); this.waiting = new Map(); // ids the desk has been handed; id → { item, since } listed by a check but not sent yet
  }
  /** Remember that the desk has been handed these headlines (the oldest ids are forgotten past the limit). */
  know(list) { for (const x of list) { const id = idOf(x); this.got.add(id); this.waiting.delete(id); } while (this.got.size > ALPACA_CHECK.remembered) this.got.delete(this.got.values().next().value); }
  start() { if (this.running) return; this.running = true; void this.connect(); }
  stop() { this.running = false; this.clearTimer(this.retry); this.clearTimer(this.check); this.retry = this.check = null; this.drop(); }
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
    let list; try { list = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8')); } catch { return; }
    const news = [];
    for (const m of [].concat(list)) {
      if (m?.T === 'n') news.push(m);
      else if (m?.T === 'success' && m.msg === 'connected') this.send({ action: 'auth', key: this.auth.key, secret: this.auth.secret });
      else if (m?.T === 'success' && m.msg === 'authenticated') this.send({ action: 'subscribe', news: ['*'] });
      else if (m?.T === 'subscription') { this.signedIn = true; this.wait = this.retryMs; this.log('[news] Alpaca live headlines connected'); this.say('ok'); void this.latest(false); this.schedule(); }
      else if (m?.T === 'error') { const why = REFUSED[m.code] || 'Alpaca answered: ' + String(m.msg || m.code).slice(0, 80); this.drop(); this.say('error', why + '; trying again in ' + (m.code === 402 || m.code === 409 ? '10 minutes' : 'a minute')); this.again(m.code === 402 || m.code === 409 ? 600e3 : 60e3); }
    }
    if (news.length) { this.know(news); this.onItems(news, true); if (this.signedIn) this.say('ok'); }
  }
  schedule() { this.clearTimer(this.check); this.check = this.setTimer(() => { this.check = null; if (this.running && this.signedIn) void this.latest(true).then(() => { if (this.running && this.signedIn) this.schedule(); }); }, this.checkMs); }

  /** The latest headlines by request: the fill after connecting, and (checking) the two-minute check of the connection. */
  async latest(checking) {
    try {
      const r = await this.fetch(ALPACA_LATEST, { headers: { 'APCA-API-KEY-ID': this.auth.key, 'APCA-API-SECRET-KEY': this.auth.secret, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('http ' + r.status);
      const list = (await r.json())?.news; if (!Array.isArray(list)) throw new Error('the reply was not the headline list');
      let fresh = 0;
      if (!checking) { this.know(list); this.onItems(list, false); }
      else {
        // A listed headline the connection has not sent is usually still on its way (see the top of this file): it
        // waits here, and is missed only if a later check still finds it not sent and it is by then clearly overdue.
        const now = this.now(), missed = [];
        for (const x of list) { const id = idOf(x); if (!this.got.has(id) && !this.waiting.has(id)) this.waiting.set(id, { item: x, since: now }); }
        for (const w of this.waiting.values()) if (w.since < now && now - (publishedAt(w.item) || w.since) > ALPACA_CHECK.overdueMs) missed.push(w.item);
        if (missed.length) { this.know(missed); fresh = this.onItems(missed, false) || 0; }
      }
      if (this.signedIn) this.say('ok');
      if (checking && fresh && this.signedIn) {
        this.log('[news] Alpaca\'s live connection missed ' + fresh + ' headline(s); the two-minute check brought them');
        if (this.now() - this.replacedAt > 600e3) { this.replacedAt = this.now(); this.log('[news] Alpaca live headlines: opening a new connection'); void this.connect(); }
      }
    } catch (e) { this.log('[news] Alpaca\'s latest headlines not read: ' + e.message); }
  }
}

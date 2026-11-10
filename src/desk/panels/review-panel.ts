// Review panel (session review; docs/CORRELATION_AND_PREP.md#prep): a completed session of the panel's market — the prep written for
// it (the version saved before the open), the journal's trades entered in it with replay links (the journal's own
// replayLink / replay-open path), plan vs outcome from the session's own tape, and a review note saved in this browser.

import { h, toast } from '../ui';
import { formatTick } from '../../core/instrument.mjs';
import { sessionSummaries, loadPreps, prepFor, reviewSession, saveReview } from '../../core/prep.mjs';
import { roundTrips, replayLink, type RoundTrip } from '../journal';
import { marketBinding } from './market-panel';
import { dataClockMs, sourceLabel } from './prep-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

const time = (ms: number | null) => ms == null ? '—' : new Date(ms).toISOString().slice(11, 19) + ' UTC';

export function createReviewPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel review-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const sessionSel = h('select', { class: 'review-session', doc, title: 'Completed session to review' }) as HTMLSelectElement;
  const mode = h('select', { class: 'review-mode', doc, title: 'Levels of the whole session (ETH) or regular hours only (RTH)' }, h('option', { value: 'eth', doc }, 'ETH'), h('option', { value: 'rth', doc }, 'RTH')) as HTMLSelectElement; mode.value = state.mode === 'rth' ? 'rth' : 'eth';
  const reloadBtn = h('button', { class: 'btn small outline', doc, title: 'Read the journal again', onclick: () => void loadJournal() }, 'Reload journal');
  const replayBtn = h('button', { class: 'btn small outline review-replay-session', doc, title: 'Open the recording of this session in replay', onclick: () => void openSessionReplay() }, 'Replay session');
  header.append(sessionSel, mode, reloadBtn, replayBtn, h('span', { class: 'tb-spacer', doc }));
  const info = h('div', { class: 'dim review-info', doc }), planBox = h('div', { class: 'review-plan', doc }), outcome = h('table', { class: 'grid review-levels', doc }), trades = h('table', { class: 'grid review-trades', doc }), totalsEl = h('div', { class: 'review-totals', doc });
  const note = h('textarea', { class: 'review-note', doc, rows: 4, placeholder: 'Your review of this session', style: { width: '100%' } }) as HTMLTextAreaElement;
  const saveBtn = h('button', { class: 'btn small review-save', doc, onclick: () => save() }, 'Save review');
  root.append(header, info, planBox, h('div', { class: 'dim', doc }, 'Plan vs outcome'), outcome, h('div', { class: 'dim', doc }, 'Trades (journal)'), totalsEl, trades, note, saveBtn,
    h('p', { class: 'form-hint', doc }, 'Completed sessions only, from the desk\'s own data for this market; trades from the journal (read only). Saved in this browser only. Rules: docs/CORRELATION_AND_PREP.md#prep.'));
  let store: MarketStore | null = null, trips: RoundTrip[] = [], journalNote = 'Journal not read yet.', seen = '', current: any = null;
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; seen = ''; refresh(); }, title, 'Review');
  async function loadJournal() {
    try { const saved: any = await ctx.conn.request('journal-get'); trips = roundTrips(saved.executions || [], saved.settings?.instruments || {}); journalNote = trips.length + ' journal trade(s) read.'; }
    catch (e) { trips = []; journalNote = 'Journal unavailable: ' + (e as Error).message; }
    seen = ''; refresh();
  }
  sessionSel.addEventListener('change', () => { state.session = sessionSel.value; seen = ''; refresh(); });
  mode.addEventListener('change', () => { state.mode = mode.value; seen = ''; refresh(); });
  /** The review of the chosen (or latest) completed session (exported via the panel for tests). */
  function compute() {
    if (!store?.inst) return null;
    const exchange = store.inst.exchange, all = sessionSummaries(store.tape, exchange, { mode: mode.value, nowMs: dataClockMs(store) }), done = all.filter(s => s.completed);
    if (!done.length) return { sessions: [], review: null, prep: null };
    const want = Number(state.session), k = all.indexOf(done.find(s => s.start === want) || done[done.length - 1]), session = all[k], priorS = k > 0 ? all[k - 1] : null;
    const prior = priorS ? { status: 'available', ...priorS } : { status: 'unavailable', reason: 'no earlier session loaded' };
    const used = prepFor(loadPreps(localStorage).preps, store.inst.symbol, session.date, session.start);
    const review = reviewSession({ tape: store.tape, exchange, session, prior, prep: used?.prep || null, trips, symbol: store.inst.symbol, mode: mode.value });
    return { sessions: done, session, review, prep: used, key: store.inst.symbol + '@' + session.date };
  }
  function refresh() {
    const key = (store?.id || '') + ':' + (store?.tradesVersion ?? -1) + mode.value + (state.session || '') + trips.length + journalNote;
    if (key === seen) return; seen = key;
    const r = current = compute();
    if (!r) { info.textContent = 'Choose an instrument.'; return; }
    if (!r.review) { info.textContent = 'No completed session in the loaded data for this market. ' + journalNote; sessionSel.replaceChildren(); outcome.replaceChildren(); trades.replaceChildren(); planBox.replaceChildren(); return; }
    sessionSel.replaceChildren(...r.sessions.map((s: any) => h('option', { value: String(s.start), doc }, s.date))); sessionSel.value = String(r.session.start);
    const inst = store!.inst, px = (t: number | null) => t == null ? '—' : formatTick(inst as any, t), rv = r.review, sv = rv.session;
    info.textContent = 'Review ' + rv.symbol + ' · session ' + rv.date + ' · ' + sourceLabel(store!.id) + ' · O ' + px(sv.open) + ' H ' + px(sv.high) + ' L ' + px(sv.low) + ' C ' + px(sv.close) + ' · volume ' + sv.volume + (sv.partialMin ? ' · partial: data starts ' + sv.partialMin + ' min after the open' : '') + ' · opened ' + rv.openLocation + ' · ' + journalNote;
    const p = r.prep?.prep;
    planBox.replaceChildren(p ? h('div', { doc }, h('b', { doc }, 'Prep v' + p.version + ' (' + new Date(p.savedAt).toLocaleString() + ')' + (r.prep!.afterOpen ? ' — written after the open' : '') + (r.prep!.versions > 1 ? ' · ' + r.prep!.versions + ' versions' : '')), ' · bias ' + (p.bias || 'none'), h('div', { class: 'review-plan-notes', doc }, p.notes || '(no notes)'))
      : h('div', { class: 'dim', doc }, 'No prep saved for ' + rv.symbol + ' ' + rv.date + ' in this browser; prior-session levels from the desk are used.'));
    outcome.replaceChildren(h('tr', { doc }, ...['Level', 'Price', 'From', 'Touched'].map(x => h('th', { doc }, x))),
      ...rv.levels.map((l: any) => h('tr', { doc }, h('td', { doc }, l.label), h('td', { doc }, px(l.tick)), h('td', { class: 'dim', doc }, l.from), h('td', { doc }, l.touchedAt == null ? 'not touched' : 'first at ' + time(l.touchedAt)))));
    totalsEl.textContent = rv.totals.length ? rv.totals.map((x: any) => x.currency + ': ' + x.trades + ' trade(s), ' + x.wins + ' won / ' + x.losses + ' lost, ' + (x.result == null ? 'result unknown' : x.basis + ' ' + x.result.toFixed(2))).join(' · ') : 'No journal trades entered in this session.';
    trades.replaceChildren(h('tr', { doc }, ...['Entry', 'Exit', 'Side', 'Qty', 'Entry px', 'Exit px', 'Result', ''].map(x => h('th', { doc }, x))),
      ...rv.trades.map((t: RoundTrip) => h('tr', { doc }, h('td', { doc }, time(t.entryTime)), h('td', { doc }, time(t.exitTime)), h('td', { doc }, t.direction > 0 ? 'long' : 'short'), h('td', { doc }, String(t.qty)), h('td', { doc }, String(t.entry)), h('td', { doc }, String(t.exit)),
        h('td', { doc }, (t.net ?? t.pnl) == null ? '—' : String((t.net ?? t.pnl)!.toFixed(2))), h('td', { doc }, h('button', { class: 'btn small outline review-replay', doc, title: 'Open the recording of this trade in replay (2 minutes before entry)', onclick: () => void openReplay(t) }, 'Replay')))));
    const saved = loadPreps(localStorage).reviews[r.key];
    if (doc.activeElement !== note) note.value = saved?.note || '';
  }
  /** The journal's own replay path (journal-panel openReplay): catalog → replayLink → replay-open, shown in the green group. */
  async function openReplay(trip: { symbol: string; entryTime: number; exitTime: number }, pad = 120000) {
    try {
      const catalog: any[] = ((await ctx.conn.request('replay-catalog')) as any).catalog || [];
      const link = replayLink(trip, catalog, pad);
      if (!link) { toast('No Rithmic or Schwab recording of ' + trip.symbol + ' on ' + new Date(trip.entryTime).toISOString().slice(0, 10) + ' (UTC).', 'warn', doc); return null; }
      const r: any = await ctx.conn.request('replay-open', { source: link.source, keys: [link.key], fromUs: link.fromUs, toUs: link.toUs, speed: 1 }, 600000);
      ctx.setLinked('green', r.ids[0]);
      toast('Replay of ' + link.key + ' opened (green link group); control it in the Replay panel.' + (link.missingDays.length ? ' Not recorded: ' + link.missingDays.join(', ') + '.' : ''), link.missingDays.length ? 'warn' : 'info', doc);
      return link;
    } catch (e) { toast('Replay failed: ' + (e as Error).message, 'error', doc); return null; }
  }
  function openSessionReplay() {
    const s = current?.session; if (!s || !store?.inst) { toast('No completed session to replay.', 'warn', doc); return Promise.resolve(null); }
    return openReplay({ symbol: store.inst.symbol, entryTime: s.firstMs, exitTime: s.lastMs }, 0);
  }
  function save() {
    if (!current?.key) { toast('No session to review.', 'warn', doc); return null; }
    try { const r = saveReview(localStorage, current.key, { note: note.value, prepId: current.prep?.prep?.id || null, market: store?.id }); toast('Review saved.', 'info', doc); return r; }
    catch (e) { toast('Review not saved: ' + (e as Error).message, 'error', doc); return null; }
  }
  const off = ctx.stores.onStatus(() => refresh());
  void loadJournal();
  return {
    element: root, kind: 'review',
    state: () => ({ ...state, marketId: binding.id, link: binding.link, mode: mode.value, session: state.session }),
    dispose: () => { off(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget, compute, save, openReplay, openSessionReplay,
  } as Panel & { compute: typeof compute; save: typeof save; openReplay: typeof openReplay; openSessionReplay: typeof openSessionReplay };
}

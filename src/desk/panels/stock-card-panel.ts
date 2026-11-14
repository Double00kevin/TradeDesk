// Stock card panel: the first numbers Kevin checks on a stock, for the stock on the linked chart (VISION.md, "Stock card").
// The rules are src/core/stock-card.mjs and the Schwab reader is server/desk/stock-card.mjs; the halt, filing, headline and
// earnings lines read the same feeds as the Filings, Halts, News and Calendar panels. The card shows; it never says what to do.

import { h } from '../ui';
import { subscribeStockCard, type StockCardSnapshot } from '../stock-card-feed';
import { subscribeCatalysts, subscribeNews, subscribeCalendar, type CatalystSnapshot } from '../catalysts-feed';
import type { DeskContext } from '../context';
import type { Panel } from './panel';
import { marketBinding } from './market-panel';
import { when } from './catalyst-panels';
import { haltView, KIND_WORD } from '../../core/catalysts.mjs';
import { cardSymbol, catalystLines, ctMinuteText, dollarsText, pctText, phaseText, priceText, sharesText, timesText } from '../../core/stock-card.mjs';

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const UTC_WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' });
const UTC_DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const dayDate = (day: string) => new Date(day + 'T12:00:00Z');

const WHEN_WORD: Record<string, string> = { before: 'before the open', after: 'after the close', unknown: 'time not given' };

export function createStockCardPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel breadth-panel stock-card', doc }), header = h('div', { class: 'panel-toolbar', doc }, h('span', { class: 'tb-spacer', doc }));
  const body = h('div', { class: 'breadth-body', doc }), foot = h('div', { class: 'breadth-foot', doc });
  root.append(header, body, foot);
  let symbol: string | null = null, why = '', snap: StockCardSnapshot | null = null, offCard = () => {};
  let cat: CatalystSnapshot | null = null, news: CatalystSnapshot | null = null, cal: CatalystSnapshot | null = null;
  const open = (url: string) => { (doc.defaultView || window).open(url, '_blank', 'noopener'); };

  const mark = (r: any) => r.pass === true ? h('span', { class: 'cat-kind green', title: 'Your momo scan rule: ' + r.needs, doc }, 'pass')
    : r.pass === false ? h('span', { class: 'dim card-miss', title: 'Your momo scan rule', doc }, 'rule: ' + r.needs)
    : h('span', { class: 'dim', title: r.why || 'Not known yet', doc }, 'rule: ' + r.needs + (r.why ? ' (' + r.why + ')' : ' (not known yet)'));
  const row = (label: string, value: Node | string, detail: Node | string | null, rule?: any, tip?: string) => h('div', { class: 'card-row', title: tip, doc },
    h('span', { class: 'dim card-label', doc }, label), h('span', { class: 'card-value', doc }, value), h('span', { class: 'card-detail', doc }, detail, detail && rule ? ' · ' : null, rule ? mark(rule) : null));

  function drawCard(c: any) {
    const rule = (id: string) => c.rules.find((r: any) => r.id === id), up = (v: number | null) => v == null ? '' : v > 0 ? 'breadth-up' : v < 0 ? 'breadth-down' : '';
    const day = c.phase === 'closed' && c.sessionDay && c.sessionDay !== c.today ? UTC_WEEKDAY.format(dayDate(c.sessionDay)) : 'today';
    const changeWord = c.phase === 'premarket' ? 'gap from ' + priceText(c.change.from) : day;
    const head = h('div', { class: 'card-head', doc }, h('b', { doc }, c.symbol), h('span', { class: 'dim', doc }, [c.name, c.exchange].filter(Boolean).join(' · ')), h('span', { class: 'breadth-tag', doc }, phaseText(c)));
    const price = h('div', { class: 'card-price', doc }, h('span', { class: 'card-last', doc }, priceText(c.price.value)), h('span', { class: up(c.change.pct), doc }, pctText(c.change.pct)), h('span', { class: 'dim', doc }, changeWord),
      c.ext ? h('span', { class: 'card-ext', title: 'The last trade outside regular hours, against the regular close', doc }, h('span', { class: 'breadth-tag', doc }, 'after hours'), ' ' + priceText(c.ext.last) + ' ', h('span', { class: up(c.ext.pct), doc }, pctText(c.ext.pct))) : null);
    const all = c.passed === c.rules.length;
    const read = h('div', { class: 'breadth-read', doc }, h('span', { class: 'dim', doc }, 'Momo scan'), h('span', { class: 'breadth-badge' + (all ? ' green' : ''), doc }, c.passed + ' of ' + c.rules.length + ' rules met'),
      c.known < c.rules.length ? h('span', { class: 'dim', doc }, (c.rules.length - c.known) + ' not known yet') : null);

    const f = c.float, v = c.volume, p = v.pace, hi = c.high, closed = c.phase === 'closed';
    const paceDetail = p.ratio == null ? p.why : closed ? sharesText(p.today) + ' on the day; a normal full day is ' + sharesText(p.normal) : sharesText(p.today) + ' so far; ' + sharesText(p.normal) + ' is normal by ' + ctMinuteText(p.asOf) + ' CT';
    const table = h('div', { class: 'card-rows', doc },
      row('Float', c.kind === 'fund' ? 'n/a' : f.shares == null ? 'not given' : sharesText(f.shares), f.outstanding ? 'of ' + sharesText(f.outstanding) + ' shares' + (f.shares ? ' (' + Math.round(f.shares / f.outstanding * 100) + '%)' : '') : null, rule('float'), 'Schwab\'s float, in shares. Schwab puts no date on it: after an offering or a reverse split it can be out of date.'),
      row('Pace', timesText(p.ratio), paceDetail + (p.sessions && p.sessions < 20 ? ' (only ' + p.sessions + ' past sessions)' : ''), rule('pace'), 'Volume so far against the average volume by the same time of day over the last ' + (p.sessions || 20) + ' sessions. Counted from Schwab\'s minute bars, premarket and after hours included, from 3:00 AM CT.'),
      row('Volume', sharesText(v.total), v.simple == null ? (v.avg ? null : 'Schwab sent no 3-month average') : timesText(v.simple) + ' a normal day (3-month average ' + sharesText(v.avg) + ')', undefined, 'Schwab\'s own volume total, against its 3-month average day.'),
      row('Dollar volume', v.dollars == null ? '—' : 'about ' + dollarsText(v.dollars), null, rule('dollars'), 'The day\'s volume × the average price of its minute bars; premarket and after hours included.'),
      row('Price', priceText(c.price.value), null, rule('price')),
      row(c.phase === 'premarket' ? 'Gap' : 'Change', h('span', { class: up(c.change.pct), doc }, pctText(c.change.pct)), c.phase === 'premarket' ? 'from yesterday\'s close' : c.phase === 'regular' ? 'from yesterday\'s close' : 'regular hours', rule('change')),
      row(hi.basis === 'premarket high' ? 'From premarket high' : 'From day high', pctText(hi.from), hi.value == null ? 'no trades yet' : 'high ' + priceText(hi.value) + (hi.basis === 'day high' && hi.pre ? ' · premarket high ' + priceText(hi.pre) : ''), undefined, hi.basis === 'day high' ? 'The regular-hours high.' : 'The highest premarket trade so far, from Schwab\'s minute bars.'),
      row('From 52-week high', pctText(hi.from52), hi.week52 == null ? null : priceText(hi.week52)),
      row('Hard to borrow', c.hardToBorrow == null ? '—' : c.hardToBorrow ? 'yes' : 'no', 'Schwab\'s flag; it gives no borrow fee'),
      row('Short interest', 'not available', 'Schwab sends none'));

    const now = Date.now(), L = catalystLines(c.symbol, cat, news, cal), wait = h('span', { class: 'dim', doc }, 'reading…');
    const hv = L.halt ? haltView(L.halt, now) : null;
    const halt = !cat ? wait : cat.halts?.state && !['ok', 'closed'].includes(cat.halts.state) && !L.halt ? h('span', { class: 'dim', doc }, cat.halts.state === 'starting' ? 'reading the halt list…' : 'halt list not updating')
      : !L.halt ? h('span', { class: 'dim', doc }, 'not on today\'s halt list')
      : hv!.halted ? h('span', { doc }, h('span', { class: 'cat-kind red', doc }, 'HALTED'), ' ' + L.halt.reason + ' · since ' + when(L.halt.haltAt, now) + ' CT')
      : h('span', { class: 'dim', doc }, 'halted ' + when(L.halt.haltAt, now) + ', reopened ' + when(L.halt.resumeTradeAt, now) + ' CT · ' + L.halt.reason);
    const filing = !cat ? wait : cat.filings?.state === 'off' ? h('span', { class: 'dim', doc }, 'filings are off: ' + cat.filings.note)
      : L.followed === false ? h('span', { class: 'dim', doc }, 'not followed: add ' + c.symbol + ' to the desk from the Watchlist panel')
      : !L.filing ? h('span', { class: 'dim', doc }, 'none in the last week')
      : h('span', { class: 'card-link', title: 'Open the filing on sec.gov', doc, onclick: () => open(L.filing.link) }, h('span', { class: 'cat-kind ' + (L.filing.kind === 'offering' ? 'red' : ''), doc }, (KIND_WORD as Record<string, string>)[L.filing.kind] || L.filing.kind), ' ' + L.filing.label + ' · ' + when(L.filing.at, now) + ' CT');
    const headline = !news ? wait : !L.headline ? h('span', { class: 'dim', doc }, 'none seen for ' + c.symbol)
      : h('span', { class: 'card-link', title: L.headline.title + '\nOpen the story in your browser', doc, onclick: () => open(L.headline.url) }, L.headline.press ? h('span', { class: 'cat-kind yellow', doc }, 'Press release') : null, (L.headline.press ? ' ' : '') + L.headline.title + ' · ' + when(L.headline.at, now) + ' CT');
    const last = c.lastEarnings ? ' · last reported ' + UTC_DATE.format(dayDate(c.lastEarnings)) : '';
    const earnings = !cal ? wait : L.earnings ? h('span', { doc }, h('span', { class: 'cat-kind yellow', doc }, UTC_DATE.format(dayDate(L.earnings.date))), ' ' + WHEN_WORD[L.earnings.when])
      : h('span', { class: 'dim', doc }, 'none in the next ' + ((cal.earningsDays || []).length || 7) + ' trading days' + last);
    const lines = h('div', { class: 'card-rows card-lines', doc },
      ...([['Halt', halt], ['Filing', filing], ['Headline', headline], ['Earnings', earnings]] as [string, Node][]).map(([label, node]) => h('div', { class: 'card-row', doc }, h('span', { class: 'dim card-label', doc }, label), h('span', { class: 'card-detail', doc }, node))));
    return [head, price, read, table, lines];
  }

  function paint() {
    const quiet = snap ? Date.now() - snap.at > 45e3 : false, c = snap?.card;
    root.classList.toggle('breadth-old', Boolean(symbol && snap && (quiet || snap.state === 'error')));
    if (!symbol) { body.replaceChildren(h('div', { class: 'dim breadth-wait', doc }, why)); foot.textContent = ''; foot.classList.remove('warn'); return; }
    const top = body.scrollTop;
    if (!c) body.replaceChildren(h('div', { class: 'dim breadth-wait', doc }, snap?.state === 'error' ? snap.note : 'Reading ' + symbol + ' from Schwab…'));
    else if (c.kind === 'other') body.replaceChildren(h('div', { class: 'dim breadth-wait', doc }, 'Stocks only. Schwab does not list ' + symbol + ' as a stock or fund.'));
    else body.replaceChildren(...drawCard(c).filter(Boolean) as Node[]);
    body.scrollTop = top;
    const warn = quiet || snap?.state === 'error';
    foot.textContent = !snap ? '' : quiet ? 'NOT UPDATING: nothing from the desk for ' + Math.round((Date.now() - snap.at) / 1000) + ' s' : snap.state === 'error' ? 'NOT UPDATING: ' + snap.note
      : 'Schwab' + (snap.quoteAt ? ' · quote read ' + CT.format(new Date(snap.quoteAt)) + ' CT' : '') + (snap.barsAt ? ' · minute bars ' + CT.format(new Date(snap.barsAt)) + ' CT' : '') + ' · the float has no date';
    foot.classList.toggle('warn', Boolean(warn));
  }
  // The linked market changed (or the panel opened): show that stock, or say why there is nothing to show.
  function follow() {
    const next = cardSymbol(state.marketId || null); why = next.why;
    if (next.symbol !== symbol) { offCard(); offCard = () => {}; snap = null; symbol = next.symbol; if (symbol) offCard = subscribeStockCard(ctx, symbol, s => { snap = s; paint(); }); }
    paint();
  }
  const binding = marketBinding(ctx, state, doc, header, () => follow(), title, 'Stock card');
  const offs = [subscribeCatalysts(ctx, s => { cat = s; paint(); }), subscribeNews(ctx, s => { news = s; paint(); }), subscribeCalendar(ctx, s => { cal = s; paint(); })];
  const win = doc.defaultView || window, timer = win.setInterval(paint, 5000);
  follow();
  // The workspace names a new tab after the panel is built: name it for its stock once that is done.
  win.setTimeout(() => title((symbol ? symbol + ' · ' : '') + 'Stock card'), 0);
  return { element: root, kind: 'stockcard', state: () => ({ ...state, marketId: binding.id, link: binding.link }), dispose: () => { win.clearInterval(timer); offCard(); for (const off of offs) off(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}

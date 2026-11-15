// Filings and Halts panels. Both read the one catalysts feed (catalysts-feed.ts); the rules are src/core/catalysts.mjs and
// the reader is server/desk/catalysts.mjs. Sources: the SEC's latest-filings list, Nasdaq Trader's halt list (NYSE's file
// as the backup). The panels show what was filed or halted and when; they never say what to do.

import { h, ICONS, dialog, toast } from '../ui';
import { subscribeCatalysts, subscribeNews, subscribeCalendar, type CatalystSnapshot } from '../catalysts-feed';
import { nextHigh } from '../../core/events-calendar.mjs';
import type { DeskContext } from '../context';
import type { Panel } from './panel';
import { haltView, tickersFromText, KIND_WORD } from '../../core/catalysts.mjs';
import { NEWS_FEEDS } from '../../core/news.mjs';

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' });
const CT_YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric' });
const clock = (ms: number) => CT.format(new Date(ms));
/** A time in CT; the date too when it is not today, and the year when it is not this year. */
export function when(ms: number, now: number) {
  const d = new Date(ms), n = new Date(now), year = CT_YEAR.format(d), sameYear = year === CT_YEAR.format(n);
  return (sameYear && CT_DAY.format(d) === CT_DAY.format(n) ? '' : CT_DAY.format(d) + (sameYear ? ' ' : ', ' + year + ' ')) + clock(ms);
}
const span = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const delayText = (d: any) => d?.n ? 'shown a median ' + d.median + ' s after the event (' + d.n + ' measured, worst ' + d.max + ' s)' : 'delay not measured yet';

type Draw = (s: CatalystSnapshot, doc: Document, repaint: () => void) => (Node | string | null)[];
type Status = { text: string; warn: boolean; old: boolean };
type Extra = { status: (s: CatalystSnapshot) => Status; subscribe?: typeof subscribeCatalysts; tools?: (doc: Document, repaint: () => void) => Node[]; everyMs?: number; quietMs?: number };
/** The footer of a panel that reads one source (the SEC, or the halt lists). */
const partStatus = (part: 'filings' | 'halts', source: string) => (s: CatalystSnapshot): Status => {
  const p = s[part];
  return p.state === 'ok' ? { text: source + ' · last answer ' + clock(p.lastOk) + ' CT · ' + delayText(p.delay) + (p.note ? ' · ' + p.note : ''), warn: false, old: false }
    : { text: (p.state === 'closed' ? '' : 'NOT UPDATING: ') + (p.note || (p.state === 'stale' ? source + ' has stopped answering' : 'starting…')) + (p.lastOk ? ' Last answer ' + when(p.lastOk, s.at) + ' CT.' : ''), warn: p.state !== 'closed', old: ['stale', 'error', 'blocked'].includes(p.state) };
};

async function openSettings(ctx: DeskContext, s: CatalystSnapshot | null, doc: Document) {
  if (!s) { toast('Settings open once the desk has answered.', 'warn', doc); return; }
  const box = h('textarea', { class: 'breadth-funds', rows: 4, spellcheck: 'false', doc }) as HTMLTextAreaElement; box.value = (s.settings.symbols || []).join(' ');
  const mail = h('input', { type: 'text', placeholder: s.settings.contactSet ? 'saved (leave empty to keep it)' : 'you@example.com', doc }) as HTMLInputElement;
  const onDesk = (s.mine || []).filter((t: string) => !(s.settings.symbols || []).includes(t));
  const body = h('div', { doc },
    h('div', { class: 'form-label', doc }, 'Extra tickers to follow (spaces or commas)'), box,
    h('p', { class: 'form-hint', doc }, 'Stocks already on the desk are followed without typing them' + (onDesk.length ? ': ' + onDesk.join(', ') + '.' : ' (there are none now).') + ' Up to 60 extra tickers.'),
    h('div', { class: 'form-label', doc }, 'Contact email for the SEC'), mail,
    h('p', { class: 'form-hint', doc }, 'The SEC asks every program that reads its filings to name a contact. The address is sent to the SEC with each request and to nobody else; it is saved on this PC only.'));
  const optional = (NEWS_FEEDS as any[]).filter(f => f.ask).map(f => { const box = h('input', { type: 'checkbox', doc }) as HTMLInputElement; box.checked = (s.settings.newsOn || []).includes(f.id); return { id: f.id as string, box, row: h('label', { class: 'cat-option', doc }, box, ' ', f.name, h('span', { class: 'form-hint', doc }, ' ' + String(f.ask).replace(/^Off: /, ''))) }; });
  body.append(h('div', { class: 'form-label', doc }, 'Optional headline feeds (off until you switch them on)'), ...optional.map(o => o.row));
  const warn = h('input', { type: 'number', min: 0, max: 60, step: 1, value: String(s.settings.calendarWarn ?? 5), doc }) as HTMLInputElement;
  body.append(h('div', { class: 'form-label', doc }, 'Calendar: sound this many minutes before a high-importance release'), warn, h('p', { class: 'form-hint', doc }, '0 = no sound. It plays while a Calendar panel is open.'));
  if (await dialog('Filings, halts and news settings', body, [{ id: 'save', label: 'Save', kind: 'primary' }, { id: 'close', label: 'Cancel' }], doc) !== 'save') return;
  try {
    await ctx.conn.request('catalysts-settings', { settings: { symbols: tickersFromText(box.value), newsOn: optional.filter(o => o.box.checked).map(o => o.id), calendarWarn: Number(warn.value), ...(mail.value.trim() ? { contact: mail.value.trim() } : {}) } });
    toast('Settings saved. A new ticker\'s filings of the last week fill in within a few seconds.', 'info', doc);
  } catch (e) { toast('Settings not saved: ' + (e as Error).message, 'error', doc); }
}

function catalystPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void, kind: string, name: string, draw: Draw, extra: Extra): Panel {
  const root = h('div', { class: 'panel breadth-panel', doc }), body = h('div', { class: 'breadth-body', doc }), foot = h('div', { class: 'breadth-foot', doc });
  let last: CatalystSnapshot | null = null;
  const gear = h('button', { class: 'icon-button', html: ICONS.settings, title: 'Settings: your extra tickers, the contact email, optional feeds and the calendar warning', doc, onclick: () => void openSettings(ctx, last, doc) });
  const paint = () => {
    if (!last) { body.replaceChildren(h('div', { class: 'dim breadth-wait', doc }, 'Waiting for the desk…')); foot.textContent = ''; return; }
    const st = extra.status(last), quiet = Date.now() - last.at > (extra.quietMs || 15000);
    root.classList.toggle('breadth-old', quiet || st.old);
    const top = body.scrollTop;
    body.replaceChildren(...draw(last, doc, paint).filter(Boolean) as Node[]);
    body.scrollTop = top;
    foot.textContent = quiet ? 'NOT UPDATING: nothing from the desk for ' + Math.round((Date.now() - last.at) / 1000) + ' s' : st.text;
    foot.classList.toggle('warn', quiet || st.warn);
  };
  root.append(h('div', { class: 'panel-toolbar', doc }, h('span', { class: 'breadth-title', doc }, name), ...(extra.tools ? extra.tools(doc, paint) : []), h('span', { class: 'tb-spacer', doc }), gear), body, foot);
  const off = (extra.subscribe || subscribeCatalysts)(ctx, s => { last = s; paint(); });
  const win = doc.defaultView || window, timer = win.setInterval(paint, extra.everyMs || 5000);
  title(name); paint();
  return { element: root, kind, state: () => ({ ...state }), dispose: () => { off(); win.clearInterval(timer); } };
}
/** Two or three buttons that pick one view; the choice is kept in the panel's saved state. */
function picker(doc: Document, state: any, key: string, options: [string, string, string][], repaint: () => void) {
  const buttons = options.map(([id, label, tip]) => h('button', { class: 'btn small ' + ((state[key] || options[0][0]) === id ? 'primary' : 'outline'), title: tip, doc, onclick: () => { state[key] = id; for (const [i, b] of buttons.entries()) b.className = 'btn small ' + (options[i][0] === id ? 'primary' : 'outline'); repaint(); } }, label));
  return buttons;
}
/** Show a stock that is already on the desk in the green link group's panels. */
function showStock(ctx: DeskContext, ticker: string, doc: Document) {
  const m = (ctx.stores.status?.markets || []).find((x: any) => x.symbol === ticker && /\|US:/.test(x.id));
  if (m) ctx.setLinked('green', m.id); else toast(ticker + ' is not on the desk yet. Add it from the Watchlist panel to chart it.', 'info', doc);
}

const KIND_COLOUR: Record<string, string> = { offering: 'red', news: 'yellow', holder: 'green' };

export function createFilingsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return catalystPanel(ctx, state, doc, title, 'filings', 'Filings', (s, d) => {
    const f = s.filings, tab = state.tab || 'mine', rows: any[] = tab === 'mine' ? f.mine : f.offerings;
    const table = h('table', { class: 'breadth-table cat-table', doc: d }, h('tr', { doc: d }, ...['Accepted (CT)', 'Stock', 'What', 'Form', 'Company'].map(x => h('th', { doc: d }, x))));
    for (const r of rows) {
      const items = (r.items || []).filter((i: any) => i.text).map((i: any) => 'Item ' + i.n + ': ' + i.text).join('\n');
      const tip = (items ? items + '\n' : '') + (r.by ? 'Filed by: ' + r.by + '\n' : '') + 'Accepted by the SEC ' + when(r.at, s.at) + ' CT' + (r.live ? '; shown here ' + Math.max(0, Math.round((r.seen - r.at) / 1000)) + ' s later' : '; already on the list when the desk looked') + '\nClick to open the filing on sec.gov';
      table.append(h('tr', { class: 'clickable' + (r.mine && tab !== 'mine' ? ' cat-mine' : ''), title: tip, doc: d, onclick: () => { (d.defaultView || window).open(r.link, '_blank', 'noopener'); } },
        h('td', { doc: d }, when(r.at, s.at)),
        h('td', { doc: d }, r.tickers.length ? h('b', { class: 'cat-sym', title: 'Show ' + r.tickers[0] + ' on the green link group', doc: d, onclick: (e: MouseEvent) => { e.stopPropagation(); showStock(ctx, r.tickers[0], d); } }, r.tickers[0]) : h('span', { class: 'dim', doc: d }, 'no symbol')),
        h('td', { doc: d }, h('span', { class: 'cat-kind ' + (KIND_COLOUR[r.kind] || ''), doc: d }, (KIND_WORD as Record<string, string>)[r.kind] || r.kind), ' ', r.label),
        h('td', { class: 'dim', doc: d }, r.form),
        h('td', { class: 'dim cat-name', doc: d }, r.name)));
    }
    const mine: string[] = s.mine || [];
    const empty = f.state === 'off' ? null : tab === 'mine'
      ? (mine.length ? 'No filings in the last week for your stocks (' + mine.join(', ') + ').' : 'No stocks to follow yet. Add a stock to the desk, or type tickers in this panel\'s settings.')
      : 'No offering filings seen yet.';
    return [f.state === 'off' ? h('div', { class: 'breadth-note', doc: d }, f.note) : null,
      h('div', { class: 'breadth-session', doc: d }, tab === 'mine' ? 'Your stocks: every filing of the last week. A sound plays for a new offering, company news or active big holder.' : 'Every company: filings that register or sell securities, last 3 days. The form does not say whether it is shares or debt; open the filing to see. No sound here.'),
      rows.length ? table : empty ? h('div', { class: 'dim breadth-wait', doc: d }, empty) : null];
  }, { status: partStatus('filings', 'SEC'), tools: (d, repaint) => picker(d, state, 'tab', [['mine', 'My stocks', 'Filings for the stocks on the desk and your extra tickers'], ['offerings', 'Offerings, whole market', 'Any company that just filed to register or sell securities']], repaint) });
}

const HALT_COLOUR: Record<string, string> = { volatility: 'yellow', news: 'red', regulatory: 'red', market: 'red' };

export function createHaltsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return catalystPanel(ctx, state, doc, title, 'halts', 'Halts', (s, d) => {
    const now = Date.now(), all = (state.show || 'now') === 'all';
    const rows = (s.halts.rows as any[]).map(r => ({ r, v: haltView(r, now) })).filter(x => all || x.v.halted || now - (x.r.resumeTradeAt || 0) < 10 * 60e3).sort((a, b) => Number(b.r.mine) - Number(a.r.mine) || b.r.haltAt - a.r.haltAt);
    const table = h('table', { class: 'breadth-table cat-table', doc: d }, h('tr', { doc: d }, ...['Halted (CT)', 'Stock', 'Reason', 'Reopens (CT)', 'Listed on'].map(x => h('th', { doc: d }, x))));
    for (const { r, v } of rows) {
      const reopen = !v.halted ? h('span', { class: 'dim', doc: d }, 'reopened ' + when(r.resumeTradeAt, now))
        : v.toClose ? 'no reopening: closing auction at 3:00 PM'
        : v.exact ? clock(v.expect) + ' (in ' + span(v.expect - now) + ')'
        : v.expect ? 'about ' + clock(v.expect) + (v.extended ? ' (extended ' + v.extended + '×)' : '') + ', may extend'
        : h('span', { class: 'dim', doc: d }, 'no time given');
      const tip = r.name + (r.code ? '\nReason code ' + r.code : '') + '\nHalted ' + when(r.haltAt, now) + ' CT' + (r.seen && r.seen - r.haltAt < 30 * 60e3 ? '; on the list ' + Math.round((r.seen - r.haltAt) / 1000) + ' s later' : '') + (r.schwab ? '\nSchwab\'s own flag for this stock: ' + r.schwab : '');
      table.append(h('tr', { class: (r.mine ? 'cat-mine ' : '') + (v.halted ? '' : 'cat-done'), title: tip, doc: d },
        h('td', { doc: d }, when(r.haltAt, now)),
        h('td', { doc: d }, h('b', { class: 'cat-sym', title: 'Show ' + r.symbol + ' on the green link group', doc: d, onclick: () => showStock(ctx, r.symbol, d) }, r.symbol), r.schwab ? h('span', { class: 'breadth-tag', doc: d }, 'Schwab: ' + r.schwab) : null),
        h('td', { doc: d }, h('span', { class: 'cat-kind ' + (v.halted ? HALT_COLOUR[r.kind] || '' : ''), doc: d }, r.reason)),
        h('td', { doc: d }, reopen),
        h('td', { class: 'dim', doc: d }, r.market)));
    }
    const live = (s.halts.rows as any[]).filter(r => haltView(r, now).halted).length;
    return [h('div', { class: 'breadth-session', doc: d }, live + ' halted now · ' + s.halts.rows.length + ' on today\'s list. A volatility pause lasts 5 minutes and extends 5 minutes at a time when the stock cannot reopen in range. Your stocks are listed first and make a sound.'),
      rows.length ? table : h('div', { class: 'dim breadth-wait', doc: d }, s.halts.state === 'starting' ? 'Reading the halt list…' : all ? 'No halts on the list.' : 'Nothing is halted right now.')];
  }, { status: partStatus('halts', 'Halt list'), everyMs: 1000, tools: (d, repaint) => picker(d, state, 'show', [['now', 'Halted now', 'Stocks halted now, and those reopened in the last 10 minutes'], ['all', 'All on the list', 'Every halt on today\'s list, reopened or not']], repaint) });
}

/** One line for the footer: how many headline feeds are answering, and which are not. */
export function newsStatus(s: CatalystSnapshot): Status {
  const every: any[] = s.sources || [], src = every.filter(x => x.state !== 'off'), live = every.find(x => x.live), off = every.filter(x => x.state === 'off' && !x.live).length, bad = src.filter(x => !['ok', 'starting'].includes(x.state)), ok = src.filter(x => x.state === 'ok');
  const newest = Math.max(0, ...ok.map(x => x.lastOk || 0));
  return { text: ok.length + ' of ' + src.length + ' feeds answering' + (newest ? ' · last answer ' + clock(newest) + ' CT' : '') + (bad.length ? ' · NOT UPDATING: ' + bad.map(x => x.name + ' (' + (x.note || 'stopped answering') + ')').join('; ') : '') + (off ? ' · ' + off + ' switched off (settings)' : '') + ' · each feed is asked once a minute'
    + (!live ? '' : live.state === 'ok' ? '; Alpaca sends each headline as it is published' : live.state === 'off' ? ' · ' + live.name + ' ' + String(live.note || 'off').replace(/^Off: /, 'off: ') : ''), warn: bad.length > 0, old: src.length > 0 && !ok.length && !src.some(x => x.state === 'starting') };
}

export function createNewsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return catalystPanel(ctx, state, doc, title, 'news', 'News', (s, d) => {
    const tab = state.tab || 'mine', rows: any[] = tab === 'mine' ? s.mineItems : tab === 'macro' ? s.macro : s.items;
    const table = h('table', { class: 'breadth-table cat-table', doc: d }, h('tr', { doc: d }, ...['Time (CT)', 'Stock', 'Headline', 'Source'].map(x => h('th', { doc: d }, x))));
    for (const r of rows) {
      const tip = r.title + '\n' + r.sources.join(', ') + ' · published ' + when(r.at, s.at) + ' CT' + (r.live ? '; shown here ' + Math.max(0, Math.round((r.seen - r.at) / 1000)) + ' s later' : '') + '\nClick to open the story in your browser';
      table.append(h('tr', { class: 'clickable' + (r.mine && tab !== 'mine' ? ' cat-mine' : ''), title: tip, doc: d, onclick: () => { (d.defaultView || window).open(r.url, '_blank', 'noopener'); } },
        h('td', { doc: d }, when(r.at, s.at)),
        h('td', { doc: d }, ...(r.tickers.length ? r.tickers.slice(0, 3).flatMap((t: string, i: number) => [i ? ' ' : null, h('b', { class: 'cat-sym', title: 'Show ' + t + ' on the green link group', doc: d, onclick: (e: MouseEvent) => { e.stopPropagation(); showStock(ctx, t, d); } }, t)]) : [h('span', { class: 'dim', doc: d }, '—')]), r.tickers.length > 3 ? h('span', { class: 'dim', doc: d }, ' +' + (r.tickers.length - 3)) : null),
        h('td', { class: 'cat-headline', doc: d }, r.press ? h('span', { class: 'cat-kind yellow', doc: d }, 'Press release') : null, r.press ? ' ' : null, r.title),
        h('td', { class: 'dim', doc: d }, r.sources.join(', '))));
    }
    const mine: string[] = s.mine || [];
    const note = tab === 'mine' ? 'Your stocks' + (mine.length ? ' (' + mine.join(', ') + ')' : '') + ': a sound plays for a new press release. A stock is matched only when the source names its ticker; market news tagged only SPY or QQQ is under All.'
      : tab === 'macro' ? 'Squawk from FinancialJuice: economic numbers, the Fed, central banks, energy.' : 'Every headline with the same story from several sources shown once. No sound here.';
    const fj = (s.sources || []).find((x: any) => x.id === 'financialjuice');
    const empty = tab === 'macro' && fj?.state === 'off' ? 'The squawk feed (FinancialJuice) is switched off. ' + String(fj.note).replace(/^Off: /, '') + ' You can switch it on in this panel\'s settings.' : tab === 'mine' ? (mine.length ? 'No headlines for your stocks yet.' : 'No stocks to follow yet. Add a stock to the desk, or type tickers in this panel\'s settings.') : 'No headlines yet; the feeds are read over the first minute.';
    return [h('div', { class: 'breadth-session', doc: d }, note), rows.length ? table : h('div', { class: 'dim breadth-wait', doc: d }, empty)];
  }, { status: newsStatus, subscribe: subscribeNews, quietMs: 30000, tools: (d, repaint) => picker(d, state, 'tab', [['mine', 'My stocks', 'Headlines that name one of your stocks'], ['all', 'All', 'Every stock headline, newest first'], ['macro', 'Squawk', 'Economic and central-bank squawk (not the Macro watch panel)']], repaint) });
}

// ---- Calendar: economic releases and earnings dates (rules: src/core/events-calendar.mjs) ----------------------------
const CT_DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric' });
const CT_HM = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', hour12: true });
const UTC_DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
/** "2d 4h", "3h 12m", "9m": how long until a moment. */
export function untilText(ms: number) { const m = Math.max(0, Math.round(ms / 60e3)), d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60); return d ? d + 'd ' + hh + 'h' : hh ? hh + 'h ' + (m % 60) + 'm' : m + 'm'; }
const LEVEL: Record<string, [string, string]> = { high: ['High', 'red'], medium: ['Medium', 'yellow'], low: ['Low', ''], holiday: ['Holiday', ''] };
const WHEN_WORD: Record<string, string> = { before: 'Before the open', after: 'After the close', unknown: 'Time not given' };
const capText = (v: number) => !v ? '—' : v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : '$' + Math.round(v / 1e6) + 'M';

export function calendarStatus(s: CatalystSnapshot): Status {
  const src: any[] = (s.sources || []).filter((x: any) => x.state !== 'off'), off: any[] = (s.sources || []).filter((x: any) => x.state === 'off'), bad = src.filter(x => !['ok', 'starting'].includes(x.state)), ok = src.filter(x => x.state === 'ok');
  return { text: ok.length + ' of ' + src.length + ' sources answering' + (bad.length ? ' · NOT UPDATING: ' + bad.map(x => x.name + ' (' + (x.note || 'stopped answering') + ')').join('; ') : '') + (off.length ? ' · off: ' + off.map(x => x.name + ' (' + x.note + ')').join('; ') : '') + ' · schedules are read a few times a day; no source shows the released number', warn: bad.length > 0 || off.length > 0, old: src.length > 0 && !ok.length && !src.some(x => x.state === 'starting') };
}

export function createCalendarPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return catalystPanel(ctx, state, doc, title, 'calendar', 'Calendar', (s, d) => {
    const now = Date.now(), dayRow = (label: string, cols: number) => h('tr', { class: 'cat-day', doc: d }, h('th', { colSpan: cols, doc: d }, label));
    if ((state.tab || 'economic') === 'earnings') {
      const rows: any[] = s.earnings || [], table = h('table', { class: 'breadth-table cat-table', doc: d }, h('tr', { doc: d }, ...['When', 'Stock', 'Company', 'Expected EPS', 'Analysts', 'Market cap'].map(x => h('th', { doc: d }, x))));
      let day = '';
      for (const r of rows) {
        if (r.date !== day) { day = r.date; table.append(dayRow(UTC_DATE.format(new Date(r.date + 'T12:00:00Z')), 6)); }
        table.append(h('tr', { class: r.mine ? 'cat-mine' : '', title: r.name + (r.mine ? '\nOne of your stocks' : r.mega ? '\nA mega-cap' : ''), doc: d },
          h('td', { class: r.when === 'unknown' ? 'dim' : '', doc: d }, WHEN_WORD[r.when]),
          h('td', { doc: d }, h('b', { class: 'cat-sym', title: 'Show ' + r.symbol + ' on the green link group', doc: d, onclick: () => showStock(ctx, r.symbol, d) }, r.symbol), r.mega && !r.mine ? h('span', { class: 'breadth-tag', doc: d }, 'mega-cap') : null),
          h('td', { class: 'dim cat-name', doc: d }, r.name), h('td', { doc: d }, r.eps || '—'), h('td', { class: 'dim', doc: d }, r.ests ? String(r.ests) : '—'), h('td', { class: 'dim', doc: d }, capText(r.cap))));
      }
      return [h('div', { class: 'breadth-session', doc: d }, 'Earnings for the next ' + (s.earningsDays || []).length + ' trading days, from Nasdaq.com: your stocks first, then the mega-caps, then the 80 biggest companies each day. The source does not say whether a date is confirmed by the company; treat dates more than two weeks out as provisional.'),
        rows.length ? table : h('div', { class: 'dim breadth-wait', doc: d }, 'Reading the earnings calendar: one day every two seconds…')];
    }
    const showLow = Boolean(state.low), all: any[] = s.events || [], rows = all.filter(e => showLow || e.importance !== 'low'), next = nextHigh(all, now) as any;
    const table = h('table', { class: 'breadth-table cat-table', doc: d }, h('tr', { doc: d }, ...['Time (CT)', 'Event', 'Importance', 'Forecast', 'Previous'].map(x => h('th', { doc: d }, x))));
    let day = '';
    for (const e of rows) {
      const label = CT_DATE.format(new Date(e.at)); if (label !== day) { day = label; table.append(dayRow(label + (label === CT_DATE.format(new Date(now)) ? ' · today' : ''), 5)); }
      const [word, colour] = LEVEL[e.importance] || LEVEL.low, src = (s.sources || []).find((x: any) => x.id === e.source)?.name || e.source;
      table.append(h('tr', { class: e.at <= now ? 'cat-done' : '', title: e.title + '\nSource: ' + src + (e.at <= now ? '\nAlready out (the number itself is not shown here)' : '\nIn ' + untilText(e.at - now)), doc: d },
        h('td', { doc: d }, CT_HM.format(new Date(e.at))), h('td', { class: 'cat-headline', doc: d }, e.title),
        h('td', { doc: d }, h('span', { class: 'cat-kind ' + (e.at <= now ? '' : colour), doc: d }, word)), h('td', { doc: d }, e.forecast || '—'), h('td', { class: 'dim', doc: d }, e.previous || '—')));
    }
    const wk = s.forecastWeek, hidden = all.length - rows.length, warn = s.settings?.calendarWarn ?? 5;
    return [h('div', { class: 'breadth-read', doc: d }, h('span', { class: 'dim', doc: d }, 'Next high-importance release'), next ? h('span', { class: 'breadth-badge red', doc: d }, next.title) : h('span', { class: 'breadth-badge', doc: d }, 'none in the next four weeks'), next ? h('span', { doc: d }, CT_DATE.format(new Date(next.at)) + ', ' + CT_HM.format(new Date(next.at)) + ' CT · in ' + untilText(next.at - now)) : null),
      h('div', { class: 'breadth-session', doc: d }, 'US events, yesterday to four weeks ahead. ' + (wk ? 'Forecasts and importance for ' + CT_DATE.format(new Date(wk.from + 12 * 3600e3)) + ' to ' + CT_DATE.format(new Date(wk.to - 14 * 3600e3)) + ' are Forex Factory\'s; other dates come from the official schedules, which give no forecast. ' : 'Forex Factory has not answered, so there are no forecasts; dates come from the official schedules. ') + (warn > 0 ? 'A sound plays ' + warn + ' minutes before a high-importance release.' : 'The warning sound is off.') + (hidden ? ' ' + hidden + ' low-importance events hidden.' : '')),
      rows.length ? table : h('div', { class: 'dim breadth-wait', doc: d }, all.length ? 'Only low-importance events in this window; press "Low" to see them.' : 'Reading the schedules…')];
  }, { status: calendarStatus, subscribe: subscribeCalendar, quietMs: 30000, everyMs: 30000, tools: (d, repaint) => {
    const low = h('button', { class: 'btn small ' + (state.low ? 'primary' : 'outline'), title: 'Show or hide low-importance events (minor releases, most Fed speeches, bill auctions)', doc: d, onclick: () => { state.low = !state.low; low.className = 'btn small ' + (state.low ? 'primary' : 'outline'); repaint(); } }, 'Low');
    return [...picker(d, state, 'tab', [['economic', 'Economic', 'Economic releases, Fed events and Treasury auctions'], ['earnings', 'Earnings', 'Who reports earnings over the next trading days']], repaint), low];
  } });
}

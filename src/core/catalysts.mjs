// Filings and halts: the rules, with no network and no clock of their own. The reader that fetches is
// server/desk/catalysts.mjs; the panels are src/desk/panels/catalyst-panels.ts.
//
// Sources (each sampled live on 2026-11-13; the samples are in tests/fixtures/catalysts):
//   SEC "latest filings" list: every filing, with its form, the time the SEC accepted it and, for an 8-K, its items.
//   SEC company history: one company's filings; its acceptance times are UTC.
//   Nasdaq Trader halt list: every US-listed stock, New York clock times, a reason code.
//   NYSE halt file: the same halts with reasons in words; the backup.

const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** The New York wall clock at a moment. */
export function nyParts(ms) {
  const p = Object.fromEntries(NY.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, weekday: p.weekday };
}
/** A New York wall-clock time as a moment (ms). */
export function nyToMs(y, m, d, h = 0, mi = 0, s = 0, milli = 0) {
  const want = Date.UTC(y, m - 1, d, h, mi, s); let guess = want;
  for (let i = 0; i < 2; i++) { const p = nyParts(guess); guess += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s); }
  return guess + milli;
}
/** The SEC publishes filings 6:00 AM to 10:00 PM New York time, Monday to Friday. */
export function secOpen(ms) { const p = nyParts(ms); return p.weekday !== 'Sat' && p.weekday !== 'Sun' && p.h >= 6 && p.h < 22; }

const ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&apos;': "'" };
const plain = s => String(s ?? '').replace(/&(?:lt|gt|amp|quot|apos|#39);/g, e => ENTITIES[e]);
const clean = s => plain(s).replace(/\s+/g, ' ').trim();

// ---- SEC filings ---------------------------------------------------------------------------------------------------

/**
 * The SEC's latest-filings list (Atom), one row per filing per party: a Form 4 comes once for the insider ("Reporting")
 * and once for the company ("Issuer"), a 13D once for the company ("Subject") and once for the holder ("Filed by").
 */
export function parseSecCurrent(xml) {
  const out = [];
  for (const e of String(xml || '').split('<entry>').slice(1)) {
    const form = clean((e.match(/<category[^>]*\bterm="([^"]*)"/) || [])[1]), accession = (e.match(/accession-number=([\d-]+)/) || [])[1];
    const at = Date.parse((e.match(/<updated>([^<]+)</) || [])[1] || ''), title = clean((e.match(/<title>([^<]*)</) || [])[1]);
    const who = /^(.*) \((\d{10})\) \(([^)]+)\)$/.exec(title.startsWith(form + ' - ') ? title.slice(form.length + 3) : title);
    if (!form || !accession || !Number.isFinite(at) || !who) continue;
    const summary = plain((e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/) || [])[1]);
    const items = [...summary.matchAll(/Item ([0-9A-Z.]+): ([^<\n]+)/g)].map(m => ({ n: m[1], text: m[2].trim() }));
    out.push({ accession, form, at, name: who[1], cik: Number(who[2]), role: who[3], items, link: plain((e.match(/<link[^>]*\bhref="([^"]+)"/) || [])[1]) });
  }
  return out;
}
/** One filing from its rows: the parties together. */
export function groupFilings(rows) {
  const by = new Map();
  for (const r of rows) {
    let f = by.get(r.accession); if (!f) by.set(r.accession, f = { accession: r.accession, form: r.form, at: r.at, link: r.link, items: r.items, parties: [] });
    if (r.items.length > f.items.length) f.items = r.items;
    if (!f.parties.some(p => p.cik === r.cik && p.role === r.role)) f.parties.push({ name: r.name, cik: r.cik, role: r.role });
  }
  return [...by.values()];
}
/** The companies a filing is about: the subject of a holder filing, the issuer of an insider filing, otherwise the filer. */
export function subjectsOf(parties) {
  for (const role of ['Subject', 'Issuer', 'Filer']) { const p = parties.filter(x => x.role === role); if (p.length) return p; }
  return parties;
}

/** Plain words for the 8-K items that matter intraday. The SEC's own heading is kept beside each (shown on hover). */
export const ITEM_WORDS = {
  '1.01': 'Material agreement', '1.02': 'Agreement ended', '1.03': 'Bankruptcy', '1.05': 'Cyber incident',
  '2.01': 'Deal completed', '2.02': 'Earnings results', '2.03': 'New debt', '2.04': 'Debt trigger event', '2.05': 'Restructuring costs', '2.06': 'Write-down',
  '3.01': 'Delisting notice', '3.02': 'Unregistered share sale', '3.03': 'Holder rights changed',
  '4.01': 'Auditor change', '4.02': 'Past financials unreliable',
  '5.01': 'Change of control', '5.02': 'Officer or director change', '5.03': 'Bylaws or fiscal year change', '5.07': 'Shareholder vote results',
  '7.01': 'Disclosure (Reg FD)', '8.01': 'Other news',
};
const OFFERING = [
  [/^424B[134578]$/, 'Offering prospectus'], [/^(S|F)-1(MEF)?$/, 'Registration to sell (IPO or follow-on)'], [/^(S|F)-3(ASR|MEF)?$/, 'Shelf registration (can sell later)'],
  [/^S-11$/, 'Registration to sell (real estate)'], [/^EFFECT$/, 'Registration now effective'], [/^253G2$/, 'Small offering prospectus (Reg A)'],
];
// Never useful to a day trader and most of the list's volume: fund paperwork, bank structured notes, asset-backed deals, private placements.
const NOISE = /^(13F-|485|497|ABS-|N-|424B2$|FWP$|D$|40-17|24F-2|NPORT|SD$|X-17A|MA-|TA-|CFPORTAL|C$|C-|1-[AKSUZ]|ATS-|REVOKED|SEC STAFF|UPLOAD|CORRESP|13FCONP)/;
/** Forms that are paperwork to a day trader, in plain words (quiet, shown for Kevin's own stocks only). */
const OTHER_WORDS = { CERT: 'Exchange approved a listing', '8-A12B': 'Registering a security on an exchange', '8-A12G': 'Registering a security', 'DEF 14A': 'Proxy statement', DEFA14A: 'Extra proxy material', DEFM14A: 'Merger proxy statement', 'PRE 14A': 'Draft proxy statement', 'S-8': 'Shares registered for employee plans', ARS: 'Annual report to shareholders', '11-K': 'Employee plan annual report' };
export const KIND_WORD = { offering: 'Offering', news: 'News', holder: 'Big holder', insider: 'Insider', report: 'Report', other: 'Other' };
/**
 * What a filing is, from its form and its 8-K items alone (the document is never opened).
 * kind: offering | news | holder | insider | report | other. alert: worth a sound on one of Kevin's own stocks.
 * A prospectus does not say on its face whether it sells shares or debt; the label says "offering", not "share sale".
 */
export function classifyFiling(form, items = []) {
  const amended = /\/A$/.test(form), base = form.replace(/\/A$/, ''), tag = l => l + (amended ? ' (amended)' : '');
  if (NOISE.test(base)) return { kind: 'other', label: tag(form), alert: false, noise: true };
  for (const [re, label] of OFFERING) if (re.test(base)) return { kind: 'offering', label: tag(label), alert: true };
  if (base === '8-K' || base === '8-K12B' || base === '8-K12G3') {
    const real = items.filter(i => i.n !== '9.01'), words = real.map(i => ITEM_WORDS[i.n] || 'Item ' + i.n);
    return { kind: real.some(i => i.n === '3.02') ? 'offering' : 'news', label: tag(words.length ? words.join(' + ') : 'Company news (8-K)'), alert: true };
  }
  if (base === '6-K') return { kind: 'news', label: tag('Foreign company report (6-K)'), alert: true };
  if (/^NT /.test(base)) return { kind: 'news', label: tag('Late report notice (' + base + ')'), alert: true };
  if (/^25(-NSE)?$/.test(base)) return { kind: 'news', label: tag('Delisting notice (Form 25)'), alert: true };
  if (/^15-/.test(base)) return { kind: 'news', label: tag('Ending SEC registration (Form 15)'), alert: true };
  if (base === 'SCHEDULE 13D') return { kind: 'holder', label: tag('Big holder, active (13D)'), alert: true };
  if (base === 'SCHEDULE 13G') return { kind: 'holder', label: tag('Big holder, passive (13G)'), alert: false };
  if (/^[345]$/.test(base)) return { kind: 'insider', label: tag('Insider ' + (base === '3' ? 'first report' : 'trade') + ' (Form ' + base + ')'), alert: false };
  if (base === '144') return { kind: 'insider', label: tag('Insider plans to sell (144)'), alert: false };
  if (/^(10-Q|10-K|20-F|40-F|10-KT|10-QT)$/.test(base)) return { kind: 'report', label: tag({ '10-Q': 'Quarterly report', '10-K': 'Annual report' }[base] || 'Periodic report (' + base + ')'), alert: false };
  return { kind: 'other', label: tag(OTHER_WORDS[base] ? OTHER_WORDS[base] + ' (' + base + ')' : form), alert: false };
}

/** The SEC's ticker table ({ n: { cik_str, ticker } }) as two look-ups. A company's first ticker is its main one. */
export function tickerMaps(table) {
  const byCik = new Map(), byTicker = new Map();
  for (const r of Object.values(table || {})) {
    const cik = Number(r?.cik_str), t = String(r?.ticker || '').toUpperCase(); if (!cik || !t) continue;
    if (!byCik.has(cik)) byCik.set(cik, []); byCik.get(cik).push(t); if (!byTicker.has(t)) byTicker.set(t, cik);
  }
  return { byCik, byTicker };
}
const filingLink = (cik, accession) => `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, '')}/${accession}-index.htm`;
/** One company's history (data.sec.gov submissions) as filings no older than `since`. Its item numbers come without headings. */
export function parseSubmissions(json, since = 0) {
  const r = json?.filings?.recent, cik = Number(json?.cik), out = []; if (!r || !cik) return out;
  for (let i = 0; i < (r.accessionNumber || []).length; i++) {
    const at = Date.parse(r.acceptanceDateTime?.[i] || ''); if (!Number.isFinite(at) || at < since) continue;
    const items = String(r.items?.[i] || '').split(',').map(s => s.trim()).filter(Boolean).map(n => ({ n, text: ITEM_WORDS[n] || '' }));
    out.push({ accession: r.accessionNumber[i], form: String(r.form[i]), at, link: filingLink(cik, r.accessionNumber[i]), items, parties: [{ name: String(json.name || ''), cik, role: 'Filer' }] });
  }
  return out;
}

// ---- Halts ---------------------------------------------------------------------------------------------------------

/** Nasdaq's reason codes in plain words (its Trade Halt Codes page, read 2026-11-13). An unknown code is shown as it came. */
export const HALT_CODES = {
  LUDP: ['volatility', 'Volatility pause'], LUDS: ['volatility', 'Volatility pause (straddle)'], M: ['volatility', 'Volatility pause'], T5: ['volatility', 'Volatility pause'],
  T1: ['news', 'News pending'], T2: ['news', 'News released'], T12: ['news', 'Exchange is waiting for information from the company'], T3: ['news', 'News out, reopening'], C3: ['news', 'No news coming, reopening'],
  H4: ['regulatory', 'Listing requirements not met'], H9: ['regulatory', 'Required filings not current'], H10: ['regulatory', 'SEC trading suspension'], H11: ['regulatory', 'Regulatory concern'],
  T6: ['regulatory', 'Extraordinary market activity'], T8: ['regulatory', 'Fund halt'], D: ['regulatory', 'Removed from listing'], O1: ['regulatory', 'Operations halt'], M1: ['regulatory', 'Corporate action'], M2: ['regulatory', 'Quotation not available'],
  IPO1: ['ipo', 'IPO not trading yet'], IPOQ: ['ipo', 'IPO open for quotes'], IPOE: ['ipo', 'IPO opening extended'], R1: ['ipo', 'New issue available'], R2: ['ipo', 'Issue available'],
  MWC1: ['market', 'Market-wide circuit breaker, level 1'], MWC2: ['market', 'Market-wide circuit breaker, level 2'], MWC3: ['market', 'Market-wide circuit breaker, level 3'], MWC0: ['market', 'Market-wide circuit breaker, carried over'], MWCQ: ['market', 'Market-wide circuit breaker ending'],
  T7: ['news', 'Quotes back, trading still paused'], R4: ['regulatory', 'Listing issue resolved'], R9: ['regulatory', 'Filings now current'], C4: ['regulatory', 'Listing halt ended'], C9: ['regulatory', 'Listing halt ended'], C11: ['regulatory', 'Halt ended by another regulator'],
};
const RESUMPTION_CODES = new Set(['T3', 'C3', 'T7', 'R4', 'R9', 'C4', 'C9', 'C11', 'MWCQ']);
const NYSE_WORDS = { 'luld pause': 'volatility', 'news pending': 'news', 'news dissemination': 'news', 'regulatory concern': 'regulatory' };
export function haltReason(code, words = '') {
  const known = HALT_CODES[code]; if (known) return { kind: known[0], reason: known[1] };
  if (words) return { kind: NYSE_WORDS[words.toLowerCase()] || 'other', reason: words.toLowerCase() === 'luld pause' ? 'Volatility pause' : words };
  return { kind: 'other', reason: code ? 'Halt (code ' + code + ')' : 'Halt (no reason given)' };
}
const clock = (date, time) => { // New York date (11/13/2026 or 2026-11-13) and time (13:39:15.643) as a moment
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date) || null, iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date), t = /^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(time);
  if (!t || (!d && !iso)) return null;
  const [y, m, day] = d ? [+d[3], +d[1], +d[2]] : [+iso[1], +iso[2], +iso[3]];
  return nyToMs(y, m, day, +t[1], +t[2], +t[3], t[4] ? +t[4].padEnd(3, '0') : 0);
};
/**
 * Merge rows that are one halt (same stock, same halt second): Nasdaq lists a news halt and its reopening as two rows.
 * The reason is the halt's own; the reopening times are whichever row has them.
 */
function mergeHalts(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = r.symbol + '|' + Math.floor(r.haltAt / 1000), cur = by.get(key);
    if (!cur) { by.set(key, { ...r, key }); continue; }
    const keep = RESUMPTION_CODES.has(cur.code) && !RESUMPTION_CODES.has(r.code) ? r : cur; // the halt's own reason
    by.set(key, { ...keep, key, haltAt: Math.max(cur.haltAt, r.haltAt), resumeQuoteAt: cur.resumeQuoteAt ?? r.resumeQuoteAt, resumeTradeAt: cur.resumeTradeAt ?? r.resumeTradeAt, reopening: cur.reopening || r.reopening });
  }
  return [...by.values()].sort((a, b) => b.haltAt - a.haltAt);
}
/** Nasdaq Trader's halt list (RSS with ndaq: fields), newest first. */
export function parseNasdaqHalts(xml) {
  const rows = [];
  for (const it of String(xml || '').split('<item>').slice(1)) {
    const g = n => clean((it.match(new RegExp('<ndaq:' + n + '>([^<]*)</ndaq:' + n + '>')) || [])[1]);
    const symbol = g('IssueSymbol'), haltAt = clock(g('HaltDate'), g('HaltTime')), code = g('ReasonCode'); if (!symbol || haltAt == null) continue;
    const rd = g('ResumptionDate') || g('HaltDate');
    rows.push({ symbol, name: g('IssueName'), market: g('Market'), code, ...haltReason(code), haltAt, resumeQuoteAt: clock(rd, g('ResumptionQuoteTime')), resumeTradeAt: clock(rd, g('ResumptionTradeTime')), reopening: RESUMPTION_CODES.has(code), source: 'nasdaq' });
  }
  return mergeHalts(rows);
}
function csvLine(line) { // commas inside "quotes" stay in the field; "" is one quote
  const out = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (quoted) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; } else if (c === '"') quoted = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out;
}
/** NYSE's halt file (CSV: Halt Date,Halt Time,Symbol,Name,Exchange,Reason,Resume Date,NYSE Resume Time), newest first. */
export function parseNyseHalts(csv) {
  const lines = String(csv || '').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim()); if (!/^Halt Date,Halt Time,Symbol/i.test(lines[0] || '')) return null;
  const rows = [];
  for (const l of lines.slice(1)) {
    const [date, time, symbol, name, market, words, rdate, rtime] = csvLine(l).map(s => s.replace(/^"+|"+$/g, '').trim()), haltAt = clock(date, time); if (!symbol || haltAt == null) continue;
    rows.push({ symbol, name, market, code: '', ...haltReason('', words), haltAt, resumeQuoteAt: null, resumeTradeAt: clock(rdate || date, rtime || ''), reopening: false, source: 'nyse' });
  }
  return mergeHalts(rows);
}
const PAUSE = 5 * 60e3;
/**
 * What a halt row says at `now`. A volatility pause lasts 5 minutes and is extended 5 minutes at a time when the stock
 * cannot reopen in range; one whose reopening would fall after 3:50 PM New York time goes to the 4:00 PM closing auction.
 *   halted   still halted (no reopening time, or it is still ahead)
 *   expect   the time to show for a reopening: the list's own time, else the next 5-minute mark of a volatility pause
 *   exact    whether `expect` is the list's own time
 */
export function haltView(row, now) {
  const halted = row.resumeTradeAt == null || row.resumeTradeAt > now;
  if (row.resumeTradeAt != null) return { halted, expect: row.resumeTradeAt, exact: true, toClose: false };
  if (row.kind !== 'volatility') return { halted, expect: null, exact: false, toClose: false };
  const steps = Math.max(1, Math.ceil((now - row.haltAt) / PAUSE)), expect = row.haltAt + steps * PAUSE, p = nyParts(row.haltAt), cut = nyToMs(p.y, p.m, p.d, 15, 50), close = nyToMs(p.y, p.m, p.d, 16);
  if (row.haltAt < close && expect > cut) return { halted, expect: close, exact: false, toClose: true };
  return { halted, expect, exact: false, toClose: false, extended: steps - 1 };
}

// ---- Shared ----------------------------------------------------------------------------------------------------------

/** How late a source showed its items: count, median, the slowest tenth and the worst, in seconds. */
export function delayStats(ms) {
  const v = ms.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return { n: 0, median: null, p90: null, max: null };
  const at = q => Math.round(v[Math.min(v.length - 1, Math.floor(q * v.length))] / 1000);
  return { n: v.length, median: at(0.5), p90: at(0.9), max: Math.round(v.at(-1) / 1000) };
}
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
/** The saved settings: the SEC contact address, Kevin's extra tickers and the optional headline feeds he has switched on. */
export function normaliseCatalystSettings(s) {
  const contact = typeof s?.contact === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s.contact.trim()) ? s.contact.trim() : '';
  const symbols = [...new Set((Array.isArray(s?.symbols) ? s.symbols : []).map(x => String(x).trim().toUpperCase()).filter(x => TICKER.test(x)))].slice(0, 60);
  const newsOn = [...new Set((Array.isArray(s?.newsOn) ? s.newsOn : []).map(String).filter(x => /^[a-z]{2,20}$/.test(x)))].slice(0, 12); // optional headline feeds switched on (src/core/news.mjs)
  const warn = s?.calendarWarn == null || s.calendarWarn === '' ? NaN : Number(s.calendarWarn), calendarWarn = Number.isFinite(warn) ? Math.min(60, Math.max(0, Math.round(warn))) : 5; // minutes of warning before a high-importance release; 0 = none
  return { contact, symbols, newsOn, calendarWarn };
}
/** The settings a window may see: everything but the contact address itself. */
export const publicCatalystSettings = cfg => ({ symbols: cfg.symbols, contactSet: Boolean(cfg.contact), newsOn: cfg.newsOn, calendarWarn: cfg.calendarWarn });
/** Tickers typed in a box: any mix of spaces, commas and lines. */
export const tickersFromText = text => normaliseCatalystSettings({ symbols: String(text || '').split(/[\s,;]+/) }).symbols;
/** The stock tickers among the desk's instruments ("schwab|US:NVDA"). */
export function deskStocks(instruments) {
  return [...new Set((instruments || []).map(e => /\|US:([A-Z][A-Z0-9.\-]*)$/.exec(String(e?.id || ''))?.[1]).filter(Boolean))];
}

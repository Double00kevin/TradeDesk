// Filings and Halts panels: the rules (src/core/catalysts.mjs) and the reader (server/desk/catalysts.mjs), against the real
// replies saved on 2026-11-13 at 1:18 PM CT (tests/fixtures/catalysts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyFiling, delayStats, deskStocks, groupFilings, haltReason, haltView, normaliseCatalystSettings, nyToMs, parseNasdaqHalts, parseNyseHalts, parseSecCurrent, parseSubmissions, secOpen, subjectsOf, tickerMaps, tickersFromText } from '../src/core/catalysts.mjs';
import { CatalystReader, NASDAQ_HALTS, NYSE_HALTS, SEC_CURRENT, SEC_SUBMISSIONS, SEC_TICKERS } from '../server/desk/catalysts.mjs';

const fx = (name, enc = 'utf8') => readFileSync(new URL('./fixtures/catalysts/' + name, import.meta.url), enc);
const ATOM = fx('sec-current.atom', 'latin1'), ATOM2 = fx('sec-current-p2.atom', 'latin1'), TICKERS = fx('sec-tickers.json'), SUB = fx('sec-sub-fact.json'), HALTS = fx('nasdaq-halts.xml'), NYSE = fx('nyse-halts.sample');
const SAMPLED = Date.parse('2026-11-13T19:18:40Z'); // when the samples were taken (2:18:40 PM New York)

test('New York clock times become moments, in winter and summer; the SEC publishes 6 AM to 10 PM on weekdays', () => {
  assert.equal(nyToMs(2026, 11, 13, 13, 39, 15, 643), Date.parse('2026-11-13T18:39:15.643Z'));
  assert.equal(nyToMs(2026, 7, 1, 9, 30), Date.parse('2026-07-01T13:30:00Z'));
  assert.equal(secOpen(SAMPLED), true);
  assert.equal(secOpen(Date.parse('2026-11-13T10:59:59Z')), false, '5:59 AM'); assert.equal(secOpen(Date.parse('2026-11-13T11:00:00Z')), true, '6:00 AM');
  assert.equal(secOpen(Date.parse('2026-11-14T03:00:00Z')), false, '10:00 PM Friday'); assert.equal(secOpen(Date.parse('2026-11-14T17:00:00Z')), false, 'Saturday');
});

test('the SEC list: form, company, acceptance time and 8-K items, one filing from its several rows', () => {
  const rows = parseSecCurrent(ATOM), filings = groupFilings([...rows, ...parseSecCurrent(ATOM2)]);
  assert.equal(rows.length, 100);
  assert.deepEqual({ ...rows[0], link: '' }, { accession: '0001193125-26-460234', form: '13F-HR', at: Date.parse('2026-11-13T14:18:02-05:00'), name: 'Rovida Investment Management Ltd', cik: 2053064, role: 'Filer', items: [], link: '' });
  assert.equal(rows[0].link, 'https://www.sec.gov/Archives/edgar/data/2053064/000119312526460234/0001193125-26-460234-index.htm');
  const form4 = filings.find(f => f.accession === '0001193125-26-460232');
  assert.deepEqual(form4.parties.map(p => p.role).sort(), ['Issuer', 'Reporting']); assert.deepEqual(subjectsOf(form4.parties).map(p => p.name), ['TTM TECHNOLOGIES INC']);
  const k8 = filings.find(f => f.accession === '0001213900-26-119503');
  assert.deepEqual(k8.items, [{ n: '8.01', text: 'Other Events' }, { n: '9.01', text: 'Financial Statements and Exhibits' }]); assert.equal(k8.at, Date.parse('2026-11-13T19:06:28Z'));
  const d13 = filings.find(f => f.accession === '0000921895-26-003078');
  assert.equal(d13.form, 'SCHEDULE 13D/A'); assert.deepEqual(subjectsOf(d13.parties).map(p => p.name), ['T1 Energy Inc.']);
  assert.deepEqual(parseSecCurrent('not a feed'), []);
});

test('what a filing is, from its form and items alone', () => {
  const c = (form, items = []) => { const x = classifyFiling(form, items.map(n => ({ n, text: '' }))); return [x.kind, x.label, x.alert]; };
  assert.deepEqual(c('424B5'), ['offering', 'Offering prospectus', true]); assert.deepEqual(c('424B4'), ['offering', 'Offering prospectus', true]);
  assert.equal(classifyFiling('424B2').noise, true, 'bank structured notes are left out'); assert.equal(classifyFiling('13F-HR').noise, true); assert.equal(classifyFiling('485BPOS').noise, true); assert.equal(classifyFiling('D').noise, true);
  assert.deepEqual(c('S-3'), ['offering', 'Shelf registration (can sell later)', true]); assert.deepEqual(c('S-1/A'), ['offering', 'Registration to sell (IPO or follow-on) (amended)', true]);
  assert.deepEqual(c('EFFECT'), ['offering', 'Registration now effective', true]);
  assert.deepEqual(c('8-K', ['2.02', '9.01']), ['news', 'Earnings results', true]); assert.deepEqual(c('8-K', ['1.01', '3.02', '9.01']), ['offering', 'Material agreement + Unregistered share sale', true]);
  assert.deepEqual(c('8-K', []), ['news', 'Company news (8-K)', true]); assert.deepEqual(c('8-K', ['6.99']), ['news', 'Item 6.99', true]);
  assert.deepEqual(c('SCHEDULE 13D/A'), ['holder', 'Big holder, active (13D) (amended)', true]); assert.deepEqual(c('SCHEDULE 13G'), ['holder', 'Big holder, passive (13G)', false]);
  assert.deepEqual(c('SC 13D'), ['other', 'SC 13D', false], 'the old name is not used any more');
  assert.deepEqual(c('4'), ['insider', 'Insider trade (Form 4)', false]); assert.deepEqual(c('144'), ['insider', 'Insider plans to sell (144)', false]);
  assert.deepEqual(c('10-Q'), ['report', 'Quarterly report', false]); assert.deepEqual(c('NT 10-K'), ['news', 'Late report notice (NT 10-K)', true]); assert.deepEqual(c('DEFA14A'), ['other', 'Extra proxy material (DEFA14A)', false]); assert.deepEqual(c('CERT'), ['other', 'Exchange approved a listing (CERT)', false]); assert.deepEqual(c('8-A12B/A'), ['other', 'Registering a security on an exchange (8-A12B) (amended)', false]); assert.deepEqual(c('XYZ-1'), ['other', 'XYZ-1', false]);
});

test('tickers come from the SEC table; a company history gives the same acceptance time as the list (its times are UTC)', () => {
  const maps = tickerMaps(JSON.parse(TICKERS));
  assert.deepEqual(maps.byCik.get(1045810), ['NVDA']); assert.equal(maps.byTicker.get('FACT'), 2028935); assert.equal(maps.byCik.get(1), undefined);
  const hist = parseSubmissions(JSON.parse(SUB), Date.parse('2026-11-13T00:00:00Z'));
  assert.deepEqual(hist.map(f => f.form), ['DEFA14A', '8-K']);
  assert.equal(hist[1].at, Date.parse('2026-11-13T14:06:28-05:00')); assert.deepEqual(hist[1].items, [{ n: '8.01', text: 'Other news' }, { n: '9.01', text: '' }]);
  assert.equal(hist[1].link, 'https://www.sec.gov/Archives/edgar/data/2028935/000121390026119503/0001213900-26-119503-index.htm');
  assert.deepEqual(parseSubmissions({}), []);
});

test('the halt lists: Nasdaq and NYSE carry the same 63 halts; reasons in plain words', () => {
  const n = parseNasdaqHalts(HALTS), y = parseNyseHalts(NYSE);
  assert.equal(n.length, 63); assert.equal(y.length, 63);
  const maci = n.find(r => r.symbol === 'MACI');
  assert.deepEqual({ ...maci, name: '' }, { symbol: 'MACI', name: '', market: 'NASDAQ', code: 'LUDP', kind: 'volatility', reason: 'Volatility pause', haltAt: Date.parse('2026-11-13T18:39:15.643Z'), resumeQuoteAt: Date.parse('2026-11-13T18:39:15Z'), resumeTradeAt: Date.parse('2026-11-13T18:49:15Z'), reopening: false, source: 'nasdaq', key: 'MACI|' + Date.parse('2026-11-13T18:39:15Z') / 1000 });
  assert.equal(y.find(r => r.symbol === 'MACI').resumeTradeAt, maci.resumeTradeAt); assert.equal(y.find(r => r.symbol === 'MACI').kind, 'volatility');
  assert.equal(n[0].haltAt >= n[1].haltAt, true, 'newest first');
  assert.equal(n.find(r => r.symbol === 'GNS').kind, 'regulatory'); assert.equal(n.find(r => r.symbol === 'GNS').resumeTradeAt, null);
  assert.equal(y.find(r => r.symbol === 'PMCB').name, 'PharmaCyte Biotech, Inc. Common Stock', 'a quoted name with a comma');
  assert.deepEqual(haltReason('T1'), { kind: 'news', reason: 'News pending' }); assert.deepEqual(haltReason('ZZ9'), { kind: 'other', reason: 'Halt (code ZZ9)' }); assert.deepEqual(haltReason('', 'LULD Pause'), { kind: 'volatility', reason: 'Volatility pause' });
  assert.equal(parseNyseHalts('<html>not the file</html>'), null); assert.deepEqual(parseNasdaqHalts(''), []);
});

test('a news halt and its reopening row are one halt, with the halt\'s own reason', () => {
  const item = (code, quote, trade) => `<item><ndaq:HaltDate>11/13/2026</ndaq:HaltDate><ndaq:HaltTime>08:55:00</ndaq:HaltTime><ndaq:IssueSymbol>GRDX</ndaq:IssueSymbol><ndaq:IssueName>GridAI</ndaq:IssueName><ndaq:Market>NASDAQ</ndaq:Market><ndaq:ReasonCode>${code}</ndaq:ReasonCode><ndaq:ResumptionDate>${quote ? '11/13/2026' : ''}</ndaq:ResumptionDate><ndaq:ResumptionQuoteTime>${quote}</ndaq:ResumptionQuoteTime><ndaq:ResumptionTradeTime>${trade}</ndaq:ResumptionTradeTime></item>`;
  const [one, ...rest] = parseNasdaqHalts(item('T3', '09:45:00', '09:50:00') + item('T1', '', ''));
  assert.equal(rest.length, 0); assert.equal(one.code, 'T1'); assert.equal(one.reason, 'News pending'); assert.equal(one.reopening, true); assert.equal(one.resumeTradeAt, nyToMs(2026, 11, 13, 9, 50));
});

test('when a halt reopens: the list\'s time when given, else the next 5-minute mark of a volatility pause', () => {
  const at = (h, m, s = 0) => nyToMs(2026, 11, 13, h, m, s), pause = { kind: 'volatility', haltAt: at(10, 0), resumeTradeAt: null };
  assert.deepEqual(haltView(pause, at(10, 2)), { halted: true, expect: at(10, 5), exact: false, toClose: false, extended: 0 });
  assert.deepEqual(haltView(pause, at(10, 7)), { halted: true, expect: at(10, 10), exact: false, toClose: false, extended: 1 }, 'not reopened at 5 minutes: extended once');
  assert.deepEqual(haltView({ ...pause, resumeTradeAt: at(10, 5) }, at(10, 2)), { halted: true, expect: at(10, 5), exact: true, toClose: false });
  assert.equal(haltView({ ...pause, resumeTradeAt: at(10, 5) }, at(10, 6)).halted, false);
  assert.deepEqual(haltView({ kind: 'volatility', haltAt: at(15, 46), resumeTradeAt: null }, at(15, 47)), { halted: true, expect: at(16, 0), exact: false, toClose: true }, 'would reopen after 3:50 PM: the closing auction instead');
  assert.equal(haltView({ kind: 'volatility', haltAt: at(15, 44), resumeTradeAt: null }, at(15, 45)).toClose, false);
  assert.deepEqual(haltView({ kind: 'news', haltAt: at(8, 55), resumeTradeAt: null }, at(9, 0)), { halted: true, expect: null, exact: false, toClose: false }, 'a news halt has no time until the list gives one');
  const rows = parseNasdaqHalts(HALTS); assert.equal(rows.filter(r => haltView(r, SAMPLED).halted).length, 14, 'the sample: 10 waiting for information and 4 regulatory');
});

test('settings, the desk\'s own stocks and the delay figures', () => {
  assert.deepEqual(normaliseCatalystSettings({ contact: ' desk@example.com ', symbols: ['nvda', 'NVDA', 'brk.b', '$bad', '', 'TOOLONGTICKER'] }), { contact: 'desk@example.com', symbols: ['NVDA', 'BRK.B'], newsOn: [], calendarWarn: 5 });
  assert.deepEqual(normaliseCatalystSettings({ contact: 'not an address', newsOn: ['benzinga', 'benzinga', 'Bad One', 7] }), { contact: '', symbols: [], newsOn: ['benzinga'], calendarWarn: 5 }); assert.deepEqual(normaliseCatalystSettings(undefined), { contact: '', symbols: [], newsOn: [], calendarWarn: 5 });
  assert.deepEqual([0, 12.4, 999, -3, 'x', ''].map(v => normaliseCatalystSettings({ calendarWarn: v }).calendarWarn), [0, 12, 60, 0, 5, 5]);
  assert.deepEqual(tickersFromText('nvda, tsla\nPLTR  ; amd'), ['NVDA', 'TSLA', 'PLTR', 'AMD']);
  assert.deepEqual(deskStocks([{ id: 'rithmic|CME:ESZ6' }, { id: 'schwab|US:NVDA' }, { id: 'schwab|US:SPY' }, { id: 'schwab|US:NVDA' }, {}]), ['NVDA', 'SPY']);
  assert.deepEqual(delayStats([]), { n: 0, median: null, p90: null, max: null }); assert.deepEqual(delayStats([30e3, 10e3, 20e3, 200e3]), { n: 4, median: 30, p90: 200, max: 200 });
});

// ---- The reader, with the network replaced by the saved replies -----------------------------------------------------
function world({ contact = 'desk@example.com', symbols = [], instruments = [], routes = {} } = {}) {
  const calls = [], clock = { now: SAMPLED }, logs = [], flags = {};
  const table = { [SEC_TICKERS]: TICKERS, [SEC_CURRENT]: ATOM, [SEC_CURRENT + '&start=100']: ATOM2, [NASDAQ_HALTS]: HALTS, [NYSE_HALTS]: NYSE, [SEC_SUBMISSIONS(2028935)]: SUB, ...routes };
  const fetch = async (url, opts) => {
    calls.push({ url, agent: opts.headers['user-agent'] }); const body = typeof table[url] === 'function' ? table[url]() : table[url];
    if (typeof body === 'number') return { ok: false, status: body }; if (body == null) return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) };
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(body, url.includes('getcurrent') ? 'latin1' : 'utf8') };
  };
  const settings = { contact, symbols };
  const reader = new CatalystReader({ settings: () => settings, instruments: () => instruments, schwabStatus: () => flags, fetch, now: () => clock.now, log: t => logs.push(t), pageGapMs: 0 });
  return { reader, calls, clock, logs, flags, settings, table };
}

test('without a contact address the SEC is never asked; the halt list still is', async () => {
  const w = world({ contact: '' });
  await w.reader.readSec(w.clock.now); await w.reader.readHalts(w.clock.now); await w.reader.readHistory(w.clock.now);
  assert.deepEqual(w.calls.map(c => c.url), [NASDAQ_HALTS]);
  const s = w.reader.snapshot(); assert.equal(s.filings.state, 'off'); assert.match(s.filings.note, /contact email/); assert.equal(s.halts.state, 'ok'); assert.equal(s.halts.rows.length, 63); assert.equal(s.settings.contactSet, false);
});

test('the SEC is told the contact address, the exchanges are not, and the snapshot never carries it', async () => {
  const w = world({ instruments: [{ id: 'schwab|US:FACT' }], symbols: ['TE'] });
  await w.reader.readSec(w.clock.now); await w.reader.readHalts(w.clock.now);
  assert.equal(w.calls[0].url, SEC_TICKERS); assert.equal(w.calls.filter(c => c.url.startsWith(SEC_CURRENT)).length, 3, 'two pages of filings, then an empty third');
  for (const c of w.calls) assert.equal(c.agent, c.url.includes('sec.gov') ? 'TradeDesk personal desk desk@example.com' : 'TradeDesk personal desk');
  const s = w.reader.snapshot();
  assert.equal(JSON.stringify(s).includes('desk@example.com'), false); assert.equal(s.settings.contactSet, true); assert.deepEqual(s.mine, ['FACT', 'TE']);
  assert.equal(s.filings.state, 'ok'); assert.equal(s.filings.total, 141);
  assert.deepEqual(s.filings.mine.map(r => [r.tickers[0], r.form, r.kind, r.label, r.alert, r.live]), [['TE', 'SCHEDULE 13D/A', 'holder', 'Big holder, active (13D) (amended)', true, false], ['FACT', 'DEFA14A', 'other', 'Extra proxy material (DEFA14A)', false, false], ['FACT', '8-K', 'news', 'Other news', true, false]]);
  assert.equal(s.filings.mine[0].by, 'Encompass Capital Advisors LLC', 'who filed about the company');
  assert.deepEqual(s.filings.offerings.map(r => [r.form, r.tickers[0] ?? null]), [['424B4', 'JEM'], ['424B3', 'NRUC'], ['253G2', null]]);
  assert.equal(s.filings.delay.n, 0, 'filings already on the list when the desk looked are not timed');
});

test('a filing that appears later is new: timed against its acceptance, and one request is enough', async () => {
  const w = world({ symbols: ['ZZZT'] });
  await w.reader.readSec(w.clock.now); const before = w.calls.length;
  const fresh = `<entry>\n<title>8-K - Test Co (0009999999) (Filer)</title>\n<link rel="alternate" type="text/html" href="https://www.sec.gov/Archives/edgar/data/9999999/x-index.htm"/>\n<summary type="html">\n &lt;b&gt;Filed:&lt;/b&gt; 2026-11-13\n&lt;br&gt;Item 2.02: Results of Operations and Financial Condition\n</summary>\n<updated>2026-11-13T14:19:00-05:00</updated>\n<category scheme="https://www.sec.gov/" label="form type" term="8-K"/>\n<id>urn:tag:sec.gov,2008:accession-number=0009999999-26-000001</id>\n</entry>\n`;
  w.table[SEC_CURRENT] = ATOM.replace('<entry>', fresh + '<entry>'); w.table[SEC_TICKERS] = JSON.stringify({ 0: { cik_str: 9999999, ticker: 'ZZZT', title: 'Test Co' } });
  w.reader.mapsAt = 0; w.clock.now = Date.parse('2026-11-13T19:19:40Z'); await w.reader.readSec(w.clock.now);
  assert.equal(w.calls.length - before, 2, 'the ticker table again (made stale here) and one page');
  const s = w.reader.snapshot(), row = s.filings.mine[0];
  assert.deepEqual([row.tickers[0], row.label, row.live, row.seen - row.at], ['ZZZT', 'Earnings results', true, 40e3]); assert.deepEqual(s.filings.delay, { n: 1, median: 40, p90: 40, max: 40 });
});

test('refused by the SEC: left alone for 10 minutes, and the panel is told', async () => {
  const w = world({ routes: { [SEC_CURRENT]: 403 } });
  await w.reader.readSec(w.clock.now); const n = w.calls.length;
  assert.equal(w.reader.snapshot().filings.state, 'blocked'); assert.equal(w.reader.sec.tryAt, w.clock.now + 10 * 60e3);
  w.clock.now += 5 * 60e3; await w.reader.readSec(w.clock.now); await w.reader.readHistory(w.clock.now); assert.equal(w.calls.length, n, 'nothing asked while blocked');
  const down = world({ routes: { [SEC_CURRENT]: 500 } }); await down.reader.readSec(down.clock.now);
  assert.equal(down.reader.snapshot().filings.state, 'error'); assert.equal(down.reader.sec.tryAt, down.clock.now + 15e3);
});

test('outside the SEC\'s hours the list is read once, then left until it opens', async () => {
  const w = world(); w.clock.now = Date.parse('2026-11-14T17:00:00Z'); // Saturday
  await w.reader.readSec(w.clock.now); const n = w.calls.length; assert.equal(w.reader.snapshot().filings.state, 'closed'); assert.equal(w.reader.snapshot().filings.total, 141);
  w.clock.now += 60e3; await w.reader.readSec(w.clock.now); assert.equal(w.calls.length, n);
});

test('a stock of Kevin\'s gets its own filings of the last week, once', async () => {
  const w = world({ symbols: ['FACT', 'NOPE'] });
  await w.reader.readSec(w.clock.now); await w.reader.readHistory(w.clock.now); await w.reader.readHistory(w.clock.now); await w.reader.readHistory(w.clock.now);
  assert.equal(w.calls.filter(c => c.url === SEC_SUBMISSIONS(2028935)).length, 1);
  assert.deepEqual(w.reader.snapshot().filings.mine.map(r => r.form), ['DEFA14A', '8-K', '10-Q', 'SCHEDULE 13G/A', 'DEFA14A', '8-K']);
});

test('halts: NYSE\'s file only after Nasdaq has been silent 3 minutes; a new halt on a followed stock is timed and logged with Schwab\'s flag', async () => {
  const w = world({ symbols: ['MACI'] }); w.flags.MACI = 'Normal';
  w.table[NASDAQ_HALTS] = HALTS.replace(/<item>[\s\S]*?<\/item>/, ''); // the list before MACI's halt
  w.reader.noteFlags(w.clock.now); await w.reader.readHalts(w.clock.now); assert.equal(w.reader.snapshot().halts.rows.length, 62);
  w.table[NASDAQ_HALTS] = HALTS; w.flags.MACI = 'Halted'; w.clock.now = Date.parse('2026-11-13T18:40:05Z'); w.reader.noteFlags(w.clock.now);
  w.clock.now = Date.parse('2026-11-13T18:40:15.643Z'); await w.reader.readHalts(w.clock.now);
  let s = w.reader.snapshot(); const maci = s.halts.rows.find(r => r.symbol === 'MACI');
  assert.deepEqual([maci.mine, maci.schwab, maci.seen - maci.haltAt], [true, 'Halted', 60e3]); assert.deepEqual(s.halts.delay, { n: 1, median: 60, p90: 60, max: 60 });
  assert.ok(w.logs.includes('[catalysts] Schwab status MACI: Normal -> Halted')); assert.ok(w.logs.some(l => l.startsWith('[catalysts] halt MACI (Volatility pause) listed 60 s after it began; Schwab says Halted, changed 11 s ago')), w.logs.join('\n'));
  w.table[NASDAQ_HALTS] = 503; w.clock.now += 65e3; await w.reader.readHalts(w.clock.now);
  s = w.reader.snapshot(); assert.equal(s.halts.source, 'nasdaq', 'one miss: the last list stands'); assert.equal(w.calls.some(c => c.url === NYSE_HALTS), false);
  w.clock.now += 3 * 60e3; await w.reader.readHalts(w.clock.now);
  s = w.reader.snapshot(); assert.equal(s.halts.source, 'nyse'); assert.equal(s.halts.state, 'ok'); assert.match(s.halts.note, /NYSE's copy/); assert.equal(s.halts.delay.n, 1, 'the switch of list is not timed as new halts');
  w.table[NYSE_HALTS] = '<html>blocked</html>'; w.clock.now += 65e3; await w.reader.readHalts(w.clock.now);
  assert.equal(w.reader.snapshot().halts.state, 'error');
});

test('the reader runs only while a window watches, and sends each one the snapshot', async () => {
  const w = world(), sent = [], client = { send: m => sent.push(m) };
  const first = w.reader.add(client); assert.equal(first.filings.state, 'starting'); assert.ok(w.reader.timer);
  await new Promise(r => setTimeout(r, 50)); w.reader.publish();
  assert.equal(sent.at(-1).t, 'catalysts'); assert.equal(sent.at(-1).halts.rows.length, 63);
  w.reader.remove(client); assert.equal(w.reader.timer, null);
});

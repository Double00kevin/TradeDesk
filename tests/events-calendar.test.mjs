// Calendar panel: the rules (src/core/events-calendar.mjs) and the reader (server/desk/events-calendar.mjs), against the
// real replies saved on Saturday 2026-11-14 at 1:10 PM CT (tests/fixtures/events-calendar, cut to November and December).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CALENDAR_SOURCES, NASDAQ_EARNINGS, buildEvents, businessDays, dueWarnings, forexFactoryWeek, nextHigh, orderEarnings, parseBea, parseBls, parseFed, parseForexFactory, parseNasdaqEarnings, parseTreasury } from '../src/core/events-calendar.mjs';
import { CalendarReader } from '../server/desk/events-calendar.mjs';

const fx = name => readFileSync(new URL('./fixtures/events-calendar/' + name, import.meta.url), 'utf8');
const BODY = { ff: fx('ff.json'), bls: fx('bls.sample'), bea: fx('bea.json'), fed: fx('fed.json'), treasury: fx('treasury.json') }, EARN = fx('nasdaq-earnings.json');
const SAMPLED = Date.parse('2026-11-14T19:10:00Z'), DAY = 86400e3, ny = s => Date.parse(s + '-05:00'); // November and December 2026: New York is UTC − 5

test('Forex Factory: US events with importance, forecast and previous; its week runs Sunday to Sunday', () => {
  const ff = parseForexFactory(BODY.ff);
  assert.equal(ff.length, 38); assert.equal(ff.every((e, i) => !i || e.at >= ff[i - 1].at), true);
  assert.deepEqual(ff.find(e => e.title === 'CPI m/m'), { id: 'ff|' + ny('2026-11-10T08:30:00') + '|CPI m/m', at: ny('2026-11-10T08:30:00'), title: 'CPI m/m', importance: 'high', forecast: '0.3%', previous: '0.6%', source: 'ff' });
  assert.deepEqual(ff.filter(e => e.importance === 'high').map(e => e.title), ['Core CPI m/m', 'CPI m/m', 'Core PPI m/m', 'PPI m/m']); assert.equal(ff.find(e => e.title === 'Bank Holiday').importance, 'holiday');
  const week = forexFactoryWeek(BODY.ff); assert.equal(week.from, ny('2026-11-08T00:00:00')); assert.equal(week.to, ny('2026-11-15T02:00:00'));
  assert.equal(parseForexFactory('<html>Rate Limited</html>'), null, 'its "slow down" page arrives as a normal answer'); assert.equal(parseForexFactory('{"error":1}'), null); assert.equal(forexFactoryWeek('[]'), null);
});

test('the official schedules: release times in New York time, and which ones matter', () => {
  const bls = parseBls(BODY.bls), bea = parseBea(BODY.bea), fed = parseFed(BODY.fed), tr = parseTreasury(BODY.treasury), pick = (list, title, from) => list.find(e => e.title === title && e.at >= from);
  assert.deepEqual([pick(bls, 'Employment Situation', SAMPLED).at, pick(bls, 'Employment Situation', SAMPLED).importance], [ny('2026-12-04T08:30:00'), 'high']);
  assert.deepEqual([pick(bls, 'Consumer Price Index', SAMPLED).at, pick(bls, 'Producer Price Index', SAMPLED).importance, pick(bls, 'Real Earnings', SAMPLED).importance, pick(bls, 'County Employment and Wages', SAMPLED).importance], [ny('2026-12-10T08:30:00'), 'medium', 'low', 'low']);
  assert.deepEqual([pick(bea, 'Gross Domestic Product', SAMPLED).at, pick(bea, 'Personal Income and Outlays', SAMPLED).importance, pick(bea, 'U.S. International Trade in Goods and Services', 0).importance], [ny('2026-11-25T08:30:00'), 'high', 'medium']); assert.equal(parseBea('{"Some Satellite Account":{"release_dates":["2026-12-01T13:30:00+00:00"]}}')[0].importance, 'low');
  assert.deepEqual(fed.filter(e => e.importance !== 'low').map(e => [e.title, e.importance, e.at]), [['FOMC Minutes', 'medium', ny('2026-11-18T14:00:00')], ['Beige Book', 'medium', ny('2026-11-25T14:00:00')], ['FOMC Meeting', 'high', ny('2026-12-09T14:00:00')], ['FOMC Press Conference', 'high', ny('2026-12-09T14:30:00')], ['FOMC Minutes', 'medium', ny('2026-12-30T14:00:00')]]);
  assert.equal(fed.some(e => /^Holiday|G\.5|Opinion Survey/.test(e.title)), false, 'holidays and statistical releases are left out'); assert.equal(fed.find(e => /Vice Chair for Supervision/.test(e.title)).importance, 'low');
  assert.deepEqual(tr.slice(0, 5).map(e => [e.title, e.importance, e.at]), [['Treasury auction: 13-Week bill ($95 billion)', 'low', ny('2026-11-16T11:30:00')], ['Treasury auction: 26-Week bill ($82 billion)', 'low', ny('2026-11-16T11:30:00')], ['Treasury auction: 6-Week bill ($100 billion)', 'low', ny('2026-11-17T11:30:00')], ['Treasury auction: 17-Week bill', 'low', ny('2026-11-18T11:30:00')], ['Treasury auction: 20-Year bond ($16 billion)', 'medium', ny('2026-11-18T13:00:00')]]);
  for (const parse of [parseBls, parseBea, parseFed, parseTreasury]) assert.equal(parse('<html>Access Denied</html>'), null);
});

test('one list: Forex Factory inside its week, the official schedules outside it and whenever it is missing', () => {
  const official = [...parseBls(BODY.bls), ...parseBea(BODY.bea), ...parseFed(BODY.fed), ...parseTreasury(BODY.treasury)], ff = parseForexFactory(BODY.ff), ffWeek = forexFactoryWeek(BODY.ff);
  const all = buildEvents({ ff, ffWeek, official, from: ny('2026-11-09T00:00:00'), to: SAMPLED + 28 * DAY }), lastWeek = all.filter(e => e.at < ffWeek.to);
  assert.equal(lastWeek.every(e => e.source === 'ff'), true, 'no doubled CPI: the official row gives way'); assert.equal(all.filter(e => e.at >= ffWeek.to).every(e => e.source !== 'ff'), true);
  assert.deepEqual(all.filter(e => e.importance === 'high' && e.at > SAMPLED).map(e => e.title), ['Gross Domestic Product', 'Personal Income and Outlays', 'Employment Situation', 'FOMC Meeting', 'FOMC Press Conference', 'Consumer Price Index']);
  assert.deepEqual(buildEvents({ official, from: ny('2026-11-09T00:00:00'), to: ny('2026-11-14T00:00:00') }).filter(e => e.importance !== 'low').map(e => [e.title, e.source]), [['Consumer Price Index', 'bls'], ['Producer Price Index', 'bls']], 'without Forex Factory the official dates fill its week');
  assert.equal(nextHigh(all, SAMPLED).title, 'Gross Domestic Product'); assert.equal(nextHigh(all, SAMPLED + 60 * DAY), null);
});

test('the warning: only high-importance releases, only inside the minutes before', () => {
  const at = ny('2026-12-04T08:30:00'), events = [{ id: 'a', at, importance: 'high' }, { id: 'b', at, importance: 'medium' }], ids = (now, m) => dueWarnings(events, now, m).map(e => e.id);
  assert.deepEqual(ids(at - 5 * 60e3, 5), ['a']); assert.deepEqual(ids(at - 5 * 60e3 - 1, 5), []); assert.deepEqual(ids(at - 1, 5), ['a']); assert.deepEqual(ids(at, 5), [], 'not once it is out'); assert.deepEqual(ids(at - 60e3, 0), [], '0 = no warning');
});

test('earnings: the next trading days, Kevin\'s stocks first, then the mega-caps, then the biggest', () => {
  assert.deepEqual(businessDays(SAMPLED, 7), ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'], 'asked on a Saturday');
  assert.deepEqual(businessDays(ny('2026-11-17T09:00:00'), 2), ['2026-11-17', '2026-11-18']);
  const rows = parseNasdaqEarnings(EARN, '2026-11-17');
  assert.equal(rows.length, 14); assert.deepEqual(rows[0], { date: '2026-11-17', when: 'after', symbol: 'NVDA', name: 'NVIDIA Corporation', cap: 4005178900000, eps: '$2.49', ests: 13 });
  assert.deepEqual([rows[1].symbol, rows[1].when, rows[2].symbol, rows[2].when, rows[2].eps], ['HD', 'before', 'BHP', 'unknown', '']);
  assert.deepEqual(orderEarnings(rows, new Set(['JD']), new Set(['NVDA'])).slice(0, 3).map(r => [r.symbol, r.mine, r.mega]), [['JD', true, false], ['NVDA', false, true], ['HD', false, false]]);
  assert.equal(parseNasdaqEarnings('<html>blocked</html>', '2026-11-17'), null); assert.deepEqual(parseNasdaqEarnings('{"data":{"rows":null},"status":{"rCode":200}}', '2026-11-17'), [], 'a day with nobody reporting');
});

// ---- The reader, with the network replaced by the saved replies -----------------------------------------------------
function world({ contact = 'desk@example.com', symbols = [], routes = {} } = {}) {
  const calls = [], clock = { now: SAMPLED }, logs = [], table = { ...Object.fromEntries(CALENDAR_SOURCES.map(s => [s.url, BODY[s.id]])), ...routes };
  const fetch = async (url, opts) => { calls.push({ url, agent: opts.headers['user-agent'] }); const r = url.startsWith(NASDAQ_EARNINGS('')) && !(url in table) ? EARN : table[url]; return typeof r === 'number' ? { ok: false, status: r, text: async () => '' } : { ok: true, status: 200, text: async () => r }; };
  const reader = new CalendarReader({ settings: () => ({ contact, symbols }), instruments: () => [{ id: 'schwab|US:JD' }], megacaps: () => ['NVDA'], fetch, now: () => clock.now, log: t => logs.push(t) });
  const readAll = async () => { for (const s of CALENDAR_SOURCES) await reader.readSource(s, clock.now); };
  return { reader, calls, clock, logs, table, readAll, url: id => CALENDAR_SOURCES.find(s => s.id === id).url };
}

test('the reader: every source read, only the labour bureau told the contact address, and the snapshot never carries it', async () => {
  const w = world(); await w.readAll(); await w.reader.readEarnings('2026-11-17', w.clock.now); const s = w.reader.snapshot();
  for (const c of w.calls) assert.equal(c.agent, c.url.includes('bls.gov') ? 'TradeDesk personal desk desk@example.com' : 'TradeDesk personal desk');
  assert.equal(JSON.stringify(s).includes('desk@example.com'), false); assert.deepEqual(s.settings, { symbols: [], contactSet: true, newsOn: [], calendarWarn: 5 });
  assert.deepEqual(s.sources.map(x => [x.id, x.state]), [['ff', 'ok'], ['bls', 'ok'], ['bea', 'ok'], ['fed', 'ok'], ['treasury', 'ok'], ['nasdaq', 'ok']]);
  assert.equal(s.events[0].at >= SAMPLED - DAY, true, 'from yesterday'); assert.equal(s.events.at(-1).at < SAMPLED + 28 * DAY, true); assert.equal(nextHigh(s.events, SAMPLED).title, 'Gross Domestic Product');
  assert.deepEqual(s.forecastWeek, { from: ny('2026-11-08T00:00:00'), to: ny('2026-11-15T02:00:00') });
  assert.deepEqual(s.earnings.slice(0, 2).map(r => [r.symbol, r.mine, r.mega]), [['JD', true, false], ['NVDA', false, true]]); assert.equal(s.earningsDays.length, 7);
});

test('no contact address: the labour bureau is not asked, and the panel says why; the rest still work', async () => {
  const w = world({ contact: '' }); await w.readAll(); const s = w.reader.snapshot(), bls = s.sources.find(x => x.id === 'bls');
  assert.equal(w.calls.some(c => c.url.includes('bls.gov')), false); assert.equal(bls.state, 'off'); assert.match(bls.note, /contact email/);
  assert.equal(nextHigh(s.events, SAMPLED).title, 'Gross Domestic Product'); assert.equal(s.events.some(e => e.source === 'bls'), false);
});

test('Forex Factory\'s "slow down" page keeps the last good week and waits ten minutes; a refusal waits an hour', async () => {
  const w = world(); await w.readAll(); const ff = CALENDAR_SOURCES[0];
  w.table[w.url('ff')] = '<html><title>Rate Limited</title></html>'; w.clock.now += 3600e3; await w.reader.readSource(ff, w.clock.now);
  let s = w.reader.snapshot(), x = s.sources[0]; assert.equal(x.state, 'error'); assert.match(x.note, /slow down.*showing what it last sent/); assert.equal(w.reader.src.ff.tryAt, w.clock.now + 600e3); assert.equal(s.events.some(e => e.source === 'ff'), true);
  w.table[w.url('ff')] = 429; w.clock.now += 600e3; await w.reader.readSource(ff, w.clock.now);
  assert.equal(w.reader.snapshot().sources[0].state, 'blocked'); assert.equal(w.reader.src.ff.tryAt, w.clock.now + 3600e3);
  const n = world({ routes: { [NASDAQ_EARNINGS('2026-11-16')]: 403 } }); await n.reader.readEarnings('2026-11-16', n.clock.now);
  assert.equal(n.reader.snapshot().sources.at(-1).state, 'blocked'); assert.equal(n.reader.earn.blockedUntil, n.clock.now + 3600e3);
});

test('one request at a time, two seconds apart, only while a window watches; each earnings day asked once', async () => {
  const w = world(), sent = [], client = { send: m => sent.push(m) }, step = async ms => { w.clock.now += ms; await w.reader.tick(); await new Promise(r => setTimeout(r, 15)); };
  w.reader.add(client); await new Promise(r => setTimeout(r, 15)); assert.equal(w.calls.length, 1);
  await step(1000); assert.equal(w.calls.length, 1, 'not yet: two seconds between requests');
  for (let i = 0; i < 14; i++) await step(2000);
  assert.deepEqual(w.calls.slice(0, 5).map(c => c.url), CALENDAR_SOURCES.map(s => s.url)); assert.deepEqual(w.calls.slice(5).map(c => c.url), businessDays(SAMPLED, 7).map(NASDAQ_EARNINGS), 'then the seven earnings days, each once');
  assert.equal(sent.at(-1).t, 'calendar'); assert.equal(sent.at(-1).earnings.length > 14, true); w.reader.remove(client); assert.equal(w.reader.timer, null);
});

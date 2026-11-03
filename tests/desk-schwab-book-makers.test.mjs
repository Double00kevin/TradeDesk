// Schwab book merge, hub and window side (feat/schwab-book-merge): the maker lists of a 'QI' image are kept beside the
// Market (server/desk/book-makers.mjs — never engine state), sent to windows with the image's levels, read by the snapshot
// API's book section, held by the browser store and drawn by the DOM ladder (MMs column, row hover, footer label).
// Expected values are worked by hand from the lines written here; synthetic lines only — nothing here is live acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { SnapshotReadModel, LIMITS } from '../server/desk/snapshot.mjs';
import { BookMakers, hasDetail } from '../server/desk/book-makers.mjs';
import { SCHWAB_BOOK_LABEL } from '../src/core/capabilities.mjs';
import { Tape } from '../src/core/tape.mjs';

const { MarketStore } = await import('../src/desk/store.ts');
const { decodeMakers, makersText, makersHover } = await import('../src/desk/makers.ts');
const sc = await import('../src/desk/shortcuts.ts');

const T = Date.UTC(2025, 9, 30, 16), US = T * 1000; // 2025-10-30T16:00:00.000Z in ms and µs
const AAPL = { key: 'US:AAPL', symbol: 'AAPL', exchange: 'US', tickSize: 0.01, priceDecimals: 2, description: 'Apple', type: 'Stock', currency: 'USD', pointValue: 1, display: '', root: 'AAPL', source: 'schwab' };
/** The merged image of the Schwab test (tests/desk-schwab-capabilities.test.mjs): 183.75 = 750 shares in 4 quotes, 183.76 = 160 in 2. */
const BID_MAKERS = [['Q', 'NSDQ', 300, US], ['N', 'ARCA', 250, US + 400000], ['Q', 'EDGX', 150, US + 1000], ['Q', 'BATS', 50, US + 2000]];
const ASK_MAKERS = [['Q', 'NSDQ', 100, US + 3000], ['N', 'ARCA', 60, US + 401000]];
const QI = ['QI', 'US:AAPL', 0, US + 400000, [[183.75, 750, 4, 0, BID_MAKERS], [183.74, 300, 2, 0, []], [183.73, 40, 1, 0, []]], [[183.76, 160, 2, 0, ASK_MAKERS], [183.8, 200, 1, 0, []]], { Q: US, N: US + 400000 }];
const OLD = ['QI', 'US:AAPL', 0, US + 500000, [[183.75, 700, 3, 0], [183.74, 300, 2, 0]], [[183.76, 100, 1, 0]]];
const PAYLOAD = { bids: [[18375, BID_MAKERS]], asks: [[18376, ASK_MAKERS]], venues: { Q: US, N: US + 400000 }, timeUs: US + 400000 };

test('hub: maker lists ride beside the Market — kept per live market, sent with the image\'s levels, cleared by an image without them; the engine holds the same book either way', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-makers-'));
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
  try {
    desk.sourceStatus.schwab = { state: 'connected', reason: 'login-complete', detail: 'schwab-stream', since: 1 };
    desk.sourceStatus.rithmic = { state: 'connected', reason: 'login-complete', detail: 'direct-feed', since: 1 };
    const id = 'schwab|US:AAPL', m = desk.marketFor(id); m.subscribed = true; m.subscription = { state: 'subscribed', reason: '' };
    const sent = [], client = { ws: { bufferedAmount: 0, send: text => sent.push(JSON.parse(text)) }, stale: new Set(), holding: null, send: msg => sent.push(msg) };
    desk.watchers.set(id, new Set([client]));
    const model = new SnapshotReadModel(desk, { now: () => T + 1000, log: () => {}, reuseMs: 0 }); // its line observer must see the lines; no response reuse between the reads below
    assert.deepEqual([hasDetail(QI), hasDetail(OLD)], [true, false]);
    desk.handle('schwab', QI);
    // The side table: levels on the 0.01 grid, only those with makers; venues and image time as sent.
    const d = desk.bookMakers.get(id);
    assert.deepEqual([[...d.bids.keys()], d.bids.get(18375), [...d.asks.keys()], d.asks.get(18376), d.venues, d.timeUs], [[18375], BID_MAKERS, [18376], ASK_MAKERS, { Q: US, N: US + 400000 }, US + 400000]);
    // The engine's book is what the first four fields of each level give: 183.75 = 750 in 4, 183.76 = 160 in 2 — the names changed nothing it holds.
    assert.deepEqual([m.book.bids.get(18375), m.book.bidOrders.get(18375), m.book.bids.get(18373), m.book.asks.get(18376), m.book.askOrders.get(18376), m.book.images], [750, 4, 40, 160, 2, 1]);
    // A window's snapshot carries `makers`; the flush after the image carries them on the tick with the levels, and only once.
    assert.deepEqual(desk.snapshotMessage(m).makers, PAYLOAD);
    desk.flush();
    const tick = sent.find(x => x.t === 'tick');
    assert.equal(tick.book.length, 5); assert.deepEqual(tick.makers, PAYLOAD);
    sent.length = 0; desk.flush(); assert.ok(!sent.some(x => x.t === 'tick' && 'makers' in x), 'nothing changed: no makers key again');
    // The snapshot API's book section: the largest bid first with its 4 quotes (venue code, id, shares, quote time in ms); a level without a list says null; the venues; the meaning.
    const bk = model.marketContext(id).body.sections.book;
    assert.deepEqual(bk.data.bids.map(x => [x.price, x.size, x.orders, x.makers]), [
      [183.75, 750, 4, [{ venue: 'Q', id: 'NSDQ', size: 300, quoteTimeMs: T }, { venue: 'N', id: 'ARCA', size: 250, quoteTimeMs: T + 400 }, { venue: 'Q', id: 'EDGX', size: 150, quoteTimeMs: T + 1 }, { venue: 'Q', id: 'BATS', size: 50, quoteTimeMs: T + 2 }]],
      [183.74, 300, 2, null], [183.73, 40, 1, null]]);
    assert.deepEqual(bk.data.asks.map(x => [x.price, x.makers?.length ?? null]), [[183.8, null], [183.76, 2]]);
    assert.deepEqual([bk.data.venues, bk.data.makersPerLevel], [{ Q: T, N: T + 400 }, LIMITS.bookMakers]);
    assert.match(bk.data.makersMeaning, /NYSE and Nasdaq books added together — not the whole market/);
    // A level with more quotes than the bound: the first LIMITS.bookMakers only (they are sent largest first).
    const many = Array.from({ length: LIMITS.bookMakers + 3 }, (_, i) => ['Q', 'M' + i, 100 - i, US]);
    desk.handle('schwab', ['QI', 'US:AAPL', 0, US + 450000, [[183.75, 1000, many.length, 0, many]], [[183.76, 1, 1, 0, []]], { Q: US + 450000 }]);
    assert.equal(model.marketContext(id).body.sections.book.data.bids[0].makers.length, LIMITS.bookMakers);
    // A Rithmic market (no maker lists): rows say null, no venues.
    const rid = 'rithmic|CME:MNQZ6', rm_ = desk.marketFor(rid); rm_.subscribed = true; rm_.subscription = { state: 'subscribed', reason: '' };
    desk.handle('rithmic', ['QI', 'CME:MNQZ6', 0, US, [[25000, 5, 2, 0]], [[25000.25, 3, 1, 0]]]);
    const rb = model.marketContext(rid).body.sections.book;
    assert.deepEqual([rb.data.bids[0].makers, rb.data.venues, desk.bookMakers.get(rid)], [null, null, null]);
    // An image without maker rows (an old-format line) clears the detail: the next tick says makers: null and the snapshot has none.
    desk.handle('schwab', OLD);
    assert.equal(desk.bookMakers.get(id), null);
    sent.length = 0; desk.flush(); assert.equal(sent.find(x => x.t === 'tick').makers, null);
    assert.equal(desk.snapshotMessage(m).makers, null);
    sent.length = 0; desk.flush(); assert.ok(!sent.some(x => x.t === 'tick' && 'makers' in x));
    // An image whose levels list no makers but which names its venue (a thin name; an empty image) keeps the venues: the window and the API still say which exchange the book is.
    desk.handle('schwab', ['QI', 'US:AAPL', 0, US + 600000, [[183.75, 700, 3, 0, []]], [[183.76, 100, 1, 0, []]], { N: US + 600000 }]);
    assert.deepEqual(desk.snapshotMessage(m).makers, { bids: [], asks: [], venues: { N: US + 600000 }, timeUs: US + 600000 });
    assert.deepEqual([model.marketContext(id).body.sections.book.data.venues, model.marketContext(id).body.sections.book.data.bids[0].makers], [{ N: T + 600 }, null]);
    // The table on its own: clear marks a cleared entry for one take, forget drops it.
    const b = new BookMakers(), fake = { id: 'x', tick: p => Math.round(p * 100) };
    b.note(fake, QI); assert.deepEqual(b.take('x'), PAYLOAD); assert.equal(b.take('x'), undefined);
    b.clear('x'); assert.equal(b.get('x'), null); assert.equal(b.take('x'), null); assert.equal(b.take('x'), undefined);
    b.note(fake, QI); b.forget('x'); assert.equal(b.payload('x'), null); assert.equal(b.take('x'), undefined);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

function storeOf(makers, id = 'schwab|US:AAPL') {
  const s = new MarketStore(id), tape = new Tape(16);
  s.snapshot({ inst: AAPL, source: 'schwab', tapeLength: 0, tape: tape.encode(), tapeNotes: {}, book: { bids: [[18375, 750, 4], [18374, 300, 2], [18373, 40, 1]], asks: [[18376, 160, 2], [18380, 200, 1]], state: 'ready' },
    bbo: { bid: 18375, bidSize: 750, ask: 18376, askSize: 160 }, stats: {}, mbo: { levels: [], state: 'empty' }, heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 }, history: 'none', sessionStart: US, signals: [], makers });
  return s;
}

test('store and texts: makers decoded from the snapshot and from ticks (absent = unchanged, null = cleared); cell and hover wording', () => {
  assert.equal(decodeMakers(null), null); assert.equal(decodeMakers('x'), null);
  assert.deepEqual(decodeMakers({ bids: [[18375, BID_MAKERS], [18374, []]], asks: 'no', venues: 7, timeUs: '5' }), { bids: new Map([[18375, BID_MAKERS]]), asks: new Map(), venues: null, timeUs: 5 }); // a level with an empty list is no entry; a venues value that is not an object is none
  const s = storeOf(PAYLOAD), v0 = s.bookVersion;
  assert.deepEqual([s.makers.bids.get(18375), s.makers.asks.get(18376), s.makers.venues], [BID_MAKERS, ASK_MAKERS, { Q: US, N: US + 400000 }]);
  s.tick({ from: 0, trades: null, book: [], mbo: [], heat: [], heatFrom: 0 }); assert.deepEqual([s.makers.bids.get(18375), s.bookVersion], [BID_MAKERS, v0]); // no key: unchanged
  s.tick({ from: 0, trades: null, book: [[0, 18375, 700, 3]], mbo: [], heat: [], heatFrom: 0, makers: null }); assert.deepEqual([s.makers, s.bookVersion], [null, v0 + 2]); // null: cleared (the levels and the lists each bump the version)
  s.tick({ from: 0, trades: null, book: [], mbo: [], heat: [], heatFrom: 0, makers: PAYLOAD }); assert.deepEqual(s.makers.asks.get(18376), ASK_MAKERS);
  assert.equal(storeOf(null).makers, null);
  // Cell text: largest first, two named, the rest counted; hover: side, price, total, count, the book label, one line per quote with its venue name and quote time.
  assert.equal(makersText(BID_MAKERS), 'NSDQ 300 · ARCA 250 +2'); assert.equal(makersText(ASK_MAKERS), 'NSDQ 100 · ARCA 60'); assert.equal(makersText([]), ''); assert.equal(makersText(BID_MAKERS, 4), 'NSDQ 300 · ARCA 250 · EDGX 150 · BATS 50');
  assert.equal(makersHover('bid', '183.75', BID_MAKERS), 'BID 183.75 — 750 shares quoted by 4 market makers (' + SCHWAB_BOOK_LABEL + '):\n  NSDQ 300 · Nasdaq book · 16:00:00.000 New York\n  ARCA 250 · NYSE book · 16:00:00.400 New York\n  EDGX 150 · Nasdaq book · 16:00:00.001 New York\n  BATS 50 · Nasdaq book · 16:00:00.002 New York');
  assert.equal(makersHover('ask', '1.00', [['X', 'ZZ', 1, 0]]), 'ASK 1.00 — 1 shares quoted by 1 market maker (' + SCHWAB_BOOK_LABEL + '):\n  ZZ 1 · X · no quote time'); // an unknown venue code is shown as it is
  // A quote in both services, and Schwab's time of day: 36,004,176,000 µs is 10:00:04.176 in New York (SPY, November 2, 2026, 15:00:04 UTC), not 10:00 UTC.
  assert.equal(makersHover('ask', '760.31', [['N+Q', 'NSDQ', 40, 36004176000]]), 'ASK 760.31 — 40 shares quoted by 1 market maker (' + SCHWAB_BOOK_LABEL + '):\n  NSDQ 40 · NYSE book + Nasdaq book · 10:00:04.176 New York');
});

async function domPanel(t, store, state) {
  const { win, doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {}; sc.resetShortcutCache(null);
  const { createDomPanel } = await import('../src/desk/panels/dom-panel.ts');
  const status = { replays: [], markets: [{ id: store.id, book: 'ready', mbo: 'empty' }], sources: { schwab: { state: 'connected', facts: { level2: true, books: { AAPL: { Q: { state: 'delivering', snapshots: 5, gapMs: 1004, levels: [2, 2] }, N: { state: 'delivering', snapshots: 5, gapMs: 998, levels: [2, 1] } } } } } } };
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn(status); return () => {}; }, status }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null, replayOf: () => null, conn: { request: async () => ({ orders: [] }) } };
  const p = createDomPanel(ctx, { marketId: store.id, ...state }, doc, () => {}); t.after(() => p.dispose());
  doc.body.append(p.element);
  const canvas = p.element.querySelector('canvas.dom-canvas'); canvas.clientWidth = 700; canvas.clientHeight = 500;
  canvas._ctx = new Proxy({}, { get: (o, k) => k === 'measureText' ? () => ({ width: 7 }) : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const frame = () => { win.runFrames(); return JSON.parse(canvas.dataset.dom || 'null'); };
  return { canvas, frame };
}

test('DOM ladder: the MMs column names the makers behind each level, #Ord shows the summed quote count, a row hover lists every quote, the footer says what the book is', async t => {
  const { canvas, frame } = await domPanel(t, storeOf(PAYLOAD), { columns: ['bid', 'price', 'ask', 'orders', 'makers'], showContext: false });
  const f = frame();
  // 183.75: bid side (750) → its 4 quotes, two named and 2 counted; 183.76: ask side → both named; 183.74 has a count but no list → no MMs text; 183.80 one quote without a list.
  assert.deepEqual([f.cells[18375].makers, f.cells[18375].orders, f.cells[18376].makers, f.cells[18376].orders, f.cells[18374].makers, f.cells[18374].orders, f.cells[18380].makers], ['NSDQ 300 · ARCA 250 +2', '4', 'NSDQ 100 · ARCA 60', '2', undefined, '2', undefined]);
  assert.equal(f.footer[1], 'US via schwab · tick 0.01 · MBP 3×2 levels (183.73–183.80) · beyond: not covered · ' + SCHWAB_BOOK_LABEL);
  assert.equal(f.features.find(x => x.feature === 'dom').state, 'limited'); // domFeatureStates rows: { feature, by, state, reason }
  // Hover: rows start under the 28 px header (no context line); row i holds tick top − i, 17 px tall. The 183.75 row → the bid's 4 quotes; the 183.76 row → the ask's 2; a row without lists → no title; the header → the column's definition.
  const y = k => 28 + (f.top - k) * 17 + 8;
  const move = (x, yy) => canvas.dispatchEvent({ type: 'pointermove', offsetX: x, offsetY: yy });
  move(10, y(18375)); assert.equal(canvas.title, makersHover('bid', '183.75', BID_MAKERS));
  move(10, y(18376)); assert.equal(canvas.title, makersHover('ask', '183.76', ASK_MAKERS));
  move(10, y(18374)); assert.equal(canvas.title, '');
  move(10, 5); assert.match(canvas.title, /^Bid — Resting bid contracts/);
  // The MMs header: its definition says what the ids are and where they come from.
  const x = f.columns.slice(0, f.columns.indexOf('makers')).reduce((n, c) => n + f.widths[c], 0) + 5;
  move(x, 5); assert.match(canvas.title, /^MMs — Market makers quoting at the price as the source reports them — Schwab books: each maker id with its shares, largest first, from both exchanges \(Nasdaq and NYSE\)/);
  // Without maker lists the column is blank. Live (no image on this connection yet, or cleared by a source stop): said so; a replay of a Schwab recording (no venues sent): the recording's own book, not two exchanges combined.
  const g = (await domPanel(t, storeOf(null), { columns: ['bid', 'price', 'ask', 'makers'], showContext: false })).frame();
  assert.equal(g.cells[18375].makers, undefined);
  assert.equal(g.footer[1], 'US via schwab · tick 0.01 · MBP 3×2 levels (183.73–183.80) · beyond: not covered · ' + SCHWAB_BOOK_LABEL + ' · no image on this connection yet');
  const r = (await domPanel(t, storeOf(null, 'replay-1|US:AAPL'), { columns: ['bid', 'price', 'ask'], showContext: false })).frame();
  assert.equal(r.footer[1], 'US via schwab · tick 0.01 · MBP 3×2 levels (183.73–183.80) · beyond: not covered · Schwab book as recorded: exchange snapshots (NYSE and/or Nasdaq), not the whole market');
  // One exchange in the latest image: said so.
  const h = (await domPanel(t, storeOf({ ...PAYLOAD, venues: { Q: US } }), { columns: ['bid', 'price', 'ask'], showContext: false })).frame();
  assert.ok(h.footer[1].endsWith(SCHWAB_BOOK_LABEL + ' · only Nasdaq book in the latest image'), h.footer[1]);
});

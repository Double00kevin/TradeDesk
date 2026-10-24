// Book warm-up chain bench (fix/book-warmup-chain): on a copy of a recording, headless (no hub, no source connected).
//
//   node scripts/bench/book-chain.mjs <runtime copy> --day 2026-10-23 --keys CME:MNQZ6,CME:ESZ6 --at 15:10,24:00 [--source rithmic] [--json out.json]
//
// For each instrument: builds its v18 day set of --day if missing (the day-keyframe job's worker, unthrottled), then for each
// --at time (UTC on --day; 24:00 = the next day's start) warms two fresh markets up to it — (a) from the latest image in the
// 24 h window (the v17 rule), (b) with the image search disabled, through the chain (the day set's latest keyframe before it
// plus the book lines from there) — and compares their books (orders with bookkeeping, levels, MBP, BBO), times each, and
// probes the event loop's longest gap during (b) (the desk-thread path). Nothing is written to the recording; the day set
// goes to the copy's live-store-derived like the desk's own job.
import { join, resolve } from 'node:path';
import { Market } from '../../server/desk/market.mjs';
import { DeskService } from '../../server/desk/service.mjs';
import { DayKeyframes, startDayWorker, dayRange, dayContext } from '../../server/desk/day-keyframes.mjs';
import { readDayManifest } from '../../server/desk/keyframes.mjs';
import { warmUpBooks, findChainAnchor } from '../../server/desk/book-warmup.mjs';
import { verifyReadIdentity } from '../../server/desk/recorder.mjs';
import { writeFile } from 'node:fs/promises';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const runtime = resolve(args[0]), root = join(runtime, 'live-store'), day = opt('day', '2026-10-23'), source = opt('source', 'rithmic');
const keys = opt('keys', 'CME:MNQZ6,CME:ESZ6').split(','), times = opt('at', '15:10,24:00').split(',');
process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
const log = (...x) => process.stdout.write(x.join(' ') + '\n');
const quiet = console.log; console.log = () => {};
const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
const job = new DayKeyframes(desk), signals = desk.replaySignalOptions();
const { fromUs: dayFrom } = dayRange(day);
const atUs = t => { const [h, m] = t.split(':').map(Number); return dayFrom + h * 3600e6 + m * 60e6 + 500e3; };
const sorted = x => [...x].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const bookView = m => { const b = m.mbo; return JSON.stringify({ mbo: b.state, orders: sorted(b.orders), bid: sorted(b.bidSize), ask: sorted(b.askSize), n: [b.adds, b.changes, b.deletes, b.unknownSize], clock: b.clock, imageIds: [...b.imageIds].sort(), deleted: sorted(b.deletedAt),
  mbp: m.book.state, bids: sorted(m.book.bids), asks: sorted(m.book.asks), bidOrders: sorted(m.book.bidOrders), askOrders: sorted(m.book.askOrders), wait: m.bookWait ?? null, bbo: m.bbo }); };
const fresh = key => new Market(key, { depth: true, mbo: true, includeConditionTrades: desk.settings.includeConditionTrades, heatHalfWindow: desk.settings.heatHalfWindow, signals });
const probe = () => { let last = performance.now(), max = 0; const t = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last - 10); last = n; }, 10); return () => { clearInterval(t); return Math.round(max); }; };
const out = { day, source, keys, sets: {}, runs: [] };
for (const key of keys) {
  const ctx = dayContext({ source, key, ...dayRange(day), settings: desk.settings, signals });
  let m = await readDayManifest(root, ctx);
  if (!m?.complete) {
    const item = await job.jobFor(day, source, key, { seeds: [] }); item.job.chainWait = false;
    const t0 = performance.now(); m = await startDayWorker(item.job).promise;
    out.sets[key] = { builtS: Math.round((performance.now() - t0) / 100) / 10, keyframes: m.times.length, mb: Math.round(m.build.keyframeBytes / 2 ** 20), books: m.books && { mbo: m.books.mbo, mbp: m.books.mbp } };
  } else out.sets[key] = { existing: true, keyframes: m.times.length, books: m.books && { mbo: m.books.mbo, mbp: m.books.mbp } };
  log(key, 'set', JSON.stringify(out.sets[key]));
  for (const t of times) {
    const fromUs = atUs(t), run = { key, at: t };
    global.gc?.();
    let s = performance.now(); const a = fresh(key), wa = await warmUpBooks(a, { root, source, key, fromUs });
    run.image = { ms: Math.round(performance.now() - s), lines: wa.lines, mbo: wa.mbo, mbp: wa.mbp };
    const verify = id => verifyReadIdentity(root, source, id, new Map());
    s = performance.now(); const anchor = await findChainAnchor(root, source, key, fromUs, { settings: desk.settings, signals, need: { mbo: true, mbp: true }, verify });
    run.lookupMs = Math.round(performance.now() - s); run.anchorSegments = anchor.header?.identity?.segments?.length ?? null; run.anchorReason = anchor.reason ?? null;
    global.gc?.(); const heap0 = process.memoryUsage().heapUsed;
    const stop = probe(); s = performance.now();
    const b = fresh(key), wb = await warmUpBooks(b, { root, source, key, fromUs, lookbackUs: 1, chain: { settings: desk.settings, signals, verify } });
    run.chain = { ms: Math.round(performance.now() - s), lines: wb.lines, mbo: wb.mbo, mbp: wb.mbp, chain: wb.chain, note: wb.note, maxGapMs: stop(), heapMB: Math.round((process.memoryUsage().heapUsed - heap0) / 2 ** 20) };
    run.orders = [a.mbo.orders.size, b.mbo.orders.size]; run.states = [[a.mbo.state, a.book.state], [b.mbo.state, b.book.state]];
    run.equal = bookView(a) === bookView(b);
    if (!run.equal) { // where they differ: levels, and orders by field (an order's first-seen time / largest size survive a resubscription's rebuild only in a replay run through)
      const diff = { levels: JSON.stringify([sorted(a.mbo.bidSize), sorted(a.mbo.askSize), sorted(a.book.bids), sorted(a.book.asks), a.bbo]) === JSON.stringify([sorted(b.mbo.bidSize), sorted(b.mbo.askSize), sorted(b.book.bids), sorted(b.book.asks), b.bbo]), fields: {}, missing: 0 };
      for (const [id, o] of a.mbo.orders) { const p = b.mbo.orders.get(id); if (!p) { diff.missing++; continue; } for (const f of Object.keys(o)) if (o[f] !== p[f]) diff.fields[f] = (diff.fields[f] || 0) + 1; }
      diff.counters = [[a.mbo.adds, a.mbo.changes, a.mbo.deletes, a.mbo.clock], [b.mbo.adds, b.mbo.changes, b.mbo.deletes, b.mbo.clock]];
      run.diff = diff;
    }
    out.runs.push(run); log(JSON.stringify(run));
  }
}
if (opt('json')) await writeFile(opt('json'), JSON.stringify(out, null, 1));
console.log = quiet; process.exit(0);

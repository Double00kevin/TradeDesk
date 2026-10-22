// Synthetic busy recording day at the size of Kevin's 2026-10-12 Rithmic recording (perf/replay-seek-budgets).
//
//   node scripts/bench/busy-day.mjs <runtime> [--scale 1] [--jobs 2] [--until 18]
//
// Writes <runtime>/live-store/2026-10-12/rithmic/<KEY>/… with the real Recorder (segment files, parts, sidecar indexes),
// 12 instruments whose recorded line counts follow the real day's gzip sizes (MNQZ6 386 MB … 6SZ6 7 MB) and a CME day's
// intensity profile, scaled so that the lines recorded before the 11:58 CT target (16:58Z) total 29.2 M × scale (the
// real day's count). Lines after the target are recorded up to --until (UTC hour, exclusive; default 18).
//
// Line shapes are the Rithmic bridge's (docs/LIVE_PROTOCOL.md): market-by-order D (N/C/X; images I + DE), price levels
// Q with QE group ends, BB, trades T (aggressor/passive order ids, receive time), session values, and at every
// (re)subscription: HTO, the images, then the subscription's trade history (T cb H, newest first, request id in field 13)
// interleaved with live lines over ~20 s, then HTE. Three desk runs: subscribe at 02:05Z, restarts at 08:10Z (60 s down)
// and 14:05Z (90 s down, in RTH); each run numbers its history requests from the same base, so every window of an
// instrument after the first reuses its request id, as the real day's hub restarts do. Trades while the desk was down
// reach the tape only through the back-fill. Deterministic (seeded per instrument). Not market-realistic beyond size,
// message mix and timing.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { Recorder } from '../../server/desk/recorder.mjs';
import { rng } from '../../server/desk/simulator.mjs';

export const DAY = '2026-10-12';
export const DAY_US = Date.parse(DAY + 'T00:00:00Z') * 1000;
export const TARGET_US = Date.parse(DAY + 'T16:58:00Z') * 1000; // 11:58 CT
const H = 3600e6;
/** The 12 busiest instruments of the real day: gzip MB that day, tick, start price, share of lines that are trades. */
export const INSTRUMENTS = [
  ['CME:MNQZ6', 386, 0.25, 24310, 0.10], ['CME:NQZ6', 176, 0.25, 24310, 0.055], ['CME:ESZ6', 100, 0.25, 6486, 0.135], ['CME:MESZ6', 81, 0.25, 6486, 0.10],
  ['CME:RTYZ6', 27, 0.1, 2480, 0.08], ['CME:M2KZ6', 25, 0.1, 2480, 0.08], ['CME:6EZ6', 14, 0.00005, 1.0875, 0.07], ['CME:6JZ6', 10, 0.0000005, 0.0067, 0.07],
  ['CME:6BZ6', 9, 0.0001, 1.275, 0.07], ['CME:6CZ6', 8, 0.00005, 0.7300, 0.07], ['CME:6AZ6', 8, 0.00005, 0.6550, 0.07], ['CME:6SZ6', 7, 0.00005, 1.2500, 0.07],
];
export const KEYS = INSTRUMENTS.map(x => x[0]);
const LINES_TO_TARGET = 29.2e6;
/** Relative message intensity by UTC time (CME equity-index day: overnight, Europe, data, RTH open, morning). */
export function intensity(us) {
  const h = (us - DAY_US) / H;
  if (h < 2) return 0; if (h < 7) return 1; if (h < 12.5) return 2; if (h < 13.5) return 4; if (h < 14.5) return 12; if (h < 16) return 8; return 6;
}
const RUNS = [{ atUs: DAY_US + 2 * H + 300e6 }, { atUs: DAY_US + 8 * H + 600e6, downUs: 60e6 }, { atUs: DAY_US + 14 * H + 300e6, downUs: 90e6 }];
const SESSION_US = DAY_US - 2 * H; // 17:00 CT Sunday = 22:00Z the day before

async function one(root, key, scale, untilHour) {
  const spec = INSTRUMENTS.find(x => x[0] === key), [, mb, tickSize, startPrice, tradeShare] = spec, index = KEYS.indexOf(key);
  const share = mb / INSTRUMENTS.reduce((a, x) => a + x[1], 0);
  let units = 0; for (let us = DAY_US; us < TARGET_US; us += 60e6) units += intensity(us) / 60; // intensity-hours before the target
  const perSecond = LINES_TO_TARGET * scale * share / units / 3600; // lines per second at intensity 1
  const random = rng(1000 + index * 7919), dec = Math.max(0, Math.round(-Math.log10(tickSize)) + 1);
  const price = t => Number((t * tickSize).toFixed(dec));
  let mid = Math.round(startPrice / tickSize), nextId = 1e9 + index * 1e7, seq = 1, tradeNo = 0;
  const orders = new Map(), ids = [];
  const restingCap = Math.round(4000 + 20000 * share); // resting orders hover around this (MNQ ≈ 13,000; adds and deletes balance above it)
  const trades = []; // [sourceUs, tick, size, side, agg, pass] of every trade since the session start (the back-fill)
  const counts = { lines: 0, T: 0, H: 0, D: 0, Q: 0, BB: 0, other: 0 };
  const tradeLine = (us, cb = 'U') => {
    const buy = random() < 0.5, size = 1 + Math.floor(-Math.log(1 - random()) * 2.5); tradeNo++;
    const t = buy ? mid + 1 : mid - 1, agg = String(7e12 + index * 1e10 + Math.floor(tradeNo / 2)), pass = String(8e12 + index * 1e10 + tradeNo);
    trades.push([us - 400, t, size, buy ? 'B' : 'S', agg, pass]);
    return ['T', key, cb, us - 400, price(t), size, buy ? 'B' : 'S', agg, pass, '', us, 0, 0, 0];
  };
  // Overnight before the recording started (22:00Z–02:05Z): only the first back-fill has these trades.
  for (let us = SESSION_US + 1e6; us < RUNS[0].atUs; us += Math.max(1, Math.floor(1e6 / (perSecond * tradeShare * 0.6)))) { if (random() < 0.02) mid += random() < 0.5 ? -1 : 1; tradeLine(us); }
  const add = (us, side, t, size, cb = 'U') => { const id = String(nextId++); orders.set(id, { side, t }); ids.push(id); return ['D', key, cb === 'I' ? 'I' : 'N', side, price(t), size, id, seq++, null, us, cb]; };
  // The price book is 10 levels a side: when the price moves, the levels that leave the window (and the one now inside the
  // spread) are deleted, as the exchange's market-by-price feed does (size 0); they go out ahead of the next lines.
  const queued = [];
  const live = (us) => {
    if (queued.length) { const q = queued.shift(); q[9] = us; return q; }
    if (random() < 0.015) {
      const up = random() < 0.5; mid += up ? 1 : -1;
      const del = (side, t) => ['Q', key, side, price(t), 0, 0, 0, 'S', 'U', us];
      if (up) queued.push(del('B', mid - 11), del('A', mid)); else queued.push(del('A', mid + 11), del('B', mid));
    }
    const r = random();
    if (r < tradeShare) return tradeLine(us);
    if (r < tradeShare + 0.12) { const ask = random() < 0.5; return ['BB', key, ask ? 'A' : 'B', price(ask ? mid + 1 : mid - 1), 1 + Math.floor(random() * 80), 1 + Math.floor(random() * 20), 0, us, 'U']; }
    if (r < tradeShare + 0.37) { const ask = random() < 0.5, lvl = Math.floor(random() * 10); return ['Q', key, ask ? 'A' : 'B', price(ask ? mid + 1 + lvl : mid - 1 - lvl), Math.floor(random() * 300), 1 + Math.floor(random() * 30), 0, 'S', 'U', us]; }
    if (r < tradeShare + 0.40) return ['QE', key, 'U', us];
    const k = random();
    if (k < (ids.length < restingCap ? 0.45 : 0.40) || ids.length < 300) { const side = random() < 0.5 ? 'B' : 'A'; return add(us, side, side === 'A' ? mid + 1 + Math.floor(random() * 30) : mid - 1 - Math.floor(random() * 30), 1 + Math.floor(random() * 10)); }
    const j = Math.floor(random() * ids.length), id = ids[j], o = orders.get(id);
    if (k < 0.85) { ids[j] = ids[ids.length - 1]; ids.pop(); orders.delete(id); return ['D', key, 'X', o.side, price(o.t), 0, id, seq++, null, us, 'U']; }
    return ['D', key, 'C', o.side, price(o.t), 1 + Math.floor(random() * 10), id, seq++, null, us, 'U'];
  };
  const endUs = DAY_US + untilHour * H;
  let rec = null, run = -1, history = null, nextFlush = 0;
  const write = (line, us) => { rec.write('rithmic', line, us); counts.lines++; const c = line[0] === 'T' ? (line[2] === 'H' ? 'H' : 'T') : line[0]; counts[c in counts ? c : 'other']++; };
  const subscribe = async (us) => {
    if (rec) { await rec.close(); if (rec.failures) throw Error('recorder failures: ' + JSON.stringify(rec.errors)); }
    rec = new Recorder(root); // a desk run: segments of an hour already written get a later part (.p001 …)
    const requestId = 101 + index; // each run numbers its requests from the same base: the same id as the earlier runs' windows
    write(['HTO', key, 'subscribe', Math.floor(SESSION_US / 1e6), requestId], us);
    write(['REF', key, 0, ['CME', key.split(':')[1], 'future']], us);
    write(['QI', key, 0, us, Array.from({ length: 10 }, (_, i) => [price(mid - 1 - i), 20 + i, 5, 0]), Array.from({ length: 10 }, (_, i) => [price(mid + 1 + i), 20 + i, 5, 0])], us);
    write(['BB', key, 'B', price(mid - 1), 20, 5, 0, us, 'I'], us); write(['BB', key, 'A', price(mid + 1), 20, 5, 0, us, 'I'], us);
    write(['T', key, 'I', us, price(mid), 1, '', '', '', '', us, 0, 0, 0], us);
    for (const [f, v] of [['HI', price(mid + 120)], ['LO', price(mid - 140)], ['OP', price(mid - 30)]]) write([f, key, v, us], us);
    orders.clear(); ids.length = 0;
    for (let i = 0; i < 400; i++) { const side = i % 2 ? 'A' : 'B'; write(add(us, side, side === 'A' ? mid + 1 + (i % 25) : mid - 1 - (i % 25), 1 + (i % 7), 'I'), us); }
    write(['DE', key, 0], us);
    // The trade history: every trade since the session start, newest first, delivered over ~20 s with live lines in between.
    history = { requestId, rows: trades.slice().reverse(), at: 0, startUs: us, spanUs: 20e6 };
  };
  const historyStep = (us) => { // history rows due by `us` (spread evenly over the window's delivery time), then its HTE
    if (!history) return;
    const due = Math.min(history.rows.length, Math.ceil(history.rows.length * Math.min(1, (us - history.startUs) / history.spanUs)));
    for (; history.at < due; history.at++) { const x = history.rows[history.at]; write(['T', key, 'H', x[0], price(x[1]), x[2], x[3], x[4], x[5], '', us, 0, 0, history.requestId], us); }
    if (history.at >= history.rows.length && us >= history.startUs + history.spanUs) { write(['HTE', history.requestId, key, 0], us); history = null; }
  };
  const isDown = sec => RUNS.some(r => r.downUs && sec >= r.atUs - r.downUs && sec < r.atUs); // the desk was stopped
  for (let sec = RUNS[0].atUs; sec < endUs; sec += 1e6) {
    if (run + 1 < RUNS.length && sec >= RUNS[run + 1].atUs) { run++; await subscribe(sec); }
    const want = perSecond * intensity(sec), n = Math.floor(want) + (random() < want % 1 ? 1 : 0), down = isDown(sec);
    for (let k = 0; k < n; k++) {
      const us = sec + Math.floor((k + random()) * 1e6 / n);
      if (down) { if (random() < tradeShare) { if (random() < 0.015) mid += random() < 0.5 ? -1 : 1; tradeLine(us); } continue; } // only the back-fill will have these trades
      historyStep(us);
      write(live(us), us);
    }
    if (!down) historyStep(sec + 999999);
    if (sec >= nextFlush) { await rec.flush(); nextFlush = sec + 5e6; } // the recorder's 5 s full flush (seek-index restart points)
  }
  await rec.close(); if (rec.failures) throw Error('recorder failures: ' + JSON.stringify(rec.errors));
  return counts;
}

async function main() {
  const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
  const runtime = resolve(argv[0] || 'busy-day'), root = join(runtime, 'live-store');
  const scale = Number(opt('scale', 1)), untilHour = Number(opt('until', 18)), only = opt('only', null), jobs = Number(opt('jobs', 2));
  if (only) { const t = performance.now(); const c = await one(root, only, scale, untilHour); console.log(JSON.stringify({ key: only, ...c, ms: Math.round(performance.now() - t) })); return; }
  // Instruments split over `jobs` child processes, balanced by size (each instrument's files are its own).
  const groups = Array.from({ length: jobs }, () => ({ keys: [], mb: 0 }));
  for (const x of INSTRUMENTS) { const g = groups.reduce((a, b) => (b.mb < a.mb ? b : a)); g.keys.push(x[0]); g.mb += x[1]; }
  const self = fileURLToPath(import.meta.url), t = performance.now();
  await Promise.all(groups.map(async g => { for (const key of g.keys) await new Promise((res, rej) => { const p = spawn(process.execPath, [self, runtime, '--only', key, '--scale', String(scale), '--until', String(untilHour)], { stdio: 'inherit' }); p.on('exit', c => (c ? rej(Error(key + ' exit ' + c)) : res())); }); }));
  console.log('busy day written in', Math.round((performance.now() - t) / 1000), 's →', root);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

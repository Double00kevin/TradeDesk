// A synthetic one-instrument recording shaped like a Rithmic CME day (the recorder's own format, written with the
// real Recorder): an MBP image, then market-by-order adds/changes/deletes, MBP level updates, best bid/offer and
// trades with aggressor sides and order ids, from a deterministic random walk, and optional desk restarts: a hole in
// the live lines (90 s by default), then the subscription's trade-history back-fill (HTO, the session's trades newest first
// with callback H, HTE) as the desk records it. Used to measure how long the desk's
// event loop stalls while a replay of a full day opens, seeks and saves its checkpoint (scripts/bench/replay-stall.mjs,
// tests/desk-event-loop-stall.test.mjs). Not market-realistic beyond its size and message mix.
import { Recorder } from '../../server/desk/recorder.mjs';
import { rng } from '../../server/desk/simulator.mjs';

/**
 * Write `lines` recorded messages for `key` spread evenly over [fromUs, fromUs + spanUs) into `root` (source `source`).
 * Mix per message: 35% MBO (D), 30% MBP level (Q), 15% best bid/offer (BB), 20% trades (T). `restarts`: receive times
 * of desk restarts, or { atUs, gapUs } (each adds a back-fill of every trade since `fromUs`), each after `restartGapUs`
 * (or its own gapUs) without live lines: the desk was down. Returns counts.
 */
export async function recordSyntheticDay(root, { key = 'CME:ESZ6', source = 'rithmic', fromUs, spanUs = 86400e6, lines = 3_000_000, seed = 12, flushEvery = 200_000, restarts = [], restartGapUs = 90e6 } = {}) {
  const rec = new Recorder(root), random = rng(seed), tick = 0.25;
  const price = t => Number((t * tick).toFixed(2));
  let mid = 24000, nextId = 1, tradeNo = 0; // mid in ticks (6000.00)
  const orders = new Map(), ids = [];
  const counts = { D: 0, Q: 0, BB: 0, T: 0, history: 0, other: 0 };
  const trades = [], pendingRestarts = restarts.map(x => typeof x === 'number' ? { atUs: x, gapUs: restartGapUs } : x).sort((a, b) => a.atUs - b.atUs); let hole = null, request = 100;
  const add = (us, side, t, size) => { const id = 'O' + nextId++; orders.set(id, { side, t, size }); ids.push(id); return ['D', key, 'N', side, price(t), size, id, nextId, null, us, 'U']; };
  // Opening images: MBP 10 levels and 400 resting orders.
  const t0 = fromUs + 1000;
  rec.write(source, ['QI', key, 0, t0, Array.from({ length: 10 }, (_, i) => [price(mid - 1 - i), 20 + i, 5, 0]), Array.from({ length: 10 }, (_, i) => [price(mid + 1 + i), 20 + i, 5, 0])], t0);
  rec.write(source, ['BB', key, 'B', price(mid - 1), 20, 5, 0, t0, 'I'], t0);
  rec.write(source, ['BB', key, 'A', price(mid + 1), 20, 5, 0, t0, 'I'], t0);
  for (let i = 0; i < 400; i++) { const side = i % 2 ? 'A' : 'B'; rec.write(source, add(t0, side, side === 'A' ? mid + 1 + (i % 20) : mid - 1 - (i % 20), 1 + (i % 7)), t0); counts.D++; }
  counts.other += 3;
  const step = spanUs / lines;
  for (let n = 0; n < lines - 403; n++) {
    const us = Math.floor(fromUs + 2000 + n * step), r = random();
    if (!hole && pendingRestarts.length && us >= pendingRestarts[0].atUs) { const x = pendingRestarts.shift(); hole = { endUs: x.atUs + x.gapUs }; }
    if (hole && us >= hole.endUs) { // the desk is back: subscription history from the range start, newest first
      const id = request++, at = hole.endUs; hole = null;
      rec.write(source, ['HTO', key, 'subscribe', Math.floor(fromUs / 1e6), id], at); counts.other++;
      for (let j = trades.length - 1; j >= 0; j--) { const x = trades[j]; rec.write(source, ['T', key, 'H', x[0], x[1], x[2], x[3], x[4], x[5], '', at, 0, 0, id], at); counts.history++; if (j % flushEvery === 0) await rec.flush(); }
      rec.write(source, ['HTE', id, key, 0], at + 1); counts.other++;
    }
    if (random() < 0.02) mid += random() < 0.5 ? -1 : 1;
    let line;
    if (r < 0.35) {
      const k = random();
      if (k < 0.45 || ids.length < 200) { const side = random() < 0.5 ? 'B' : 'A'; line = add(us, side, side === 'A' ? mid + 1 + Math.floor(random() * 20) : mid - 1 - Math.floor(random() * 20), 1 + Math.floor(random() * 10)); }
      else {
        const j = Math.floor(random() * ids.length), id = ids[j], o = orders.get(id);
        if (k < 0.85) { ids[j] = ids[ids.length - 1]; ids.pop(); orders.delete(id); line = ['D', key, 'X', o.side, price(o.t), 0, id, 0, null, us, 'U']; }
        else { o.size = 1 + Math.floor(random() * 10); line = ['D', key, 'C', o.side, price(o.t), o.size, id, nextId++, null, us, 'U']; }
      }
    } else if (r < 0.65) { const ask = random() < 0.5, lvl = Math.floor(random() * 10); line = ['Q', key, ask ? 'A' : 'B', price(ask ? mid + 1 + lvl : mid - 1 - lvl), Math.floor(random() * 300), 1 + Math.floor(random() * 30), 0, 'S', 'U', us]; }
    else if (r < 0.80) { const ask = random() < 0.5; line = ['BB', key, ask ? 'A' : 'B', price(ask ? mid + 1 : mid - 1), 1 + Math.floor(random() * 80), 1 + Math.floor(random() * 20), 0, us, 'U']; }
    else {
      const buy = random() < 0.5, size = 1 + Math.floor(-Math.log(1 - random()) * 3); tradeNo++;
      line = ['T', key, 'U', us - 300, price(buy ? mid + 1 : mid - 1), size, buy ? 'B' : 'S', 'A' + Math.floor(tradeNo / 2), 'P' + tradeNo, '', us, 0, 0, 0];
      if (restarts.length) trades.push([line[3], line[4], line[5], line[6], line[7], line[8]]);
      if (hole) continue; // traded while the desk was down: only the back-fill has it
    }
    if (hole) continue;
    rec.write(source, line, us); counts[line[0]]++;
    if (n % flushEvery === flushEvery - 1) await rec.flush();
  }
  await rec.close();
  if (rec.failures) throw Error('recorder failures: ' + JSON.stringify(rec.errors));
  return { lines: rec.lines, counts };
}

/**
 * Event-loop stall probe: a 5 ms timer; every gap between its runs longer than `reportMs` is kept with the label of
 * the phase that was running (`phase(label)`). Returns { max, maxPhase, stalls, stop() }.
 */
export function stallProbe({ everyMs = 5, reportMs = 100 } = {}) {
  const probe = { max: 0, maxPhase: null, label: 'idle', stalls: [], byPhase: {} };
  let last = performance.now(), seen = ['idle']; // phases running since the previous tick (a stall belongs to one of them)
  const timer = setInterval(() => {
    const now = performance.now(), gap = now - last - everyMs; last = now;
    const phase = [...new Set(seen)].join(' → '); seen = [probe.label];
    probe.byPhase[phase] = Math.max(probe.byPhase[phase] || 0, gap);
    if (gap > probe.max) { probe.max = gap; probe.maxPhase = phase; }
    if (gap > reportMs) probe.stalls.push({ phase, ms: Math.round(gap) });
  }, everyMs);
  probe.phase = label => { probe.label = label; seen.push(label); };
  probe.stop = () => clearInterval(timer);
  return probe;
}

// A synthetic busy trading day for one instrument, as the hub sees it at a desk start or a data-loss recovery: the live
// tape it already holds and the trade-history back-fill (HTO, rows newest first with callback H, HTE) of one request.
// Deterministic (seeded). Prints come in bursts at one source time (a sweep or a split fill: 1–4 prints at one µs, often
// at one price and side), sizes are 1 + geometric, sides buy/sell with a few unknown. Used by the back-fill stall bench
// (scripts/bench/backfill-stall.mjs) and tests/desk-backfill-stall.test.mjs. Not market-realistic beyond size and shape.
import { rng } from '../../server/desk/simulator.mjs';

/** `n` trades in exchange order from `fromUs` over `spanUs`: { n, time (µs), tick, size, side } typed arrays. */
export function tradeDay({ n, fromUs, spanUs = 86400e6, seed = 7, startTick = 96000 }) {
  const random = rng(seed), time = new Float64Array(n), tick = new Int32Array(n), size = new Int32Array(n), side = new Int8Array(n);
  let t = fromUs, p = startTick, i = 0;
  const step = spanUs / n;
  while (i < n) {
    t += Math.max(1, Math.floor(-Math.log(1 - random()) * step * 2.2));
    if (random() < 0.15) p += random() < 0.5 ? -1 : 1;
    const burst = 1 + Math.floor(random() * random() * 4), s = random() < 0.03 ? 0 : random() < 0.5 ? 1 : -1;
    for (let k = 0; k < burst && i < n; k++, i++) {
      time[i] = t; tick[i] = p + (k && random() < 0.3 ? s : 0); size[i] = 1 + Math.floor(-Math.log(1 - random()) * 2.5); side[i] = s;
    }
  }
  return { n, time, tick, size, side };
}

const SIDE = { 1: 'B', '-1': 'S', 0: '' };
const tickSize = 0.25, price = tick => tick * tickSize;
/** The bridge's trade line for row i of `day`: live ('U', no request) or history ('H', request `id`). Rithmic sends no trade id (field 14). */
export function tradeLine(key, day, i, id = 0, sizeOverride) {
  const us = day.time[i];
  return ['T', key, id ? 'H' : 'U', us, price(day.tick[i]), sizeOverride ?? day.size[i], SIDE[day.side[i]], '', '', '', us + 900, 0, 0, id];
}

/**
 * Lines for one instrument's back-fill scenario, in arrival order:
 *   - `tape` live trades the hub already holds (rows [0, tape)), then a hole of `hole` rows (the desk was down or the
 *     feed stalled: only the back-fill has them), then the window opens (HTO), `liveDuring` live rows arrive while the
 *     history downloads, and the history of the request: every row from `historyFrom` through the hole and `overlap`
 *     of the live rows, newest first (Rithmic's order), with every 500th overlapping print split in two (the provider
 *     can split a live print into several history rows), then HTE.
 * A desk start is tape = 0, hole = the day so far. Returns { day, openAt, live, during, history (lazy line lists: { length, at(k) }), hto, hte }.
 */
export function backfillScenario({ key = 'CME:MNQZ6', fromUs, n, tape = 0, hole, liveDuring = 3000, overlap = 1500, historyFrom = 0, id = 100, seed = 7 }) {
  const day = tradeDay({ n, fromUs, seed });
  hole ??= n - tape - liveDuring;
  const openAt = tape + hole, duringEnd = Math.min(n, openAt + liveDuring), end = Math.min(n, openAt + overlap);
  // History rows newest first as (row, part) pairs: part 0 whole, 1 and 2 the two halves of a split print.
  const rows = [], parts = [];
  for (let i = end - 1; i >= historyFrom; i--) {
    if (i >= openAt && (i - openAt) % 500 === 0 && day.size[i] >= 2) { rows.push(i, i); parts.push(1, 2); } else { rows.push(i); parts.push(0); }
  }
  const historyRow = Int32Array.from(rows), historyPart = Uint8Array.from(parts);
  const historyLine = k => { const i = historyRow[k], part = historyPart[k], a = day.size[i] >> 1; return tradeLine(key, day, i, id, part === 0 ? undefined : part === 1 ? day.size[i] - a : a); };
  // Line lists are built on demand (`list.at(k)`), so a bench does not hold millions of parsed lines the hub would not hold.
  const lazy = (length, at) => ({ length, at });
  return { day, openAt, live: lazy(tape, k => tradeLine(key, day, k)), during: lazy(duringEnd - openAt, k => tradeLine(key, day, openAt + k)),
    history: lazy(historyRow.length, historyLine), hto: ['HTO', key, 'subscribe', Math.floor(fromUs / 1e6), id], hte: ['HTE', id, key, 0] };
}

/**
 * The lines of a scenario's history download as they arrive: the history rows (newest first) with the live trades of
 * the download spread evenly among them, as a lazy list (HTO and HTE not included).
 */
export function downloadLines(s) {
  const h = s.history.length, d = s.during.length, every = Math.max(1, Math.floor(h / Math.max(1, d)));
  const order = new Int32Array(h + d); let o = 0, dd = 0; // ≥ 0: history row; < 0: −1 − live row
  for (let i = 0; i < h; i++) { order[o++] = i; if (i % every === 0 && dd < d) order[o++] = -1 - dd++; }
  while (dd < d) order[o++] = -1 - dd++;
  return { length: h + d, at: k => order[k] >= 0 ? s.history.at(order[k]) : s.during.at(-1 - order[k]) };
}

/** Every line of a lazy list as an array (small scenarios and tests). */
export const linesOf = list => Array.from({ length: list.length }, (_, k) => list.at(k));

/**
 * Twelve instruments of a busy day, sized like Kevin's desk (MNQ/NQ/ES/MES the largest). `scale` multiplies every size
 * (1 = full scale). `mode`: 'start' (desk start: empty tape, the whole day back-filled) or 'gap' (a late-day recovery:
 * most of the day on the tape, a hole back-filled).
 */
export function twelveInstruments({ fromUs, scale = 1, mode = 'start' }) {
  const sizes = [['CME:MNQZ6', 1_400_000], ['CME:NQZ6', 900_000], ['CME:ESZ6', 900_000], ['CME:MESZ6', 1_000_000], ['CME:RTYZ6', 250_000], ['CME:M2KZ6', 200_000],
    ['CBOT:YMZ6', 180_000], ['CBOT:ZNZ6', 300_000], ['NYMEX:CLZ6', 600_000], ['COMEX:GCZ6', 350_000], ['CME:6EZ6', 200_000], ['NYMEX:MCLZ6', 150_000]];
  return sizes.map(([key, full], j) => {
    const n = Math.max(2000, Math.round(full * scale));
    if (mode === 'gap') { const hole = Math.round(n * 0.25); return { key, ...backfillScenario({ key, fromUs, n, tape: n - hole - 3000, hole, historyFrom: Math.max(0, n - hole - 3000 - 2000), id: 100 + j, seed: 7 + j }) }; }
    return { key, ...backfillScenario({ key, fromUs, n, tape: 0, id: 100 + j, seed: 7 + j }) };
  });
}

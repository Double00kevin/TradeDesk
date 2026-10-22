// A random, live-like print source writing into a browser-style tape (tests/desk-perf-live-render.test.mjs, benches).
import { Tape, FLAG } from '../../src/core/tape.mjs';

export function rng(seed) { let x = (seed >>> 0) || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

/**
 * A live-like print source writing into a browser-style tape. opts: idShare (prints of an order that carry an aggressor
 * id), keep (source fields kept: the oldest are dropped beyond it), late, cancel (shares), rate (prints per second), pause
 * (share of orders followed by a pause of up to 40 s).
 */
export function liveTape(seed, { t0 = Date.UTC(2026, 9, 13, 14, 0, 0) * 1000, idShare = 0.7, keep = 400, late = 0.03, cancel = 0.02, rate = 8, noSide = 0.05, pause = 0.02 } = {}) {
  const r = rng(seed), tape = new Tape(64);
  let t = t0, price = 20000, src = t0, nextId = 1, recv = 0;
  const push = (time, tick, size, side, flags, srcUs, id, withRecv) => {
    const i = tape.push(time, tick, size, side, flags);
    if (srcUs != null) tape.lateSource.set(i, srcUs);
    if (id || withRecv) tape.meta.set(i, [id || '', '', withRecv ? ++recv : null, '']);
    return i;
  };
  return {
    tape,
    /** Append about n prints (an order's prints stay together), then drop the oldest source fields beyond `keep`. */
    step(n) {
      for (let k = 0; k < n;) {
        t += Math.floor(-Math.log(1 - r()) / rate * 1e6) + (r() < pause ? Math.floor(r() * 40e6) : 0); // bursts and pauses
        price += Math.round((r() - 0.5) * 3);
        const side = r() < noSide ? 0 : r() < 0.5 ? 1 : -1, prints = r() < 0.35 ? 1 + Math.floor(r() * 5) : 1;
        const id = side && r() < idShare ? 'A' + nextId++ : '';
        const isLate = r() < late && tape.length > 0;
        const placeUs = isLate ? tape.time[tape.length - 1] : t, srcUs = isLate ? Math.max(t0, src - Math.floor(r() * 3e6)) : t;
        if (!isLate) src = t;
        for (let p = 0; p < prints; p++, k++) {
          const size = r() < 0.03 ? 20 + Math.floor(r() * 300) : 1 + Math.floor(r() * 6);
          // An order's later prints sometimes lose their id or come a few µs later (other split shapes).
          const pid = p > 0 && r() < 0.1 ? '' : id, ptime = !isLate && p > 0 && r() < 0.1 ? (t += 1 + Math.floor(r() * 3)) : isLate ? placeUs : t;
          if (!isLate) src = ptime;
          push(ptime, price + (side > 0 ? p : -p), size, side, (r() < cancel ? FLAG.CANCELLED : 0) | (isLate ? FLAG.LATE : 0) | (r() < 0.01 ? FLAG.CORRECTED : 0), isLate ? srcUs : null, pid, r() < 0.5);
        }
      }
      while (tape.meta.size > keep) tape.meta.delete(tape.meta.keys().next().value);
    },
    get clock() { return tape.length ? tape.time[tape.length - 1] : t0; },
  };
}


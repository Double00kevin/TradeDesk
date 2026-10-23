// Dynamic POC as a rule / alert output (DEFINITIONS B4; register row Dynamic POC): the chart study `dpoc`'s calculation
// (src/desk/levels.ts sessionLevels developing values) without the chart. `levelContributions` is the one rule for which
// session a bar's volume belongs to — levels.ts uses this function too — and the POC / value area are `finishProfile`
// (core/profile.mjs). Pure; no DOM. Causal: the value at bar i uses bars ≤ i only.

import { finishProfile } from './profile.mjs';
import { FLAG } from './tape.mjs';

const CANCELLED = FLAG.CANCELLED;
/** A bar's last observation (µs): history bars end exclusive, tape bars at their last trade. */
const lastObs = b => b.history ? Math.max(b.start, b.end - 1) : Math.max(b.start, b.end);

/**
 * Each bar's volume per reset segment: a bar wholly inside one segment gives its whole footprint to it; a tape-built bar
 * crossing a boundary is split trade by trade; a history bar crossing one (no trade times) is left out (unsplit).
 * @param {any[]} bars @param {{ segmentOf: (us: number) => number, tape?: any }} o
 */
export function levelContributions(bars, o) {
  const out = [];
  bars.forEach((bar, i) => {
    const ka = o.segmentOf(bar.start), kb = o.segmentOf(lastObs(bar));
    const located = () => { let v = 0; for (const r of bar.fp.values()) v += r[0] + r[1] + r[2]; return v; };
    if (ka === kb) {
      const loc = located(), noPrice = bar.history ? bar.fpMissing || bar.volume > loc : bar.trades > 0 && !bar.fp.size;
      out.push({ i, key: kb, rows: bar.fp, noPrice, unlocated: noPrice ? Math.max(0, bar.volume - loc) : 0, unsplit: false });
    } else if (!bar.history && bar.first >= 0 && o.tape) {
      const t = o.tape, per = new Map();
      for (let j = bar.first; j <= bar.last && j < t.length; j++) {
        if (t.flags[j] & CANCELLED) continue;
        const k = o.segmentOf(t.time[j]); let m = per.get(k); if (!m) per.set(k, m = new Map());
        let r = m.get(t.tick[j]); if (!r) m.set(t.tick[j], r = [0, 0, 0]);
        const side = t.side[j]; r[side > 0 ? 1 : side < 0 ? 0 : 2] += t.size[j];
      }
      for (const [k, rows] of [...per].sort((x, y) => x[0] - y[0])) out.push({ i, key: k, rows, noPrice: false, unlocated: 0, unsplit: false });
    } else out.push({ i, key: kb, rows: new Map(), noPrice: false, unlocated: 0, unsplit: true });
  });
  return out;
}

/**
 * Developing POC / VAH / VAL at each bar: the profile of the segment the bar ends in, through that bar (sessionLevels'
 * developing values). @param {any[]} bars @param {{ segmentOf: (us: number) => number, tape?: any, valueArea?: number }} o
 */
export function developingProfile(bars, o) {
  const va = o.valueArea ?? 0.7, parts = levelContributions(bars, o), n = bars.length;
  const poc = new Array(n).fill(null), vah = new Array(n).fill(null), val = new Array(n).fill(null);
  const endKey = bars.map(b => o.segmentOf(lastObs(b)));
  const byKey = new Map(); for (const c of parts) { let l = byKey.get(c.key); if (!l) byKey.set(c.key, l = []); l.push(c); }
  for (const [key, list] of byKey) {
    const rows = new Map(); let total = 0;
    for (let j = 0; j < list.length; j++) {
      const c = list[j];
      if (!c.unsplit) for (const [t, r] of c.rows) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
      if ((j + 1 === list.length || list[j + 1].i !== c.i) && endKey[c.i] === key) {
        if (total > 0) { const f = finishProfile(rows, total, va); poc[c.i] = f.poc; vah[c.i] = f.vah; val[c.i] = f.val; }
        else { poc[c.i] = null; vah[c.i] = null; val[c.i] = null; }
      }
    }
  }
  return { poc, vah, val };
}

/** Rule-only study definitions (studylib RULE_STUDIES): no chart type of their own (the chart draws `dpoc` itself). */
export const DPOC_STUDY = {
  label: 'Dynamic POC — developing POC / value area of the trading session (the chart study\'s calculation)', place: 'overlay', input: 'bars', rule: true,
  outputs: [['poc', 'Dynamic POC'], ['vah', 'Value-area high'], ['val', 'Value-area low']], units: { poc: 'level', vah: 'level', val: 'level' },
  params: { va: [50, 95, 70, 'int'] },
  warmup: () => 0,
  compute: ({ bars, p, sessionOf, tape }) => developingProfile(bars, { segmentOf: sessionOf, tape, valueArea: p.va / 100 }),
};

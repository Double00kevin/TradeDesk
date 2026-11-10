// Container self-test input for the acceptance/flow suite: inserts synthetic sweeps into a SYNTHETIC fixture made by
// scripts/acceptance/make-fixture.mjs (the simulator's books are deep enough that its recordings rarely hold an aggressive
// order over three prices, so FL-SIG-SWEEPS would only ever compare 0 with 0). Never for a real recording, never acceptance.
//
//   node scripts/acceptance/checks/flow-fixture.mjs --runtime <fixture runtime> [--day 2026-10-12] [--key CME:ESZ6]
//
// For each of three receive times it inserts live `T` lines at their place in the hour segment (receive-time order):
//   1. a buy sweep by one aggressor order id over 4 prices ending 2 ticks above every price recorded so far, history rows included (a stop run);
//   2. a sell sweep by one aggressor order id over 3 prices inside the session range (a plain sweep);
//   3. a buy sweep without aggressor order ids, 3 prices at one exchange time (grouped by time and side).
// Passive order ids are left empty (no iceberg evidence). The day's derived files (seek indexes, keyframes) are removed.
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { decodeSegment, folderOf, segmentOrder } from '../lib/recording.mjs';
import { args } from '../lib/browser.mjs';

export async function injectSweeps({ runtime, day = '2026-10-12', key = 'CME:ESZ6', source = 'sim', tickSize = 0.25, atMinutes = [35, 50, 62] }) {
  const dir = join(runtime, 'live-store', day, source, folderOf(key));
  const segs = segmentOrder(await readdir(dir)), all = [];
  for (const s of segs) { const d = await decodeSegment(await readFile(join(dir, s.name))); all.push({ seg: s, lines: d.lines }); }
  const first = JSON.parse(all[0].lines.find(l => /"T"/.test(l)))[0], made = [];
  let high = null, low = null, last = null; const parsed = all.map(x => x.lines.map(l => JSON.parse(l)));
  const at = atMinutes.map(m => Math.floor(first / 60e6) * 60e6 + m * 60e6 + 123);
  const p = n => +(n * tickSize).toFixed(10), k = x => Math.round(x / tickSize);
  for (const [n, rx] of at.entries()) {
    high = null; low = null; for (const lines of parsed) for (const r of lines) if (r[0] < rx && (r[1] === 'T' || r[1] === 'TC') && (r[3] === 'U' || r[3] === 'H') && r[5] != null) { const t = k(r[5]); high = high == null ? t : Math.max(high, t); low = low == null ? t : Math.min(low, t); if (r[3] === 'U') last = t; }
    const src = rx - 300, rows = [];
    if (n === 0) for (let i = 0; i < 4; i++) rows.push(['T', key, 'U', src, p(high - 1 + i), 3 + i, 'B', 'SWEEP-A', '', '', rx, 0, 0, 0]);
    else if (n === 1) { const top = Math.min(last, high - 1); for (let i = 0; i < 3; i++) rows.push(['T', key, 'U', src, p(top - i), 2 + i, 'S', 'SWEEP-B', '', '', rx, 0, 0, 0]); }
    else for (let i = 0; i < 3; i++) rows.push(['T', key, 'U', src, p(Math.max(low + 1, last - 1) + i), 1 + i, 'B', '', '', '', rx, 0, 0, 0]);
    made.push({ rx, rows: rows.map(r => [r[4], r[5], r[6], r[7]]), stopRun: n === 0 });
    const hour = Math.floor(rx / 3600e6) % 24, x = all.find(y => y.seg.hour === hour), lines = parsed[all.indexOf(x)];
    let j = lines.findIndex(r => r[0] > rx); if (j < 0) j = lines.length;
    lines.splice(j, 0, ...rows.map(r => [rx, ...r]));
  }
  for (const [i, x] of all.entries()) await writeFile(join(dir, x.seg.name), gzipSync(parsed[i].map(r => JSON.stringify(r)).join('\n') + '\n'));
  for (const f of await readdir(dir)) if (f.endsWith('.idx.json')) await rm(join(dir, f));
  await rm(join(runtime, 'live-store-derived', day), { recursive: true, force: true });
  return { key, inserted: made, note: 'synthetic sweeps in a synthetic fixture — harness self-test only, never acceptance' };
}

if (process.argv[1]?.endsWith('flow-fixture.mjs')) {
  const a = args();
  if (!a.runtime) { console.error('usage: flow-fixture.mjs --runtime <fixture runtime> [--day YYYY-MM-DD] [--key EX:SYM]'); process.exit(2); }
  console.log(JSON.stringify(await injectSweeps({ runtime: resolve(a.runtime), day: a.day, key: a.key }), null, 2));
}

// Container self-test input for the looks suite's TD Reload / TD Wall views (checks/looks.mjs findBook): plants one TD Wall and
// one TD Reload band in a SYNTHETIC fixture made by scripts/acceptance/make-fixture.mjs (the simulator's books never hold a level
// ≥ 5 × the median for 10 s, nor remove and refill one twice in a minute, so those looks would only ever show "nothing"). Never
// for a real recording, never acceptance.
//
//   node scripts/acceptance/checks/book-fixture.mjs --runtime <fixture runtime> [--day 2026-10-12] [--wall-key CME:ESZ6 --wall-at 15:00]
//        [--reload-key CME:NQZ6 --reload-at 16:45]   (UTC receive times)
//
// Wall: a bid level 2 ticks below the lowest best bid of the next 45 s shows 8,000 contracts (MBP `Q` lines every 250 ms, the
// simulator's own lines at that price removed) for 40 s, then 50 → a confirmed wall that ends "pulled" (MBP rule).
// Reload: an ask level 2 ticks above the highest best ask shows 3,000, is cut to 200 at +2 s and refilled to 2,900 at +3 s,
// cut to 150 at +20 s and refilled at +21.5 s (the second reload within 60 s: a band), cut to 100 at +40 s, refilled at +41 s,
// then held until +70 s and set to 300 → the band ends "inactive" a minute after its last reload. Derived files are removed.
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { decodeSegment, folderOf, segmentOrder } from '../lib/recording.mjs';
import { args } from '../lib/browser.mjs';

/** Replace the `Q` lines of (side, price) in [fromUs, toUs] of one instrument's day by `plan` [[receive µs, size]…]. */
async function plant({ runtime, day, source, key, side, price, fromUs, toUs, plan }) {
  const dir = join(runtime, 'live-store', day, source, folderOf(key)), segs = segmentOrder(await readdir(dir));
  const files = []; for (const s of segs) { const d = await decodeSegment(await readFile(join(dir, s.name))); files.push({ seg: s, rows: d.lines.map(l => JSON.parse(l)) }); }
  let removed = 0;
  for (const f of files) f.rows = f.rows.filter(r => { const drop = r[1] === 'Q' && r[3] === side && r[4] === price && r[0] >= fromUs && r[0] <= toUs; if (drop) removed++; return !drop; });
  for (const [rx, size] of plan) {
    const hour = Math.floor(rx / 3600e6) % 24, f = files.find(x => x.seg.hour === hour); if (!f) throw Error('no segment for hour ' + hour);
    let j = f.rows.findIndex(r => r[0] > rx); if (j < 0) j = f.rows.length;
    f.rows.splice(j, 0, [rx, 'Q', key, side, price, size, Math.max(1, Math.round(size / 40)), 0, 'S', 'U', rx - 50]);
  }
  for (const f of files) await writeFile(join(dir, f.seg.name), gzipSync(f.rows.map(r => JSON.stringify(r)).join('\n') + '\n'));
  for (const n of await readdir(dir)) if (n.endsWith('.idx.json')) await rm(join(dir, n));
  return { removed, inserted: plan.length };
}
/** Best bid / ask prices from the BB lines in [fromUs, toUs]: { minBid, maxBid, minAsk, maxAsk }. */
async function bestRange({ runtime, day, source, key, fromUs, toUs }) {
  const dir = join(runtime, 'live-store', day, source, folderOf(key)), out = { minBid: Infinity, maxBid: -Infinity, minAsk: Infinity, maxAsk: -Infinity };
  for (const s of segmentOrder(await readdir(dir))) {
    const d = await decodeSegment(await readFile(join(dir, s.name)));
    for (const l of d.lines) { if (!l.includes('"BB"')) continue; const r = JSON.parse(l); if (r[1] !== 'BB' || r[4] == null || r[0] < fromUs || r[0] > toUs) continue; if (r[3] === 'B') { out.minBid = Math.min(out.minBid, r[4]); out.maxBid = Math.max(out.maxBid, r[4]); } else { out.minAsk = Math.min(out.minAsk, r[4]); out.maxAsk = Math.max(out.maxAsk, r[4]); } }
  }
  return out;
}

export async function plantBookFeatures({ runtime, day = '2026-10-12', source = 'sim', wallKey = 'CME:ESZ6', wallAt = '15:00', reloadKey = 'CME:NQZ6', reloadAt = '16:45', tickSize = 0.25 }) {
  const at = hm => Date.parse(day + 'T' + hm + ':00Z') * 1000, p = n => +(n.toFixed(10)), out = {};
  { // wall
    const t0 = at(wallAt), r = await bestRange({ runtime, day, source, key: wallKey, fromUs: t0 - 5e6, toUs: t0 + 45e6 }), price = p(r.minBid - 2 * tickSize);
    if (Math.round((r.maxBid - price) / tickSize) > 9) throw Error('best bid moves too much for a wall at ' + wallAt);
    const plan = []; for (let t = t0; t <= t0 + 40e6; t += 250e3) plan.push([t, 8000]); plan.push([t0 + 40.25e6, 50]);
    out.wall = { key: wallKey, side: 'bid', price, from: new Date(t0 / 1000).toISOString(), ...(await plant({ runtime, day, source, key: wallKey, side: 'B', price, fromUs: t0 - 1e6, toUs: t0 + 41e6, plan })) };
  }
  { // reload
    const t1 = at(reloadAt), r = await bestRange({ runtime, day, source, key: reloadKey, fromUs: t1 - 5e6, toUs: t1 + 75e6 }), price = p(r.maxAsk + 2 * tickSize);
    const size = s => s < 2 ? 3000 : s < 3 ? 200 : s < 20 ? 2900 : s < 21.5 ? 150 : s < 40 ? 2800 : s < 41 ? 100 : s < 70 ? 2900 : 300;
    const plan = []; for (let s = 0; s <= 70; s += 0.25) plan.push([t1 + Math.round(s * 1e6), size(s)]);
    out.reload = { key: reloadKey, side: 'ask', price, from: new Date(t1 / 1000).toISOString(), ...(await plant({ runtime, day, source, key: reloadKey, side: 'A', price, fromUs: t1 - 1e6, toUs: t1 + 71e6, plan })) };
  }
  await rm(join(runtime, 'live-store-derived', day), { recursive: true, force: true });
  return { ...out, note: 'synthetic book features in a synthetic fixture — harness self-test only, never acceptance' };
}

if (process.argv[1]?.endsWith('book-fixture.mjs')) {
  const a = args();
  if (!a.runtime) { console.error('usage: book-fixture.mjs --runtime <fixture runtime> [--day YYYY-MM-DD] [--wall-key K --wall-at HH:MM] [--reload-key K --reload-at HH:MM]'); process.exit(2); }
  console.log(JSON.stringify(await plantBookFeatures({ runtime: resolve(a.runtime), day: a.day, wallKey: a.wallKey, wallAt: a.wallAt, reloadKey: a.reloadKey, reloadAt: a.reloadAt }), null, 2));
}

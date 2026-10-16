// Offline acceptance checks for the Windows workflow checkpoint (docs/ACCEPTANCE_CHECKPOINT.md, part A):
// recording → replay → seek / restart / reopen → chart values (bars, footprint, VWAP, Deep Delta) →
// Pattern Builder run → export / journal record. Runs the desk's own server code in this Node process
// with a scratch runtime; it starts no desk, hub, bridge, browser or provider, and never writes to the
// real runtime. Input is either
//   --lines <file.ndjson>      one [receiveUs, line] per line, recorded here by the real Recorder, or
//   --recordings <live-store>  a desk recordings folder: the hour files of the range are copied (read only), or
//   --simulate <rate>          the desk simulator recorded here (synthetic corrections at <rate>; source sim, keys CME:ESZ6,CME:NQZ6,
//                              2026-10-06 13:00–15:20 UTC with a restart, a missing hour and a GAP).
// Usage (PowerShell or bash, from the repository root):
//   node scripts/desk/checkpoint-offline.mjs --lines <f> --source rithmic
//        --keys CME:ESZ6,CME:NQZ6 --from 2026-10-06T01:20:00Z --to 2026-10-06T02:50:00Z --out <dir> [--label text]
// Writes <out>/results.json and <out>/summary.txt; exit code 0 only when every check passes.
import { mkdir, writeFile, readFile, copyFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import '../../tests/helpers/ts.mjs';
import { DeskService } from '../../server/desk/service.mjs';
import { readRange, hourFile } from '../../server/desk/recorder.mjs';
import { recordLines, recordSimulated } from '../../tests/helpers/replay-fixtures.mjs';
import { segmentStart } from '../../src/core/session.mjs';
import { vwapConfig } from '../../src/core/vwap.mjs';
import { deepDelta } from '../../src/core/deepdelta.mjs';
import { evaluateRule, PATTERN_VERSION } from '../../src/core/pattern.mjs';
import { cleanAnalysis } from '../../server/desk/journal-store.mjs';

const { BarBuilder } = await import('../../src/desk/bars.ts');
const { MarketStore } = await import('../../src/desk/store.ts');
const studies = await import('../../src/desk/studies.ts');
const { captureRun, finishRun, replayRewound, snapshotReport, snapshotRecord } = await import('../../src/desk/backtest.ts');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const out = resolve(arg('out', 'checkpoint-out')), source = arg('source', 'rithmic'), keys = arg('keys', 'CME:ESZ6').split(',');
const fromUs = Date.parse(arg('from')) * 1000, toUs = Date.parse(arg('to')) * 1000, label = arg('label', '');
if (!(fromUs > 0 && toUs > fromUs)) throw Error('--from and --to (ISO times) are required');
await mkdir(out, { recursive: true });
const runtime = join(out, 'runtime'), store = join(runtime, 'live-store');
const results = [], timings = {}, check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail: typeof detail === 'string' ? detail.slice(0, 1500) : JSON.stringify(detail).slice(0, 1500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name); };
const time = async (name, f) => { const t = performance.now(); try { return await f(); } finally { (timings[name] ??= []).push(Math.round(performance.now() - t)); } };
const desk = () => new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });

// ---- 1. the recording ------------------------------------------------------------------------------
if (arg('lines')) {
  const text = await readFile(arg('lines'), 'utf8'), lines = text.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(([t]) => t >= fromUs && t <= toUs);
  await time('record', () => recordLines(store, lines, source));
} else if (arg('simulate') != null) { // the desk's simulator recorded by the real Recorder (synthetic trade corrections, a desk restart, a missing hour and a GAP)
  await time('record', () => recordSimulated(store, { corrections: Number(arg('simulate')) || 0 }));
} else if (arg('recordings')) {
  const src = resolve(arg('recordings')); let files = 0;
  // Only the day folders around the range (a day either side), not the whole 30-day store.
  const dayOf = us => new Date(us / 1000).toISOString().slice(0, 10), lo = dayOf(fromUs - 86400e6), hi = dayOf(toUs + 86400e6);
  for (const day of (await readdir(src)).filter(d => d >= lo && d <= hi)) for (const key of keys) {
    const folder = p => join(hourFile(p, day, source, key, 0), '..'), dir = folder(src); let names = [];
    try { names = await readdir(dir); } catch { continue; }
    for (const n of names) { await mkdir(folder(store), { recursive: true }); await copyFile(join(dir, n), join(folder(store), n)); files++; }
  }
  check('recordings found for the range (copied read-only into the scratch runtime)', files > 0, files + ' hour files');
} else throw Error('--lines, --simulate or --recordings is required');
const inventory = {};
for (const key of keys) {
  const lines = []; for await (const l of readRange(store, source, key, fromUs, toUs)) lines.push(l);
  const by = {}; for (const l of lines) by[l[1]] = (by[l[1]] || 0) + 1;
  inventory[key] = { lines: lines.length, byType: by, firstUs: lines[0]?.[0] ?? null, lastUs: lines.at(-1)?.[0] ?? null, gaps: lines.filter(l => l[1] === 'GAP').map(l => l[0]) };
}
check('every instrument has trades in the range', keys.every(k => (inventory[k].byType.T || 0) + (inventory[k].byType.TC || 0) > 0), inventory);
const firstUs = Math.min(...keys.map(k => inventory[k].firstUs)), lastUs = Math.max(...keys.map(k => inventory[k].lastUs));
// Clocks: five spread over the data, one exactly at a recorded receive time (a tie at the cutoff), one just after a GAP.
const tieLine = await (async () => { for await (const l of readRange(store, source, keys[0], fromUs, toUs)) if (l[0] > firstUs + (lastUs - firstUs) * 0.6 && l[1] === 'T') return l; return null; })();
const clocks = [0.15, 0.35, 0.5, 0.75, 0.95].map(f => Math.round(firstUs + (lastUs - firstUs) * f));
if (tieLine) clocks.push(tieLine[0]);
const gap = keys.flatMap(k => inventory[k].gaps).find(g => g > firstUs && g < lastUs); if (gap) clocks.push(gap + 1);
clocks.sort((a, b) => a - b);

// ---- 2. what a window derives from a market (charts, studies, tooltips' bar quality) -------------------
const storeOf = (d, id) => { const m = d.markets.get(id); const s = new MarketStore(id); s.snapshot(d.snapshotMessage(m)); return s; };
function derived(s) {
  const seg = start => segmentStart(s.inst.exchange, start / 1000), o = {};
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'tick', count: 100 }, { kind: 'renko', ticks: 4 }]) {
    const b = new BarBuilder(spec, s.sessionStart); b.update(s.tape); const bars = b.bars, tape = s.tape;
    o[JSON.stringify(spec)] = {
      bars: bars.map(x => [x.start, x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.trades, x.corrected, x.late, [...x.fp]]),
      vwapSession: studies.vwap(bars, seg, [1, 2]), profile: studies.profile(bars), quality: bars.map(x => studies.barQuality(x)),
      vwapRolling: vwapConfig(bars, tape, { mode: 'minutes', value: 5, bands: [1] }), vwapOrders: vwapConfig(bars, tape, { mode: 'orders', value: 50, bands: [1] }),
      vwapAnchored: vwapConfig(bars, tape, { mode: 'anchored', anchorUs: firstUs, bands: [2] }),
      ddClassic: deepDelta(bars, tape, { mode: 'classic', input: 'volume' }), ddRanges: deepDelta(bars, tape, { mode: 'ranges', input: 'aggregate', ranges: [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 0 }, { enabled: true, min: 0, max: 0 }] }),
    };
  }
  return JSON.stringify(o);
}
const digestsOf = (d, ids) => ids.map(id => d.markets.get(id).stateDigest());
const sameAll = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---- 3. replay, seek, restart, reopen, cut recording ------------------------------------------------
const range = { source, keys, fromUs, toUs };
const d1 = desk(), o1 = await time('open', () => d1.openReplay(range));
check('replay opens over the range with its coverage stated', o1.ids.length === keys.length, { missing: o1.missing, coverage: o1.coverage });
const base = {};
for (const C of clocks) {
  await time('seek forward', () => d1.controlReplay({ id: o1.id, action: 'seek', value: C }));
  base[C] = { digests: digestsOf(d1, o1.ids), derived: o1.ids.map(id => derived(storeOf(d1, id))), at: storeOf(d1, o1.ids[0]).replayAt };
}
// Seek back to each clock from the end (checkpoint restore) — identical state and chart values.
await d1.controlReplay({ id: o1.id, action: 'seek', value: toUs });
let backOk = true, backDiff = null;
for (const C of [...clocks].reverse()) {
  await time('seek back', () => d1.controlReplay({ id: o1.id, action: 'seek', value: C }));
  const dg = digestsOf(d1, o1.ids), dv = o1.ids.map(id => derived(storeOf(d1, id)));
  if (!sameAll(dg, base[C].digests) || !sameAll(dv, base[C].derived)) { backOk = false; backDiff ??= new Date(C / 1000).toISOString(); }
}
check('seeking back to each clock (from the end) gives the identical market state and chart values', backOk, backDiff || clocks.length + ' clocks');
// A fresh desk seeking straight to each clock (restart) — identical.
const d2 = desk(), o2 = await d2.openReplay(range); let restartOk = true, restartDiff = null;
for (const C of clocks) { await time('restart seek', () => d2.controlReplay({ id: o2.id, action: 'seek', value: C })); if (!sameAll(digestsOf(d2, o2.ids), base[C].digests) || !sameAll(o2.ids.map(id => derived(storeOf(d2, id))), base[C].derived)) { restartOk = false; restartDiff ??= C; } }
check('a restarted desk reaches the identical state at each clock', restartOk, restartDiff ? new Date(restartDiff / 1000).toISOString() : clocks.length + ' clocks');
// Reopen: persist (as the desk does at shutdown), then a new desk reopens the saved replay — with its checkpoint and, separately
// (another saved replay), without one, rebuilt from the range start.
const Cr = clocks[Math.floor(clocks.length / 2)];
for (const withCheckpoint of [true, false]) {
  const dp = desk(), op = await dp.openReplay(range);
  await dp.controlReplay({ id: op.id, action: 'seek', value: Cr }); await dp.persistReplays();
  for (const r of dp.replays.values()) r.session.close();
  const d3 = desk(), saved = (await d3.savedReplays()).find(x => x.group === op.group);
  if (!withCheckpoint) await d3.removeDurableCheckpoint(saved.group);
  const name = 'reopen of a saved replay ' + (withCheckpoint ? 'from its on-disk checkpoint' : 'rebuilt from the range start') + ' gives the identical state and chart values at its position';
  try {
    const re = await time('reopen ' + (withCheckpoint ? 'with checkpoint' : 'rebuilt'), () => d3.reopenReplay(saved));
    check(name, re.clockUs === Cr && sameAll(digestsOf(d3, re.ids), base[Cr].digests) && sameAll(re.ids.map(id => derived(storeOf(d3, id))), base[Cr].derived), { clock: new Date(re.clockUs / 1000).toISOString(), checkpoint: re.checkpoint });
  } catch (e) { check(name, false, 'error: ' + e.message); }
  for (const r of d3.replays.values()) { clearTimeout(r.durableTimer); await r.durableWrite; r.session.close(); }
}
// No future data: a recording cut at C (only lines received at or before C, written by the real Recorder) gives the same at C.
let cutOk = true, cutDiff = null;
for (const C of clocks) {
  const cutRuntime = join(out, 'cut-' + C), lines = [];
  for (const key of keys) for await (const l of readRange(store, source, key, fromUs, C)) lines.push([l[0], l.slice(1)]);
  lines.sort((a, b) => a[0] - b[0]);
  await recordLines(join(cutRuntime, 'live-store'), lines, source);
  const dc = new DeskService({ runtime: cutRuntime, bridgeExe: 'none', bridgeConfig: 'none' }), oc = await dc.openReplay(range);
  await dc.controlReplay({ id: oc.id, action: 'seek', value: C });
  if (!sameAll(digestsOf(dc, oc.ids), base[C].digests) || !sameAll(oc.ids.map(id => derived(storeOf(dc, id))), base[C].derived)) { cutOk = false; cutDiff ??= C; }
  for (const r of dc.replays.values()) r.session.close();
}
check('no future data: at each clock the replay equals a recording cut at that clock — market state, bars, footprint, VWAP (session/rolling/orders/anchored), Deep Delta, profile', cutOk, cutDiff ? new Date(cutDiff / 1000).toISOString() : clocks.length + ' clocks');

// ---- 4. analysis at a clock: VWAP against a tape scan, a Pattern Builder run, export, journal record, rewind -------
const Ca = clocks[clocks.length - 2];
await d1.controlReplay({ id: o1.id, action: 'seek', value: Ca });
const s = storeOf(d1, o1.ids[0]), b1 = new BarBuilder({ kind: 'time', seconds: 60 }, s.sessionStart); b1.update(s.tape);
{ const r = vwapConfig(b1.bars, s.tape, { mode: 'minutes', value: 5, bands: [1] }), k = r.mid.length - 1, last = b1.bars[k].last, t = s.tape, te = t.time[last];
  let pv = 0, q = 0, p2 = 0; for (let i = 0; i <= last; i++) if (!(t.flags[i] & 8) && t.size[i] > 0 && t.time[i] > te - 300e6) { pv += t.tick[i] * t.size[i]; q += t.size[i]; p2 += t.tick[i] ** 2 * t.size[i]; }
  const m = pv / q, covered = t.time[0] <= te - 300e6;
  check('rolling 5-minute VWAP at the last bar equals a direct tape scan (or is unknown when the window is not covered)', covered ? Math.abs(r.mid[k] - m) < 1e-9 * m && Math.abs(r.upper[0][k] - m - Math.sqrt(Math.max(0, p2 / q - m * m))) < 1e-6 : r.mid[k] === null, { mid: r.mid[k], scan: m, covered }); }
const rule = { version: PATTERN_VERSION, name: 'checkpoint', trigger: 'every', expr: { k: 'cmp', op: '>', a: { k: 'field', f: 'close', off: 0 }, b: { k: 'study', s: 'vwapx', p: { mode: 'minutes', value: 15 }, off: 0 } } };
const req = captureRun({ rule, resolveRule: () => null, ruleName: 'close above 15m VWAP', ruleId: null, revision: null, market: s.id, inst: s.inst, spec: '1m', historyDays: 0,
  opts: { direction: 1, horizon: 2, minGap: 1, splitUs: null }, ctx: { sessionOf: st => segmentStart(String(s.inst.exchange), st / 1000), periodUs: 60e6, signals: [], tape: s.tape, exchange: String(s.inst.exchange) }, replayAt: s.replayAt });
const run = await time('pattern run', () => finishRun(req, b1.bars, Date.now()));
const report = snapshotReport(run), record = snapshotRecord(run);
await writeFile(join(out, 'pattern-report.json'), JSON.stringify(report.json, null, 1)); await writeFile(join(out, 'pattern-report.csv'), report.csv ?? '');
let clean = null; try { clean = cleanAnalysis(record); } catch (e) { clean = { error: e.message }; }
await writeFile(join(out, 'journal-record.json'), JSON.stringify(clean, null, 1));
check('Pattern Builder run at the clock: hits only before the clock; export names the replay position; journal record validates (no fills, not P&L)',
  report.json.hits.every(h => Date.parse(h.time) * 1000 < Ca) && report.json.coverage.replayPosition?.lines === s.replayAt?.lines && !clean.error && clean.kind === 'analysis',
  { hits: report.json.hits.length, results: report.json.results?.all, coverage: report.json.coverage, flags: run.run.flags });
await d1.controlReplay({ id: o1.id, action: 'seek', value: clocks[0] });
check('rewinding before the run clears it (position ' + run.replayAt?.lines + ' → ' + storeOf(d1, o1.ids[0]).replayAt?.lines + ')', replayRewound(run, storeOf(d1, o1.ids[0]).replayAt));

for (const d of [d1, d2]) for (const r of d.replays.values()) { clearTimeout(r.durableTimer); await r.durableWrite; r.session.close(); }
const summary = { label, node: process.version, platform: process.platform, source, keys, range: [new Date(fromUs / 1000).toISOString(), new Date(toUs / 1000).toISOString()], clocks: clocks.map(c => new Date(c / 1000).toISOString()),
  inventory, passed: results.filter(r => r.ok).length, total: results.length, timingsMs: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, { n: v.length, max: Math.max(...v), total: v.reduce((a, b) => a + b, 0) }])),
  memoryMB: Math.round(process.memoryUsage().rss / 1048576), results };
await writeFile(join(out, 'results.json'), JSON.stringify(summary, null, 1));
await writeFile(join(out, 'summary.txt'), [label, `${summary.passed}/${summary.total} checks passed · node ${process.version} on ${process.platform}`, ...results.map(r => (r.ok ? 'PASS ' : 'FAIL ') + r.name)].join('\n') + '\n');
console.log(`${summary.passed}/${summary.total}`);
process.exit(summary.passed === summary.total ? 0 : 1);

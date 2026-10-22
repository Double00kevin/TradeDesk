// Times each step of one instrument's history merge (Market.mergeHistory) and the snapshot that follows, at the real scale
// of a busy day, and the heap it uses. The window's rows and the tape are fed through Market.apply, as the hub does.
//
//   node --expose-gc scripts/bench/backfill-steps.mjs [n=1400000] [mode=start|gap] [ids=0]
//
// mode start: a desk start (empty tape, the whole day back-filled); gap: a recovery late in the day (75% of the day on
// the tape, a 25% hole back-filled). ids=1 gives every trade a source trade id (the simulator's lines; Rithmic sends none),
// so the trade-id table holds every row.
// Steps measured with `Market.mergeProfile` (each step's longest single piece, i.e. the longest time the event loop could
// not run). Offline only.
import { Market } from '../../server/desk/market.mjs';
import { backfillScenario } from '../../tests/helpers/backfill-day.mjs';

const n = Number(process.argv[2] || 1_400_000), mode = process.argv[3] || 'start', ids = process.argv[4] === '1';
const fromUs = Date.parse('2026-10-20T22:00:00Z') * 1000, key = 'CME:MNQZ6';
const MB = b => Math.round(b / 1048576);
const heap = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed; };
const buffers = () => { globalThis.gc?.(); return process.memoryUsage().arrayBuffers; };
const hole = mode === 'gap' ? Math.round(n * 0.25) : undefined, tape = mode === 'gap' ? n - hole - 3000 : 0;
const s = backfillScenario({ key, fromUs, n, tape, hole, historyFrom: mode === 'gap' ? Math.max(0, tape - 2000) : 0 });
const withId = (line, k) => ids ? [...line, 'X' + k] : line;
const m = new Market(key); m.source = 'rithmic'; m.sessionStart = fromUs; m.sawHistoryMarker = true;
for (let k = 0; k < s.live.length; k++) m.apply(withId(s.live.at(k), k));
m.openHistoryWindow(m.tape.length, 100);
const heap0 = heap(), buf0 = buffers();
for (let k = 0; k < s.during.length; k++) m.apply(withId(s.during.at(k), s.openAt + k));
for (let k = 0; k < s.history.length; k++) m.apply(s.history.at(k));
const heapRows = heap(), bufRows = buffers();
let peak = 0; const peakTimer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 5);
let profile = null; m.mergeProfile = p => { profile = p; };
const t = performance.now();
let inserted = m.mergeHistoryAsync ? await m.mergeHistoryAsync(100, 0) : m.mergeHistory(100, 0);
const mergeMs = performance.now() - t;
clearInterval(peakTimer);
const t1 = performance.now(); const text = JSON.stringify({ t: 'snapshot', ...m.snapshot() }); const snapMs = performance.now() - t1;
console.log(`${key} ${mode} n=${n.toLocaleString()} ids=${ids ? 'every trade' : 'none'}: tape before ${tape.toLocaleString()} + ${s.during.length} live during, history rows ${s.history.length.toLocaleString()}, inserted ${inserted.toLocaleString()}, tape after ${m.tape.length.toLocaleString()}`);
console.log(`merge total ${Math.round(mergeMs)} ms` + (profile ? ` · longest piece ${Math.round(profile.longestMs)} ms · steps (longest piece each, ms) ${JSON.stringify(Object.fromEntries(Object.entries(profile.steps).map(([k, v]) => [k, Math.round(v)])))}` : ''));
console.log(`snapshot build + JSON ${Math.round(snapMs)} ms (${MB(text.length)} MB)`);
console.log(`window rows: V8 heap ${MB(heapRows - heap0)} MB (${Math.round((heapRows - heap0) / s.history.length)} B/row) + typed arrays ${MB(bufRows - buf0)} MB (${Math.round((bufRows - buf0) / s.history.length)} B/row) · V8 heap peak during merge ${MB(Math.max(peak, profile?.heapMax || 0))} MB · after: heap ${MB(heap())} MB, typed arrays ${MB(buffers())} MB (tape capacity ${m.tape.time.length.toLocaleString()} rows)`);

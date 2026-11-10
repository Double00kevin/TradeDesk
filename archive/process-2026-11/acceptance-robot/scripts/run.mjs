// Final acceptance — automated correctness checks on a recorded day (docs/ACCEPTANCE.md, RUNBOOK "Final acceptance").
//
// Drives the RUNNING desk in its own browser profile (never Kevin's): opens a replay of the recording, seeks to the target,
// builds the check panels in its own layout, reads what the desk displays through the read-only hook (?acceptance=1), and
// compares it with values re-derived from the recording files by scripts/acceptance/lib (never desk code). Writes
// runtime/acceptance/<date>/run-<time>/report.json + report.md + screens/. Restores what it changed (closes its replay,
// removes instruments it added to the watch list) and says so in the report.
//
//   node scripts/acceptance/run.mjs --channel chrome [--url http://127.0.0.1:8740] [--day 2026-10-12] [--source rithmic]
//        [--at "2026-10-12 11:58:00"] (Chicago time) [--keys CME:ESZ6,CME:NQZ6,…] [--primary CME:ESZ6] [--label desk|container]
//        [--store <live-store folder>] [--executable <chromium>] [--headless] [--out <folder>] [--suite charts,flow[,…]]
//   node scripts/acceptance/run.mjs --print-expected charts [--at …] [--primary …]   expected values of that suite's manual steps (no browser)
// --suite looks: one screenshot per PROJECT row whose manual step is a look, set up on the same replay, plus looks.md (status LOOK,
// never PASS: the PM decides; checks/looks.mjs; [--looks F07.01,E04,…] only those).
// --suite charts also takes [--two-at "<Chicago time>"] (target of its two-session replay; default --at), [--charts fn,…] (only those
// check functions) and, container only, [--perturb-charts <id,…|all>] (its second batch's expected values changed on purpose: each must FAIL).
// --label defaults to "desk" on Windows and "container" elsewhere; a container / fixture report is never acceptance.
import { writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { totalmem } from 'node:os';
import { getHeapStatistics } from 'node:v8';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, launch, openDesk, request, hook, waitFor, Changes, runFolder, sleep } from './lib/browser.mjs';
import { readRecords, recordedKeys, tapeFrom, bboFrom } from './lib/recording.mjs';
import { zoneTime, sessionStartUs, sessionTotals, timeBars, thresholdBars, valueArea, volumeProfile, tpoProfile, tapeDigest, toTick } from './lib/expect.mjs';
import { ROWS, CHECKS } from './matrix.mjs';
import { SUITE as chartsSuite } from './checks/charts.mjs';
import * as flowSuite from './checks/flow.mjs';
import { runPlatform } from './checks/platform.mjs';
import { runPlatformFinal } from './checks/platform-final.mjs';
import * as studiesSuite from './checks/studies.mjs';
import { SUITE as looksSuite } from './checks/looks.mjs';

/** Check suites run after the core checks with --suite a,b (default: none — the core run is unchanged), on the same replay, panels and expected tape. */
const SUITES = { charts: chartsSuite, flow: flowSuite, studies: studiesSuite, looks: looksSuite };
/** Suites that run on their own (--suite <name> alone, or --print-expected <name>): their own replays and checks. */
const STANDALONE = { platform: a => runPlatform(a), 'platform-live': a => runPlatform(a, { live: true }), 'platform-final': a => runPlatformFinal(a) };

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'];
const STAT_ROWS = ['volume', 'delta', 'trades', 'orders', 'buy', 'sell', 'unknown', 'maxDelta', 'minDelta'];

/** "2026-10-12 11:58:00" (Chicago) → µs. */
export function chicagoUs(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text).trim()); if (!m) throw Error('--at must be "YYYY-MM-DD HH:MM[:SS]" (Chicago time)');
  return zoneTime({ y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) });
}

/** One check result. */
const result = (id, instrument, status, detail = {}) => ({ id, rows: ROWS.filter(r => r[3].includes(id)).map(r => r[0]), instrument, status, ...detail });

/** Compare the last `n` values of two series, aligned at their ends. Returns { compared, mismatches[] }. */
export function endAligned(shown, expected, n = Infinity, eq = (a, b) => a === b) {
  const k = Math.min(n, shown.length, expected.length), mismatches = [];
  for (let j = 1; j <= k; j++) { const a = shown[shown.length - j], b = expected[expected.length - j]; if (!eq(a, b)) mismatches.push({ fromEnd: j, shown: a, expected: b }); }
  return { compared: k, mismatches };
}

async function main() {
  const a = args();
  const own = STANDALONE[a.suite] ? a.suite : typeof a.printExpected === 'string' && STANDALONE[a.printExpected] ? a.printExpected : null;
  if (own) return STANDALONE[own](a);
  if (a.printExpected) { if (!SUITES[a.printExpected]?.printExpected) throw Error('--print-expected <suite>: ' + [...Object.keys(SUITES), ...Object.keys(STANDALONE)].join(', ')); await SUITES[a.printExpected].printExpected(a); return; }
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  const url = a.url || 'http://127.0.0.1:8740', day = a.day || '2026-10-12', source = a.source || 'rithmic';
  const store = resolve(a.store || join(repo, 'runtime', 'live-store'));
  const { dir } = await runFolder(repo, 'run', a.out ? resolve(a.out) : null);
  if (a.perturb && label === 'desk') throw Error('--perturb is a harness self-test; never on a desk run');
  const suites = a.suite ? String(a.suite).split(',').filter(Boolean) : [];
  for (const n of suites) if (!SUITES[n]) throw Error('Unknown --suite ' + n + ' (known: ' + Object.keys(SUITES).join(', ') + ')');
  const report = { kind: 'acceptance-run', label, acceptance: label === 'desk', note: label === 'desk' ? 'Run on Kevin\'s desk' : 'OFFLINE HARNESS CHECK — NOT ACCEPTANCE (container / synthetic data)',
    startedAt: new Date().toISOString(), url, day, source, store, suites, checks: [], restore: null, errors: [] };
  const keys = a.keys ? String(a.keys).split(',') : (await recordedKeys(store, day, source, { busiestFirst: true })).slice(0, 12);
  if (!keys.length) throw Error('No recording for ' + day + ' / ' + source + ' under ' + store);
  const primary = a.primary || keys.find(k => /:ESZ?\w*$/.test(k) && !/MES/.test(k)) || keys[0];
  const dayUs = Date.parse(day + 'T00:00:00Z') * 1000, fromUs = dayUs, toUs = dayUs + 86400e6 - 1;
  const atUs = a.at ? chicagoUs(a.at) : chicagoUs(day + ' 11:58:00');
  Object.assign(report, { keys, primary, atUs, at: new Date(atUs / 1000).toISOString() });
  console.log('[run] ' + label + ' · ' + keys.length + ' instruments · target ' + report.at + ' · ' + dir);

  const context = await launch({ channel: a.channel || null, executable: a.executable || null, headless: Boolean(a.headless), profileDir: join(dir, 'profile') });
  let page, changes;
  try {
    page = await openDesk(context, url);
    changes = new Changes(page); report.before = await changes.snapshot();
    await page.evaluate(() => window.tradedesk.workspace.api.clear());

    // ---- replay open + seek (the desk's own protocol, as the Replay panel sends it) -----------------------------------------
    const t0 = Date.now();
    const opened = await request(page, 'replay-open', { source, keys, fromUs, toUs, speed: 1 });
    changes.openedReplay(opened.group);
    report.replay = { group: opened.group, openMs: Date.now() - t0, firstUs: opened.firstUs };
    const t1 = Date.now();
    const sought = await request(page, 'replay', { id: opened.ids[0], action: 'seek', value: atUs });
    report.replay.seekMs = Date.now() - t1; report.replay.clockUs = sought.clockUs;
    const idOf = Object.fromEntries(keys.map((k, i) => [k, opened.ids[i]]));
    const pid = idOf[primary];

    // ---- panels: one tab group, each panel shown in turn (a background tab draws nothing) --------------------------------------
    const specs = [
      ['time', 'chart', { config: { spec: { kind: 'time', seconds: 300 }, stats: { enabled: true, rows: STAT_ROWS }, profiles: [{ column: 'session', width: 90 }], panes: [{ study: 'volume', height: 0.12 }, { study: 'cvdh', height: 0.14 }] } }],
      ['footprint', 'chart', { config: { style: 'footprint', spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [] } }],
      ['tpo', 'chart', { config: { spec: { kind: 'time', seconds: 300 }, profiles: [{ column: 'tpo', width: 220 }], panes: [] } }],
      ['tick', 'chart', { config: { spec: { kind: 'tick', count: 500 }, stats: { enabled: true, rows: ['volume', 'trades'] }, profiles: [], panes: [] } }],
      ['volume', 'chart', { config: { spec: { kind: 'volume', size: 1000 }, stats: { enabled: true, rows: ['volume', 'trades'] }, profiles: [], panes: [] } }],
      ['dom', 'dom', { columns: ['pullstack', 'sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume', 'delta', 'orders', 'vwap'] }], ['tape', 'tape', {}],
    ];
    const panelId = {};
    for (const [name, kind, extra] of specs) {
      panelId[name] = await page.evaluate(([kind, state, first]) => { const ws = window.tradedesk.workspace; const ref = first ? undefined : { referencePanel: ws.api.panels[0].id, direction: 'within' }; return ws.add(kind, state, ref); }, [kind, { link: 'none', marketId: pid, ...extra }, name === 'time']);
    }
    // Every other instrument of the replay is shown in a Session stats panel, so the page holds (and checks) its market too.
    for (const k of keys.filter(k => k !== primary)) await page.evaluate(([state]) => { const ws = window.tradedesk.workspace; return ws.add('stats', state, { referencePanel: ws.api.panels[0].id, direction: 'within' }); }, [{ link: 'none', marketId: idOf[k] }]);
    const storeAt = async id => (await hook(page, 'stores')).find(s => s.id === id);
    await waitFor(async () => { const all = await hook(page, 'stores'); return Object.values(idOf).every(id => all.some(s => s.id === id && s.ready && s.replayAt?.clockUs === atUs)); }, { timeoutMs: 600_000, what: 'every replay market in the page at the target' }).catch(e => report.errors.push(e.message));
    await waitFor(async () => { const s = await storeAt(pid); return s?.ready && s.replayAt?.clockUs === atUs; }, { timeoutMs: 600_000, what: 'replay store at target' });

    const showAndRead = async name => {
      const id = panelId[name];
      await page.evaluate(id => window.tradedesk.workspace.api.getPanel(id)?.api.setActive(), id);
      const st = await storeAt(pid);
      await waitFor(async () => { const p = (await hook(page, 'panels')).find(x => x.id === id); return p?.visible && p.rendered?.ready && p.rendered.version >= st.version ? p : null; }, { timeoutMs: 120_000, what: name + ' drawn' });
      await sleep(400); // a second frame: inspection data written by the draw that follows the store version
      const p = (await hook(page, 'panels')).find(x => x.id === id);
      try { await page.locator('[data-panel-id="' + id + '"]').screenshot({ path: join(dir, 'screens', name + '.png') }); } catch (e) { report.errors.push('screenshot ' + name + ': ' + e.message); }
      return p;
    };
    const shown = {}; for (const [name] of specs) shown[name] = await showAndRead(name);
    report.panels = Object.fromEntries(Object.entries(shown).map(([k, p]) => [k, { id: p.id, kind: p.kind, rendered: p.rendered, config: p.config, dataKeys: Object.keys(p.data || {}) }]));

    // ---- expected side: the recording files ---------------------------------------------------------------------------------
    const stores = await hook(page, 'stores');
    const tick = stores.find(s => s.id === pid)?.tickSize;
    const sessionUs = sessionStartUs(atUs);
    const exp = {};
    for (const k of keys) {
      const { records, report: rr } = await readRecords(store, { source, key: k, fromUs, toUs: Math.min(toUs, atUs), types: TYPES });
      const tape = tapeFrom(records, atUs, { source });
      // Harness self-test only (--perturb): one expected print removed, so every check that reads it must FAIL.
      if (a.perturb && k === primary) { tape.rows.splice(tape.rows.length - 1, 1); report.perturbed = 'the last print of ' + k + ' removed from the expected side (harness self-test; results are not about the desk)'; }
      const st = stores.find(s => s.id === idOf[k]);
      exp[k] = { tape, bbo: k === primary ? bboFrom(records, atUs) : null, reader: rr, tickSize: st?.tickSize };
      // RP-CLOCK
      report.checks.push(result('RP-CLOCK', k, st?.replayAt?.clockUs === atUs ? 'PASS' : 'FAIL', { shown: st?.replayAt ?? null, expected: atUs }));
      // RP-TAPE
      if (!st?.tickSize) { report.checks.push(result('RP-TAPE', k, 'SKIP', { note: 'store not ready' })); continue; }
      const want = tapeDigest(tape.rows, st.tickSize), got = await hook(page, 'tapeDigest', [idOf[k]]);
      const same = got && ['n', 'volume', 'buy', 'sell', 'sumT', 'sumP', 'mix'].every(f => String(got[f]) === String(want[f]));
      report.checks.push(result('RP-TAPE', k, same ? 'PASS' : 'FAIL', { shown: got, expected: want, ambiguousGroups: tape.ambiguous, corrections: tape.corrections, damagedSegments: rr.damaged.length }));
      // RP-SESSION
      const tot = sessionTotals(tape.rows, sessionUs, st.tickSize), ses = st.session;
      const pairs = [['volume', ses.volume, tot.volume], ['buy', ses.buy, tot.buy], ['sell', ses.sell, tot.sell], ['trades', ses.trades, tot.trades],
        ['high', ses.high, tot.highTick], ['low', ses.low, tot.lowTick], ['open', ses.open, tot.open == null ? null : toTick(tot.open, st.tickSize)], ['last', st.last, tot.last == null ? null : toTick(tot.last, st.tickSize)]];
      const bad = pairs.filter(([, s, e]) => s !== e);
      report.checks.push(result('RP-SESSION', k, bad.length ? 'FAIL' : 'PASS', { sessionStart: new Date(sessionUs / 1000).toISOString(), compared: pairs.map(x => x[0]), mismatches: bad.map(([f, s, e]) => ({ field: f, shown: s, expected: e })) }));
    }

    const E = exp[primary], rows = E.tape.rows;
    // CH-TIMEBARS
    {
      const p = shown.time, stats = p.data?.stats, bars = timeBars(rows, 300, { tickSize: tick });
      if (!stats?.values) report.checks.push(result('CH-TIMEBARS', primary, 'SKIP', { note: 'statistics grid not drawn' }));
      else {
        const per = STAT_ROWS.map(key => ({ key, ...endAligned(stats.values[key] || [], bars.map(b => b[key])) }));
        const anchor = p.rendered?.rightTime === bars.at(-1)?.start;
        const ok = anchor && per.every(x => x.compared > 0 && !x.mismatches.length);
        report.checks.push(result('CH-TIMEBARS', primary, ok ? 'PASS' : 'FAIL', { lastBarStart: { shown: p.rendered?.rightTime, expected: bars.at(-1)?.start }, barsCompared: per[0].compared, mismatches: per.filter(x => x.mismatches.length).map(x => ({ key: x.key, first: x.mismatches.slice(0, 5) })) }));
      }
    }
    // CH-TICKBARS / CH-VOLBARS
    for (const [name, id, kind, n] of [['tick', 'CH-TICKBARS', 'trades', 500], ['volume', 'CH-VOLBARS', 'volume', 1000]]) {
      const p = shown[name], stats = p.data?.stats, bars = thresholdBars(rows, kind, n);
      if (!stats?.values) { report.checks.push(result(id, primary, 'SKIP', { note: 'statistics grid not drawn' })); continue; }
      const per = ['volume', 'trades'].map(key => ({ key, ...endAligned(stats.values[key] || [], bars.map(b => b[key])) }));
      report.checks.push(result(id, primary, per.every(x => x.compared > 0 && !x.mismatches.length) ? 'PASS' : 'FAIL', { barsShown: p.rendered?.bars, barsExpected: bars.length, barsCompared: per[0].compared, mismatches: per.filter(x => x.mismatches.length).map(x => ({ key: x.key, first: x.mismatches.slice(0, 5) })) }));
    }
    // CH-PROFILE
    {
      const col = shown.time.data?.col_session, va = valueArea(volumeProfile(rows, tick, { fromUs: sessionUs }), col?.va || 70);
      if (!col) report.checks.push(result('CH-PROFILE', primary, 'SKIP', { note: 'session profile column not drawn' }));
      else { const f = ['poc', 'vah', 'val', 'total'], bad = f.filter(k => col[k] !== va[k]); report.checks.push(result('CH-PROFILE', primary, bad.length ? 'FAIL' : 'PASS', { shown: col, expected: { poc: va.poc, vah: va.vah, val: va.val, total: va.total, pocTies: va.tied } })); }
    }
    // CH-CVD
    {
      const raw = shown.time.data?.cvdh; const vals = typeof raw === 'string' ? raw.split('|').filter(x => x !== '').map(Number) : null;
      const tot = sessionTotals(rows, sessionUs, tick);
      if (!vals?.length) report.checks.push(result('CH-CVD', primary, 'SKIP', { note: 'CVD pane not drawn' }));
      else report.checks.push(result('CH-CVD', primary, vals.at(-1) === tot.delta ? 'PASS' : 'FAIL', { shown: vals.at(-1), expected: tot.delta }));
    }
    // CH-FOOTPRINT
    {
      const fp = shown.footprint.data?.footprint;
      if (!fp?.bars?.length) report.checks.push(result('CH-FOOTPRINT', primary, 'SKIP', { note: 'footprint not drawn' }));
      else {
        const rt = typeof fp.rowTicks === 'number' ? fp.rowTicks : 1, bars = timeBars(rows, 300, { tickSize: tick });
        const nShown = shown.footprint.rendered?.bars, mism = []; let compared = 0;
        for (const b of fp.bars) {
          if (b.filter && b.filter !== 'off' && b.filter !== 'none') continue;
          const j = bars.length - (nShown - b.i); const eb = bars[j]; if (!eb) continue;
          const want = new Map(); for (const [k, c] of eb.cells) { const g = Math.floor(k / rt) * rt, w = want.get(g) || [0, 0, 0]; w[0] += c[0]; w[1] += c[1]; w[2] += c[2]; want.set(g, w); }
          const got = new Map((b.rows || []).map(r => [r[0], [r[1], r[2], r[3]]]));
          compared++;
          for (const g of new Set([...want.keys(), ...got.keys()])) { const x = got.get(g) || [0, 0, 0], y = want.get(g) || [0, 0, 0]; if (x.join() !== y.join()) mism.push({ bar: eb.start, row: g, shown: x, expected: y }); }
        }
        report.checks.push(result('CH-FOOTPRINT', primary, compared && !mism.length ? 'PASS' : compared ? 'FAIL' : 'SKIP', { rowTicks: rt, barsCompared: compared, mismatches: mism.slice(0, 10), mismatchCount: mism.length }));
      }
    }
    // CH-TPO
    {
      const t = shown.tpo.data?.tpo;
      if (!t?.rows) report.checks.push(result('CH-TPO', primary, 'SKIP', { note: 'TPO column not drawn' }));
      else {
        const prof = tpoProfile(rows, tick, { fromUs: t.anchorUs ?? sessionUs, periodSec: (t.periodUs || 1800e6) / 1e6 });
        const shownTpos = t.rows.reduce((s, r) => s + r[2], 0), shownPeriods = (t.periods || []).filter(p => p[4] > 0).length;
        const va = valueArea(prof.counts, t.settings?.vaPercent || 70, 'middle');
        const vaShown = t.va ? { vah: t.va.vah ?? t.va.high, val: t.va.val ?? t.va.low } : null;
        const checks = [['prices', t.rows.length, prof.prices], ['tpos', shownTpos, prof.tpos], ['periods', shownPeriods, prof.periods], ...(vaShown ? [['vah', vaShown.vah, va.vah], ['val', vaShown.val, va.val]] : []), ...(va.tied === 1 ? [['poc', t.poc, va.poc]] : [])];
        const bad = checks.filter(([, s, e]) => s !== e);
        report.checks.push(result('CH-TPO', primary, bad.length ? 'FAIL' : 'PASS', { anchor: t.anchorUs, compared: checks.map(c => c[0]), mismatches: bad.map(([f, s, e]) => ({ field: f, shown: s, expected: e })), pocTies: va.tied, shownVa: t.va }));
      }
    }
    // DOM-BBO / DOM-VWAP
    {
      const d = shown.dom, bbo = E.bbo, r = d.rendered || {};
      const want = { bid: bbo.bid == null ? null : toTick(bbo.bid, tick), ask: bbo.ask == null ? null : toTick(bbo.ask, tick) };
      report.checks.push(result('DOM-BBO', primary, r.bid === want.bid && r.ask === want.ask ? 'PASS' : 'FAIL', { shown: { bid: r.bid, ask: r.ask }, expected: want }));
      const vw = d.data?.vwap; const mid = typeof vw === 'string' && vw ? Number(vw.split('|')[0]) : null, tot = sessionTotals(rows, sessionUs, tick);
      if (mid == null || !Number.isFinite(mid)) report.checks.push(result('DOM-VWAP', primary, 'SKIP', { note: 'DOM VWAP not drawn in this layout' }));
      else { const e = tot.vwap / tick; const ok = Math.abs(mid - e) < 1e-6 || Math.abs(mid - tot.vwap) < 1e-6; report.checks.push(result('DOM-VWAP', primary, ok ? 'PASS' : 'FAIL', { shown: mid, expectedPrice: tot.vwap, expectedTicks: e })); }
    }
    // TAPE-NEWEST
    {
      const t = shown.tape.rendered || {}, st = stores.find(s => s.id === pid), last = rows.at(-1);
      if (!last || !st) report.checks.push(result('TAPE-NEWEST', primary, 'SKIP', { note: 'no prints for ' + primary + ' before the target (choose --primary with data)' }));
      else {
        const ok = t.newest === st.tapeLength - 1 && st.last === toTick(last.price, tick);
        report.checks.push(result('TAPE-NEWEST', primary, ok ? 'PASS' : 'FAIL', { shown: { newest: t.newest, tapeLength: st.tapeLength, last: st.last }, expected: { newest: rows.length - 1, last: toTick(last.price, tick) } }));
      }
    }

    // ---- WS-POPOUT: three panels in their own windows, then returned ---------------------------------------------------------
    {
      const names = ['time', 'dom', 'tape'], popped = [];
      for (const name of names) {
        const before = context.pages().length;
        await page.evaluate(id => window.tradedesk.workspace.popout(id), panelId[name]);
        await waitFor(async () => context.pages().length > before, { timeoutMs: 20_000, what: 'pop-out window for ' + name }).catch(() => null);
        popped.push(name);
      }
      await sleep(1500);
      const draws1 = Object.fromEntries((await hook(page, 'panels', [false])).map(p => [p.id, p]));
      await sleep(1500);
      const panels2 = await hook(page, 'panels', [false]), draws2 = Object.fromEntries(panels2.map(p => [p.id, p]));
      const wins = await hook(page, 'windows');
      const inChild = names.map(n => ({ name: n, window: draws2[panelId[n]]?.window, draws: [draws1[panelId[n]]?.rendered?.draws, draws2[panelId[n]]?.rendered?.draws], health: draws2[panelId[n]]?.health?.status }));
      for (const [i, pg] of context.pages().slice(1).entries()) { try { await pg.screenshot({ path: join(dir, 'screens', 'popout-' + (i + 1) + '.png') }); } catch { /* closing */ } }
      // Return: closing a pop-out window gives its panel back to the main window.
      for (const pg of context.pages().slice(1)) await pg.close().catch(() => {});
      await sleep(2000);
      const back = await hook(page, 'panels', [false]);
      const returned = names.map(n => { const p = back.find(x => x.id === panelId[n]); return { name: n, window: p?.window, present: Boolean(p) }; });
      const ok = wins.filter(w => !w.main && !w.closed).length >= 3 && inChild.every(x => x.window > 0) && returned.every(x => x.present && x.window === 0);
      report.checks.push(result('WS-POPOUT', primary, ok ? 'PASS' : 'FAIL', { windows: wins, inChild, returned, note: 'drawing in a child window needs the window visible (rAF); draws counts are evidence, not judged in headless runs' }));
    }
    for (const n of suites) await SUITES[n].run({ page, context, dir, a, args: a, label, day, keys, primary, idOf, atUs, fromUs, toUs, source, store, exp, tick, sessionUs, report, changes, result, push: c => report.checks.push(c) });
    report.deskErrors = page.deskErrors.slice(0, 50);
  } catch (e) {
    report.errors.push(String(e.stack || e));
    console.error(e);
  } finally {
    if (changes) { report.restore = await changes.restore().catch(e => ({ problems: [String(e.message || e)] })); report.checks.push(result('HARNESS-RESTORE', null, report.restore.problems?.length ? 'FAIL' : 'PASS', report.restore)); }
    await context.close().catch(() => {});
    await rm(join(dir, 'profile'), { recursive: true, force: true }).catch(() => {});
  }
  report.finishedAt = new Date().toISOString();
  report.matrix = matrixStatus(report.checks, suites);
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(join(dir, 'report.md'), markdown(report));
  const counts = report.checks.reduce((c, x) => (c[x.status] = (c[x.status] || 0) + 1, c), {});
  console.log('[run] ' + JSON.stringify(counts) + ' → ' + join(dir, 'report.md'));
  process.exitCode = report.errors.length || counts.FAIL ? 1 : 0;
}

/**
 * Per matrix row, this script's automated part: PASS when every check of this script it lists passed here, FAIL when any
 * failed, SKIP otherwise; '—' when it lists none of this script's checks (budgets / endurance / manual only). The manual
 * step is always still pending: a row is accepted only when its manual step also passes on the desk (docs/ACCEPTANCE.md).
 */
export function matrixStatus(checks, suites = []) {
  return ROWS.map(([id, , , ids, manual]) => {
    const mine = ids.filter(c => CHECKS[c]?.script === 'run' && (!CHECKS[c].suite || suites.includes(CHECKS[c].suite))), results = checks.filter(c => mine.includes(c.id));
    const auto = !mine.length ? '—' : results.some(r => r.status === 'FAIL') ? 'FAIL' : mine.every(c => results.some(r => r.id === c && r.status === 'PASS')) ? 'PASS' : 'SKIP';
    return { row: id, automated: auto, checks: ids, otherScripts: ids.filter(c => !mine.includes(c) && !(CHECKS[c]?.script === 'run' && !CHECKS[c].suite)), manual, manualStatus: 'pending' };
  });
}

function markdown(r) {
  const out = ['# Acceptance run — ' + r.label, '', '**' + r.note + '**', '', '- Desk: ' + r.url + ' · recording ' + r.day + ' / ' + r.source + ' · target ' + r.at + ' (µs ' + r.atUs + ')', '- Instruments: ' + r.keys.join(', ') + ' · primary ' + r.primary,
    '- Replay: ' + JSON.stringify(r.replay || {}), '- Started ' + r.startedAt + ', finished ' + r.finishedAt, '', '## Checks', '', '| Check | Instrument | Status | PROJECT rows | Detail |', '|---|---|---|---|---|'];
  for (const c of r.checks) { const { id, instrument, status, rows, ...d } = c; out.push('| ' + id + ' | ' + (instrument || '') + ' | **' + status + '** | ' + rows.join(', ') + ' | ' + JSON.stringify(d).replace(/\|/g, '/').slice(0, 400) + ' |'); }
  out.push('', '## Matrix rows', '', 'Automated = this script\'s checks for the row; budget / endurance checks are in their own reports; every manual step is still pending.', '', '| Row | Automated (run) | Other scripts | Manual step (pending) |', '|---|---|---|---|');
  for (const m of r.matrix) out.push('| ' + m.row + ' | ' + m.automated + ' | ' + (m.otherScripts.join(' ') || '—') + ' | ' + m.manual + ' |');
  out.push('', '## Restore', '', '```json', JSON.stringify(r.restore, null, 2), '```');
  if (r.errors.length) out.push('', '## Errors', '', '```', ...r.errors, '```');
  if (r.deskErrors?.length) out.push('', '## Desk page errors', '', '```', ...r.deskErrors, '```');
  return out.join('\n') + '\n';
}

/**
 * The harness's own heap (MB). On a full market-by-order day the expected-tape reader holds several GB (2026-10-23: ~3.4 GB;
 * Node's default heap ran out in PL-REPLAY-SYNC — docs/handoff/2026-10-23-fix-full-day-replay.md), so the harness re-runs
 * itself with this limit when it was started without one: 12 GB, at most 60 % of the PC's memory; TRADEDESK_HARNESS_HEAP_MB
 * overrides. A limit given on the command line or in NODE_OPTIONS is left as it is.
 */
export function harnessHeapMb({ env = process.env, totalBytes = totalmem() } = {}) {
  const asked = Number(env.TRADEDESK_HARNESS_HEAP_MB);
  return Math.floor(asked > 0 ? asked : Math.min(12288, 0.6 * totalBytes / 2 ** 20));
}
/** The node arguments to re-run this harness with a larger heap, or null when it already has one (or is the re-run). */
export function heapRespawnArgs({ execArgv = process.execArgv, argv = process.argv, env = process.env, limitBytes = getHeapStatistics().heap_size_limit, totalBytes = totalmem() } = {}) {
  if (env.TRADEDESK_HARNESS_RESPAWNED === '1') return null;
  if ([...execArgv, ...String(env.NODE_OPTIONS || '').split(/\s+/)].some(a => /^--max-old-space-size=/.test(a))) return null;
  const mb = harnessHeapMb({ env, totalBytes });
  if (limitBytes >= 0.95 * mb * 2 ** 20) return null;
  return ['--max-old-space-size=' + mb, ...execArgv, argv[1], ...argv.slice(2)];
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const again = heapRespawnArgs();
  if (again) {
    const child = spawn(process.execPath, again, { stdio: 'inherit', env: { ...process.env, TRADEDESK_HARNESS_RESPAWNED: '1' } });
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
    child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  } else await main();
}

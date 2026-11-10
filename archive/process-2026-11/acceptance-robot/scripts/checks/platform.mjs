// Final acceptance — platform suite (docs/ACCEPTANCE.md rows F15–F19, the non-F/E register rows and F01/F02):
// the manual steps of those rows performed through the desk's own UI (menus, dialogs, buttons, keys, file inputs) on a
// replay of the recording, compared with values re-derived from the recording files and documented rules by the harness
// itself (../lib/recording.mjs, ../lib/expect.mjs and the re-derivations below — never desk code from src/ or server/).
//
//   node scripts/acceptance/run.mjs --suite platform --channel chrome --headless     (desk: 2026-10-12, 11:58:00 CT, 12 busiest; ESZ6)
//   node scripts/acceptance/run.mjs --suite platform-live --channel chrome           (during RTH; read-only on the provider side)
//   node scripts/acceptance/run.mjs --print-expected platform                        (exact expected values of the manual steps)
// Options as run.mjs (--url --day --source --at --keys --primary --store --label --executable --headless --out) plus
//   --desk-runtime <dir>   the desk's runtime folder (default: the parent of --store) — named workspaces it saves are removed here
//   --tool-runtime <dir>   the hub's runtime folder for runtime tools (its tool store is <dir>/tool-store). Default: found —
//                          the folder among the desk runtime, <repo>/runtime and <repo>/runtime/acceptance/* whose tool store
//                          holds the harness's probe tool (an isolated hub keeps tools in its own runtime, not the desk runtime)
//   --with-restart         also run PL-RESTART (F19.01): the desk is stopped (TradeDesk.cmd stop on Windows) between Save and
//                          Open workspace; the harness waits until the desk answers again (the PM starts it). Never without it.
//   --stop-command "<cmd>" / --start-command "<cmd>" / --restart-wait <s>   PL-RESTART overrides (container: a test hub)
//   --prep-day YYYY-MM-DD  PL-PREP / PL-REVIEW day (default the run's day; needs the recording through 17:10 CT)
//   --only ID,ID           run only these checks (comma list)
//   --perturb all|ID,…     harness self-test: those checks' expected values are changed so they must FAIL (refused with --label desk)
//   --live-source <src>    platform-live: the live source (default rithmic; 'sim' only for container checks)
//   --live-keys EX:SYM,…   platform-live, container only: instruments to watch when the desk watches none of that source
//   --add-instrument EX:SYM  platform-live: the non-ES/NQ product of PLL-ADD (default CME:NKDZ6: entitled CME depth; COMEX:HGZ6 was refused, rp 13)
//
// Restores what it changed: its replays (Changes), instruments it added, the named workspace it saved (file removed), the
// probe tool it installed (removed through the desk, then its stored versions deleted), the journal (only touched when
// empty before the run — then deleted with the desk's own confirmed "delete everything"; otherwise the journal checks SKIP),
// its pattern rule, and its own browser profile (themes, templates, presets, replay time zone).
// HARNESS-RESTORE lists every difference left; a container / fixture report is never acceptance.
import { writeFile, rm, readFile, readdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { launch, openDesk, request, hook, waitFor, Changes, runFolder, sleep, placeWindow } from '../lib/browser.mjs';
import { forEachRecord, TapeBuilder, recordedKeys, tapeFrom, segmentOrder, decodeSegment, folderOf } from '../lib/recording.mjs';
import { zoneTime, zoneParts, sessionStartUs, sessionTotals, timeBars, tapeDigest, toTick, valueArea, volumeProfile } from '../lib/expect.mjs';
import { ROWS, CHECKS } from '../matrix.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'];
const TAPE_FIELDS = new Set(['T', 'TC', 'HTO', 'HTE', 'HTF']); // record types whose fields tapeFrom reads
const CT = 'America/Chicago';
const pad = (n, w = 2) => String(n).padStart(w, '0');
const MINE = new Set(['platform', 'platform-live']);

// ---- independent re-derivations (documented rules; nothing from src/ or server/) -----------------------------------------
/** "2026-10-12 11:58:00" Chicago → µs. */
export function chicagoUs(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text).trim()); if (!m) throw Error('--at must be "YYYY-MM-DD HH:MM[:SS]" (Chicago time)');
  return zoneTime({ y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) });
}
/** "YYYY-MM-DD HH:MM" of µs in a zone (the Sessions panel's exchange-time format). */
export function zoneText(us, zone = CT) { const p = zoneParts(us, zone); return p.y + '-' + pad(p.m) + '-' + pad(p.d) + ' ' + pad(p.h) + ':' + pad(p.mi); }
const ymd = (y, m, d) => y + '-' + pad(m) + '-' + pad(d);
const addDaysYmd = (s, n) => { const [y, m, d] = s.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return x.toISOString().slice(0, 10); };
const weekday = s => new Date(s + 'T12:00:00Z').getUTCDay();
/** Third Friday of a month (CME equity index last trading day, docs/REFERENCE.md). */
export function thirdFriday(y, m) { const first = weekday(ymd(y, m, 1)); const d = 1 + ((5 - first + 7) % 7) + 14; return ymd(y, m, d); }
/** n business days (Mon–Fri) before a date. */
export function businessDaysBefore(s, n) { let d = s, k = 0; while (k < n) { d = addDaysYmd(d, -1); const w = weekday(d); if (w !== 0 && w !== 6) k++; } return d; }
const MONTHS = { F: 1, G: 2, H: 3, J: 4, K: 5, M: 6, N: 7, Q: 8, U: 9, V: 10, X: 11, Z: 12 };
/**
 * CME equity-index quarterly roll (docs/SESSIONS.md#rolls: 8 calendar days before expiry, a non-business day moves forward;
 * docs/REFERENCE.md: last trading day = third Friday). Returns [{ contract, expiry, roll, next }] for `count` quarters from
 * the contract `symbol` (e.g. ESU6) on.
 */
export function equityRolls(root, fromYear, fromMonth, count, { days = 8, unit = 'calendar' } = {}) {
  const out = []; let y = fromYear, m = fromMonth; const code = { 3: 'H', 6: 'M', 9: 'U', 12: 'Z' };
  for (let k = 0; k < count; k++) {
    const expiry = thirdFriday(y, m); let roll = unit === 'calendar' ? addDaysYmd(expiry, -days) : businessDaysBefore(expiry, days);
    while (unit === 'calendar' && [0, 6].includes(weekday(roll))) roll = addDaysYmd(roll, 1);
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 3 : m + 3;
    out.push({ contract: root + code[m] + String(y).slice(-1), expiry, roll, next: root + code[nm] + String(ny).slice(-1) });
    y = ny; m = nm;
  }
  return out;
}
/**
 * CME Globex equity-index day (docs/SESSIONS.md: weekday table; the session opens 17:00 CT the evening before, closes 16:00 CT,
 * RTH 08:30–15:00 CT) for an ordinary trade date. `tradeDate` 'YYYY-MM-DD' (Mon–Fri, not a listed holiday).
 */
export function cmeEquityDay(tradeDate) {
  const { y, m, d } = splitYmd(tradeDate), open = zoneTime({ ...splitYmd(addDaysYmd(tradeDate, -1)), h: 17 }, CT); // Monday's session opens Sunday 17:00 CT
  const at = (h, mi = 0) => zoneTime({ y, m, d, h, mi }, CT);
  return { tradeDate, open, close: at(16), rth: [at(8, 30), at(15)],
    segments: [['Asia', open, at(2)], ['London', at(2), at(8, 30)], ['US regular', at(8, 30), at(15)], ['Post', at(15), at(16)]] };
}
const splitYmd = s => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
/** CME equity-index market state at µs (open · regular inside RTH, open · overnight otherwise inside the session; closed 16:00–17:00 CT and weekends). */
export function cmeEquityState(us) {
  const p = zoneParts(us, CT), mins = p.h * 60 + p.mi, wd = p.wd;
  if (wd === 'Sat' || (wd === 'Fri' && mins >= 16 * 60) || (wd === 'Sun' && mins < 17 * 60 - 15)) return 'closed';
  if (mins >= 17 * 60 - 15 && mins < 17 * 60) return 'pre-open'; // 15 minutes before the open (docs/SESSIONS.md#market-state)
  if (mins >= 16 * 60 && mins < 17 * 60) return 'closed';
  return mins >= 8 * 60 + 30 && mins < 15 * 60 ? 'open · regular' : 'open · overnight';
}
/** formatVolume of docs (≥ 10,000 → K with one decimal, ≥ 1e6 → M with two). */
export function volumeText(v) { const a = Math.abs(v); return a >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (v / 1e3).toFixed(1) + 'K' : String(v); }
/** Treasury points'32nds with the fraction of a 32nd (docs/REFERENCE.md: 112.515625 → 112'16.5). */
export function treasuryText(price) {
  const neg = price < 0, a = Math.abs(price), whole = Math.floor(a + 1e-12), n32 = Math.round((a - whole) * 32 * 1000) / 1000;
  const s = (Number.isInteger(n32) ? pad(n32) : (n32 < 10 ? '0' : '') + String(n32));
  return (neg ? '-' : '') + whole + "'" + s;
}
/** Exchange specifications the harness holds itself (CME Group contract specifications). */
export const SPECS = {
  ZN: { tick: 0.015625, tickValue: 15.625, pointValue: 1000, currency: 'USD', basis: 'CBOT 10-Year T-Note: 1/2 of 1/32 point = $15.625; $1,000 per point' },
  '6J': { tick: 0.0000005, tickValue: 6.25, pointValue: 12500000, currency: 'USD', basis: 'CME Japanese yen: $0.0000005 per JPY = $6.25; 12,500,000 JPY' },
  ES: { tick: 0.25, tickValue: 12.5, pointValue: 50, currency: 'USD', basis: 'CME E-mini S&P 500: 0.25 index point = $12.50; $50 × index' },
};
/** Pearson r of two arrays over positions where both exist (null below 3 pairs / zero variance) — docs/SCANNER.md#correlation. */
function pearson(a, b) {
  const idx = []; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] != null && b[i] != null) idx.push(i);
  if (idx.length < 3) return { r: null, n: idx.length };
  const ma = idx.reduce((s, i) => s + a[i], 0) / idx.length, mb = idx.reduce((s, i) => s + b[i], 0) / idx.length;
  let c = 0, va = 0, vb = 0; for (const i of idx) { const x = a[i] - ma, y = b[i] - mb; c += x * y; va += x * x; vb += y * y; }
  return { r: va > 0 && vb > 0 ? c / Math.sqrt(va * vb) : null, n: idx.length };
}
/**
 * Correlation of two tapes as docs/SCANNER.md#correlation defines it: last trade price per interval [from + b·step, …) over the
 * window ending at the newest print of either; forward-fill (from the last price before the window); log returns.
 */
export function correlationOf(rowsA, rowsB, { stepSec = 60, windowSec = 1800 } = {}) {
  const to = Math.max(rowsA.at(-1)?.t ?? -Infinity, rowsB.at(-1)?.t ?? -Infinity), step = stepSec * 1e6, from = to - windowSec * 1e6, n = Math.floor((to - from) / step);
  const sample = rows => { const out = new Array(n).fill(null); let before = null; for (const r of rows) { if (r.t < from) { before = r.price; continue; } const b = Math.floor((r.t - from) / step); if (b < n) out[b] = r.price; } let last = before; return out.map(v => (v != null ? (last = v) : last)); };
  const ret = p => p.map((v, i) => i === 0 || v == null || p[i - 1] == null || !(p[i - 1] > 0) || !(v > 0) ? null : Math.log(v / p[i - 1]));
  const ra = ret(sample(rowsA)), rb = ret(sample(rowsB));
  return { ...pearson(ra, rb), from, to, samples: n };
}
/** Independent coverage of one instrument in [fromUs, toUs] from the recording files: first / last message, quiet stretches ≥ 2 min, damaged segments. */
export async function coverageOf(store, source, key, fromUs, toUs) {
  const out = { firstUs: null, lastUs: null, quiet: [], damaged: 0, gaps: 0, lines: 0 };
  let prev = null;
  for (let d = Math.floor(fromUs / 86400e6) - 1; d <= Math.floor(toUs / 86400e6) + 1; d++) {
    const day = new Date(d * 86400e3).toISOString().slice(0, 10), dir = join(store, day, source, folderOf(key));
    let names; try { names = await readdir(dir); } catch { continue; }
    for (const seg of segmentOrder(names)) {
      const hourStart = Date.parse(day + 'T' + pad(seg.hour) + ':00:00Z') * 1000;
      if (hourStart > toUs || hourStart + 3600e6 <= fromUs) continue;
      const r = await decodeSegment(await readFile(join(dir, seg.name)), line => {
        const m = /^\[\s*(-?[\d.e+]+)\s*,\s*"([A-Z]+)"/.exec(line); if (!m) return; const t = Number(m[1]); if (t < fromUs || t > toUs) return;
        out.lines++; if (m[2] === 'GAP') out.gaps++;
        if (prev != null && t - prev >= 120e6) out.quiet.push({ fromUs: prev, toUs: t });
        if (out.firstUs == null) out.firstUs = t; out.lastUs = t; prev = Math.max(prev ?? t, t);
      });
      if (!r.complete) out.damaged++;
    }
  }
  return out;
}
/** Journal worked example A (docs/JOURNAL.md#worked-examples) as a Rithmic order-history CSV, plus one NQZ6 round trip for the review step. */
export function journalCsv(nqFromUs, nqToUs) {
  const iso = us => new Date(us / 1000).toISOString().replace('.000Z', 'Z');
  const head = 'Account,Status,Buy/Sell,Symbol,Exchange,Qty Filled,Avg Fill Price,Update Time,Order Number,Commission';
  const rows = [['TDACC', 'Filled', 'B', 'ESZ6', 'CME', 2, '6500.00', '2026-10-12T14:00:00Z', 'TDACC-1', '4.20'], ['TDACC', 'Filled', 'B', 'ESZ6', 'CME', 1, '6506.00', '2026-10-12T14:10:00Z', 'TDACC-2', '2.10'],
    ['TDACC', 'Filled', 'S', 'ESZ6', 'CME', 2, '6510.00', '2026-10-12T14:20:00Z', 'TDACC-3', '4.20'], ['TDACC', 'Filled', 'S', 'ESZ6', 'CME', 1, '6490.00', '2026-10-13T14:00:00Z', 'TDACC-4', '2.10'],
    ['TDACC', 'Filled', 'S', 'NQZ6', 'CME', 1, '24000.00', iso(nqFromUs), 'TDACC-5', '1.00'], ['TDACC', 'Filled', 'B', 'NQZ6', 'CME', 1, '23990.00', iso(nqToUs), 'TDACC-6', '1.00']];
  return head + '\n' + rows.map(r => r.join(',')).join('\n') + '\n';
}
/** Expected journal figures of worked example A (hand-derived in docs/JOURNAL.md, restated): per method. */
export const JOURNAL_A = {
  fifo: { realized: 200, dayNet: { '2026-10-12': 989.5, '2026-10-13': -802.1 }, dayDrawdown: 802.1 },
  average: { realized: 200, dayNet: { '2026-10-12': 789.5, '2026-10-13': -602.1 }, dayDrawdown: 602.1 },
  trip: { qty: 3, net: 187.4, gross: 200, commission: 12.6 },
};
/** The probe tool the harness installs (tool API 2 panel, docs/TOOLS.md#api): shows its market and the quote it is sent. */
export const PROBE_ID = 'td-acceptance-probe';
export const PROBE_MANIFEST = JSON.stringify({ id: PROBE_ID, title: 'TradeDesk acceptance probe', version: '1.0.0', apiVersion: 2, kind: 'panel', entry: 'bundle.js', delivery: 'latest', settings: [], subscriptions: ['quote'] });
export const PROBE_BUNDLE = `export function mount(ctx) {
  const el = document.createElement('div'); el.className = 'td-probe'; el.textContent = 'TD-ACCEPTANCE-PROBE ' + (ctx.market && ctx.market.id); ctx.element.append(el);
  const off = ctx.subscribe('quote', q => { el.dataset.probeLast = String(q && q.last); el.dataset.probeMarket = String(ctx.market && ctx.market.id); el.textContent = 'TD-ACCEPTANCE-PROBE ' + (ctx.market && ctx.market.id) + ' last ' + (q && q.last); });
  return { destroy() { try { off(); } catch (e) {} } };
}
`;
/** A small solid PNG (journal screenshot step), encoded here. */
export function pngBytes(w = 4, h = 4) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x40)])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---- the checks this suite reports (matrix.mjs lists each with its rows; script 'platform' / 'platform-live') ---------------
export const PLATFORM = Object.fromEntries(Object.entries(CHECKS).filter(([, c]) => MINE.has(c.script)));

// ---- UI helpers: what a user does, through the real controls ---------------------------------------------------------------
/** Collect every toast text the page shows (they fade after ~5 s): a harness observer on the page, not desk code. */
async function watchToasts(page) {
  await page.evaluate(() => {
    if (window.__tdHarnessToasts) return; const seen = window.__tdHarnessToasts = [];
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList?.contains('toast')) seen.push({ at: Date.now(), text: n.textContent }); }).observe(document.body, { childList: true, subtree: true });
  });
}
const toastsSince = (page, at) => page.evaluate(at => (window.__tdHarnessToasts || []).filter(t => t.at >= at).map(t => t.text), at);
/** Click a menu bar button (New / Options / Window / Help) and then a menu item (nested labels open submenus). */
async function menuBar(page, top, ...labels) {
  await page.locator('header.menubar button.menu-btn', { hasText: new RegExp('^' + top + '$') }).click();
  await pickMenu(page, ...labels);
}
/** In an open menu: hover the submenu path and click the last label (exact text of .menu-label). */
async function pickMenu(page, ...labels) {
  for (let i = 0; i < labels.length; i++) {
    // The item whose OWN label is the text (a submenu's parent item also contains its children's labels).
    const item = page.locator('xpath=//div[contains(concat(" ", normalize-space(@class), " "), " menu-item ")][./span[contains(concat(" ", @class, " "), " menu-label ") and normalize-space(.)=' + xq(labels[i]) + ']]').first();
    await item.waitFor({ state: 'visible', timeout: 10_000 });
    if (i < labels.length - 1) await item.hover(); else await item.click();
  }
}
/** An XPath string literal for any text (quotes included). */
const xq = t => !t.includes('"') ? '"' + t + '"' : !t.includes("'") ? "'" + t + "'" : 'concat(' + t.split('"').map(x => '"' + x + '"').join(', \'"\', ') + ')';
const exact = t => t instanceof RegExp ? t : new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
/** The open modal (the newest). */
const modal = page => page.locator('.modal-shade').last();
async function dialogButton(page, label) { await modal(page).locator('.modal-footer button', { hasText: exact(label) }).click(); }
async function closeDialogs(page) { for (let i = 0; i < 5 && await page.locator('.modal-shade').count(); i++) await page.keyboard.press('Escape').catch(() => {}); }
const panelEl = (page, id) => page.locator('[data-panel-id="' + id + '"]');
async function panels(page) { return hook(page, 'panels', [false]); }
async function panelData(page, id) { return (await hook(page, 'panels')).find(p => p.id === id); }
/** Open a panel from the New menu; returns its id (the one panel that was not there before). */
async function newPanel(page, label) {
  const before = new Set((await panels(page)).map(p => p.id));
  await menuBar(page, 'New', label);
  return waitFor(async () => (await panels(page)).find(p => !before.has(p.id))?.id, { timeoutMs: 15_000, what: 'new panel ' + label });
}
/** Add a panel with a given market and link (selection only — the desk's own automation handle, as run.mjs). */
async function addPanel(page, kind, state, first = false) {
  return page.evaluate(([kind, state, first]) => { const ws = window.tradedesk.workspace; const ref = first || !ws.api.panels.length ? undefined : { referencePanel: ws.api.panels[0].id, direction: 'within' }; const id = ws.add(kind, state, ref); ws.api.getPanel(id)?.api.setActive(); return id; }, [kind, state, first]);
}
async function showPanel(page, id) { await page.evaluate(id => window.tradedesk.workspace.api.getPanel(id)?.api.setActive(), id); }
async function closePanel(page, id) { await page.evaluate(id => { const ws = window.tradedesk.workspace; const p = ws.api.getPanel(id); if (p) ws.api.removePanel(p); }, id).catch(() => {}); }
/** Wait until a panel is shown and has drawn the store version its market holds now. */
async function drawn(page, id, storeId, timeoutMs = 60_000) {
  const st = storeId ? (await hook(page, 'stores')).find(s => s.id === storeId) : null;
  return waitFor(async () => { const p = (await hook(page, 'panels')).find(x => x.id === id); return p?.visible && p.rendered?.ready && (!st || p.rendered.version >= st.version) ? p : null; }, { timeoutMs, what: 'panel ' + id + ' drawn' });
}
/** Text of every element matching `sel` inside a panel. */
const texts = (page, id, sel) => panelEl(page, id).locator(sel).allInnerTexts();
/** Downloads of one action (Playwright's download event): resolves with { name, text|bytes }. */
async function download(page, action, binary = false) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), action()]);
  const path = await d.path(); const bytes = await readFile(path);
  return { name: d.suggestedFilename(), bytes, text: binary ? null : bytes.toString('utf8') };
}
/** window.prompt / confirm answers for the next dialog(s) of the page. */
function answerPrompts(page, answers) {
  const queue = [...answers]; const on = async d => { const a = queue.length ? queue.shift() : null; try { if (a === false) await d.dismiss(); else await d.accept(a === true || a == null ? undefined : String(a)); } catch { /* closed */ } if (!queue.length) page.off('dialog', on); };
  page.on('dialog', on); return () => page.off('dialog', on);
}
/** Set an input's value as the user's picker does and fire input + change. */
async function setValue(loc, value) { await loc.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value); }
const num = s => Number(String(s).replace(/[−–]/g, '-').replace(/[^0-9.\-]/g, ''));
const money2 = v => (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- the run ---------------------------------------------------------------------------------------------------------------
const rowsOf = id => ROWS.filter(r => r[3].includes(id)).map(r => r[0]);
const result = (id, instrument, status, detail = {}) => { const { rows: r, ...d } = detail; return { id, rows: rowsOf(id), instrument, status, ...(r !== undefined ? { detailRows: r } : {}), ...d }; };

/** Receive times in recorded order, 8 bytes each (Float64Array chunks): the BB lines of a full MBO day are tens of millions. */
class TimeList {
  constructor() { this.chunks = []; this.n = 0; }
  push(us) { const k = this.n % 1048576; if (k === 0) this.chunks.push(new Float64Array(1048576)); this.chunks.at(-1)[k] = us; this.n++; }
  at(i) { return this.chunks[Math.floor(i / 1048576)][i % 1048576]; }
  /** The last time ≤ us (the list is in non-decreasing order), or null. */
  lastAtOrBefore(us) { let lo = 0, hi = this.n; while (lo < hi) { const m = (lo + hi) >>> 1; if (this.at(m) <= us) lo = m + 1; else hi = m; } return lo ? this.at(lo - 1) : null; }
}
/** Expected-side cache: one instrument's records up to a time, read once (the reader is the expensive part). */
export class Expected {
  constructor(store, source, day) { this.store = store; this.source = source; this.dayUs = Date.parse(day + 'T00:00:00Z') * 1000; this.cache = new Map(); }
  async records(key, untilUs) {
    const hit = this.cache.get(key); if (hit && hit.untilUs >= untilUs) return hit;
    // BB / TX / TR records matter to tapeFrom only by their receive time (its cut-off) and type (corrections are counted):
    // they are kept as [receiveUs, TYPE] so a whole recorded day does not hold every best-bid/offer line's fields. While the
    // records' receive times never step back, tapeFrom stops at a time, so BB lines change only its lastReceiveUs: their
    // times are kept on their own (8 bytes a line; fix/full-day-replay — one small array per BB line of a full MBO day,
    // ~50 M for MNQZ6 on 2026-10-23, ran this harness out of its 4 GB heap). A step back: read again, every record kept.
    const read = async compact => {
      const records = [], bb = compact ? new TimeList() : null; let last = -Infinity, stepBack = false;
      const report = await forEachRecord(this.store, { source: this.source, key, fromUs: this.dayUs, toUs: untilUs, types: TYPES }, r => {
        if (r[0] < last) stepBack = true; last = r[0];
        if (bb && r[1] === 'BB') { if (!stepBack) bb.push(r[0]); return; }
        if (r[1] === 'T' || r[1] === 'TC') { r[8] = r[9] = null; r[12] = r[13] = null; } // order ids and session volumes: not read by tapeFrom (TapeBuilder.push)
        records.push(TAPE_FIELDS.has(r[1]) ? r : [r[0], r[1]]);
      });
      return { records, bb, report, untilUs, stepBack };
    };
    let v = await read(true); if (v.stepBack) v = await read(false);
    this.cache.set(key, v); return v;
  }
  async tape(key, atUs) {
    const r = await this.records(key, atUs), t = tapeFrom(r.records, atUs, { source: this.source });
    if (r.bb) { const b = r.bb.lastAtOrBefore(atUs); if (b != null && (t.lastReceiveUs == null || b > t.lastReceiveUs)) t.lastReceiveUs = b; }
    return t;
  }
  forget(key) { this.cache.delete(key); }
}

/**
 * Run the platform suite (or platform-live with `live`). `a`: parsed arguments (lib/browser.mjs args). Writes report.json /
 * report.md like run.mjs and sets process.exitCode.
 */
export async function runPlatform(a, { live = false } = {}) {
  if (a.printExpected) return printExpected(a);
  const suite = live ? 'platform-live' : 'platform';
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  if (a.perturb && label === 'desk') throw Error('--perturb is a harness self-test; never on a desk run');
  const url = a.url || 'http://127.0.0.1:8740', day = a.day || '2026-10-12', source = a.source || 'rithmic';
  const store = resolve(a.store || join(repo, 'runtime', 'live-store')), deskRuntime = resolve(a.deskRuntime || dirname(store)), toolRuntime = a.toolRuntime ? resolve(a.toolRuntime) : null;
  const { dir } = await runFolder(repo, suite, a.out ? resolve(a.out) : null);
  const only = a.only ? new Set(String(a.only).split(',')) : null;
  const report = { kind: 'acceptance-' + suite, label, acceptance: label === 'desk', note: label === 'desk' ? 'Run on Kevin\'s desk' : 'OFFLINE HARNESS CHECK — NOT ACCEPTANCE (container / synthetic data)',
    startedAt: new Date().toISOString(), url, day, source, store, deskRuntime, checks: [], restore: null, errors: [], ...(a.perturb ? { perturbed: a.perturb } : {}) };
  const S = { a, report, dir, url, day, source, store, deskRuntime, toolRuntime, only, live, label, made: { workspaces: [], tool: false, journal: false, replays: [] } };
  const context = await launch({ channel: a.channel || null, executable: a.executable || null, headless: Boolean(a.headless), profileDir: join(dir, 'profile') });
  try { await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url.replace(/\/$/, '') }); } catch { /* not every browser */ }
  S.context = context;
  try {
    const page = S.page = await openDesk(context, url);
    await watchToasts(page);
    S.changes = new Changes(page); report.before = await S.changes.snapshot();
    S.before = await deskSnapshot(S);
    await page.evaluate(() => window.tradedesk.workspace.api.clear());
    if (live) await liveChecks(S); else await replayChecks(S);
    report.deskErrors = page.deskErrors.slice(0, 50);
  } catch (e) { report.errors.push(String(e.stack || e)); console.error(e); }
  finally {
    if (S.changes) {
      const r = await restoreAll(S).catch(e => ({ problems: [String(e.message || e)] }));
      report.restore = r; report.checks.push(result('HARNESS-RESTORE', null, r.problems?.length ? 'FAIL' : 'PASS', r));
    }
    await context.close().catch(() => {});
    await rm(join(dir, 'profile'), { recursive: true, force: true }).catch(() => {});
  }
  report.finishedAt = new Date().toISOString();
  report.matrix = matrixRows(report.checks, suite);
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(join(dir, 'report.md'), markdown(report, suite));
  const counts = report.checks.reduce((c, x) => (c[x.status] = (c[x.status] || 0) + 1, c), {});
  console.log('[' + suite + '] ' + JSON.stringify(counts) + ' → ' + join(dir, 'report.md'));
  process.exitCode = report.errors.length || counts.FAIL ? 1 : 0;
  return report;
}

/** Run one check: skipped when --only excludes it; an exception is a FAIL with its message (the desk is left to restore). */
async function check(S, id, instrument, fn) {
  if (S.only && !S.only.has(id)) return;
  const t0 = Date.now();
  console.log('[platform] ' + id + ' …');
  try {
    const r = await fn();
    const out = Array.isArray(r) ? r : [r];
    for (const x of out) S.report.checks.push(result(id, x.instrument ?? instrument, x.status, { ...x.detail, ms: Date.now() - t0 }));
    console.log('[platform] ' + id + ' ' + out.map(x => x.status).join(' '));
  } catch (e) {
    S.report.checks.push(result(id, instrument, 'FAIL', { error: String(e.message || e), ms: Date.now() - t0 }));
    console.log('[platform] ' + id + ' FAIL ' + String(e.message || e).slice(0, 300));
    try { await closeDialogs(S.page); } catch { /* page gone */ }
  }
}
/** Whether any of these checks runs (--only). */
const wants = (S, ids) => !S.only || ids.some(id => S.only.has(id));
const pass = (ok, detail) => ({ status: ok ? 'PASS' : 'FAIL', detail });
const skip = (note, detail = {}) => ({ status: 'SKIP', detail: { note, ...detail } });
/** --perturb <id>: the named check's expected value is changed (harness self-test: that check must FAIL). */
const perturbed = (S, id) => S.a.perturb === 'all' || String(S.a.perturb || '').split(',').includes(id);

/** What the harness may change on the desk server besides the watch list and replays (restore compares these). */
async function deskSnapshot(S) {
  const page = S.page, j = await request(page, 'journal-get').catch(e => ({ error: e.message }));
  const ws = await request(page, 'workspaces').catch(() => ({ names: [] }));
  const alerts = await request(page, 'alerts').catch(() => ({ rules: [] }));
  const patterns = await request(page, 'pattern-list').catch(() => ({ rules: [] }));
  const tools = await page.evaluate(async () => { try { const r = await fetch('/api/tools', { cache: 'no-store' }); return r.ok ? r.json() : { tools: [] }; } catch { return { tools: [] }; } });
  const hello = await hook(page, 'hello');
  return { journal: journalShape(j), journalEmpty: !j.error && !(j.executions?.length || j.imports?.length || Object.keys(j.reviews || {}).length || j.scenarios?.length || j.backtests?.length || j.analysis?.length || j.file),
    workspaces: ws.names || [], alerts: (alerts.rules || []).map(r => r.id), patterns: (patterns.rules || []).map(r => r.id), tools: (tools.tools || []).map(t => t.id + ':' + (t.active || '')), settings: JSON.stringify(hello?.settings || {}) };
}
const journalShape = j => j.error ? { error: j.error } : { executions: (j.executions || []).length, imports: (j.imports || []).map(i => i.id), reviews: Object.keys(j.reviews || {}).sort(), scenarios: (j.scenarios || []).length, backtests: (j.backtests || []).length, analysis: (j.analysis || []).length, file: j.file ?? null, settings: JSON.stringify(j.settings || {}) };

/** Undo everything this run made, then compare with the snapshot taken before it (HARNESS-RESTORE). */
async function restoreAll(S) {
  const page = S.page, extra = { removedWorkspaces: [], tool: null, journal: null };
  await closeDialogs(page).catch(() => {});
  // Replays this run opened besides its main one (a trade's replay link, the session-coverage replay): closed here if still open.
  for (const g of S.made.replays) { const r = ((await hook(page, 'status'))?.replays || []).find(x => x.group === g); if (r) await request(page, 'replay', { id: r.ids[0], action: 'close' }).catch(e => { if (!/Unknown replay/.test(e.message)) throw e; }); }
  // Named workspaces this run saved: the desk has no delete route, so the file the harness made is removed.
  for (const name of S.made.workspaces) { try { await rm(join(S.deskRuntime, 'desk', 'workspaces', name + '.json'), { force: true }); extra.removedWorkspaces.push(name); } catch (e) { extra.removedWorkspaces.push(name + ': ' + e.message); } }
  // The probe tool: removed through the desk (if still active), then its stored versions deleted from the hub's own tool store
  // (found among the candidate runtimes: the folder whose tool store holds the probe; the id is the harness's own).
  if (S.made.tool) {
    try { await page.evaluate(async id => { const r = await fetch('/api/tools/remove', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TradeDesk-Tools': '1' }, body: JSON.stringify({ id }) }); return r.status; }, PROBE_ID); } catch { /* already removed */ }
    const found = await probeStores(S);
    for (const root of found) for (const d of [join(root, 'tools', PROBE_ID), join(root, 'tool-store', PROBE_ID)]) await rm(d, { recursive: true, force: true }).catch(() => {});
    extra.tool = found.length ? 'removed ' + PROBE_ID + ' and its stored versions from ' + found.join(', ') : 'the probe tool was not found in any candidate tool store (' + (await toolRuntimes(S)).join(', ') + ')';
  }
  // Pattern rules this run saved (normally deleted by the check through the panel's Delete).
  for (const pid of S.made.patterns || []) await request(page, 'pattern-delete', { id: pid }).catch(() => {});
  // The journal: touched only when it was empty before; emptied again with the desk's confirmed "delete everything".
  if (S.made.journal) { try { await request(page, 'journal-delete', { scope: 'all', confirm: 'DELETE' }); extra.journal = 'deleted (it was empty before the run)'; } catch (e) { extra.journal = 'delete failed: ' + e.message; } }
  // Instruments this run added to the watch list that the server no longer lists as markets (their last panel closed):
  // Changes.restore() removes listed markets only, so these are removed here, read from a fresh hello (page reload).
  try {
    await page.goto(page.url(), { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 60_000 });
    await page.evaluate(() => { window.tradedesk.workspace.api.clear(); window.tradedesk.workspace.save(); });
    const now = ((await hook(page, 'hello'))?.settings?.instruments || []).map(x => x.id);
    for (const id of now) if (!S.changes.before.instruments.includes(id)) { await request(page, 'remove', { id }); (extra.removedFromWatchList ||= []).push(id); }
  } catch (e) { extra.watchListError = e.message; }
  const r = await S.changes.restore();
  const after = await deskSnapshot(S).catch(e => ({ error: e.message }));
  const problems = [...(r.problems || [])];
  for (const k of ['workspaces', 'alerts', 'patterns', 'tools']) if (JSON.stringify(after[k]) !== JSON.stringify(S.before[k])) problems.push(k + ' differ after restore: ' + JSON.stringify(after[k]) + ' (before ' + JSON.stringify(S.before[k]) + ')' + (k === 'tools' && (after.tools || []).some(t => t.startsWith(PROBE_ID + ':')) ? ' — the hub still lists ' + PROBE_ID + ': its tool store is not among ' + (await toolRuntimes(S)).join(', ') + '; pass --tool-runtime <the hub\'s runtime folder> or remove <runtime>\\tool-store\\' + PROBE_ID + ' by hand' : ''));
  if (JSON.stringify(after.journal) !== JSON.stringify(S.before.journal)) problems.push('journal differs after restore: ' + JSON.stringify(after.journal) + ' (before ' + JSON.stringify(S.before.journal) + ')');
  if (after.settings !== S.before.settings) problems.push('desk settings differ after restore');
  return { ...r, ...extra, problems };
}

/** Per matrix row: this suite's automated part (PASS / FAIL / SKIP / '—'); the manual step stays pending. */
export function matrixRows(checks, suite = 'platform') {
  return ROWS.map(([id, , , ids, manual]) => {
    const mine = ids.filter(c => CHECKS[c]?.script === suite), results = checks.filter(c => mine.includes(c.id));
    const auto = !mine.length ? '—' : results.some(r => r.status === 'FAIL') ? 'FAIL' : mine.every(c => results.some(r => r.id === c && r.status === 'PASS')) ? 'PASS' : 'SKIP';
    return { row: id, automated: auto, checks: ids, manual, manualStatus: 'pending' };
  }).filter(m => m.automated !== '—');
}
function markdown(r, suite) {
  const out = ['# Acceptance run — ' + suite + ' — ' + r.label, '', '**' + r.note + '**', '', '- Desk: ' + r.url + ' · recording ' + r.day + ' / ' + r.source + (r.at ? ' · target ' + r.at + ' (µs ' + r.atUs + ')' : ''),
    ...(r.keys ? ['- Instruments: ' + r.keys.join(', ') + ' · primary ' + r.primary] : []), ...(r.perturbed ? ['- **Self-test: expected value of ' + r.perturbed + ' perturbed (it must FAIL)**'] : []),
    '- Started ' + r.startedAt + ', finished ' + r.finishedAt, '', '## Checks', '', '| Check | Instrument | Status | PROJECT rows | Detail |', '|---|---|---|---|---|'];
  for (const c of r.checks) { const { id, instrument, status, rows, ...d } = c; out.push('| ' + id + ' | ' + (instrument || '') + ' | **' + status + '** | ' + rows.join(', ') + ' | ' + JSON.stringify(d).replace(/\|/g, '/').slice(0, 600) + ' |'); }
  out.push('', '## Matrix rows', '', 'Automated = this suite\'s checks for the row; every manual step is still pending until done on the desk.', '', '| Row | Automated (' + suite + ') | Manual step (pending) |', '|---|---|---|');
  for (const m of r.matrix) out.push('| ' + m.row + ' | ' + m.automated + ' | ' + m.manual + ' |');
  out.push('', '## Restore', '', '```json', JSON.stringify(r.restore, null, 2), '```');
  if (r.errors.length) out.push('', '## Errors', '', '```', ...r.errors, '```');
  if (r.deskErrors?.length) out.push('', '## Desk page errors', '', '```', ...r.deskErrors, '```');
  return out.join('\n') + '\n';
}

// ---- platform suite (replay of the recording) --------------------------------------------------------------------------------
const utcInput = us => new Date(Math.floor(us / 1e6) * 1000).toISOString().slice(0, 19); // datetime-local value, UTC, whole seconds
async function storesAt(S, clockUs, ids = S.ids) { const all = await hook(S.page, 'stores'); return ids.map(id => all.find(s => s.id === id)).map(s => ({ id: s?.id, clockUs: s?.replayAt?.clockUs ?? null, ready: s?.ready })); }
async function waitClock(S, clockUs, ids = S.ids, timeoutMs = 600_000) {
  return waitFor(async () => { const st = await storesAt(S, clockUs, ids); return st.every(x => x.ready && x.clockUs === clockUs) ? st : null; }, { timeoutMs, what: 'replay markets at ' + new Date(clockUs / 1000).toISOString() });
}
/** The status of this run's replay (clock, state, speed). */
async function replayStatus(S) { return ((await hook(S.page, 'status'))?.replays || []).find(r => r.group === S.group); }
/** Tape digest the desk holds for a market vs the recording at `atUs`. */
async function digestCheck(S, key, atUs, checkId = 'PL-REPLAY-CONTROLS') {
  const id = S.idOf[key], st = (await hook(S.page, 'stores')).find(s => s.id === id);
  const want = tapeDigest((await S.exp.tape(key, atUs)).rows, st.tickSize), got = await hook(S.page, 'tapeDigest', [id]);
  if (perturbed(S, checkId) && key === S.primary) want.n += 1;
  const same = got && ['n', 'volume', 'buy', 'sell', 'sumT', 'sumP', 'mix'].every(f => String(got[f]) === String(want[f]));
  return { same, shown: got, expected: want };
}
async function replayChecks(S) {
  const { page, a, report, store, source, day } = S;
  const keys = a.keys ? String(a.keys).split(',') : (await recordedKeys(store, day, source, { busiestFirst: true })).slice(0, 12);
  if (!keys.length) throw Error('No recording for ' + day + ' / ' + source + ' under ' + store);
  const primary = a.primary || keys.find(k => /:ESZ?\w*$/.test(k) && !/MES/.test(k)) || keys[0];
  const atUs = a.at ? chicagoUs(a.at) : chicagoUs(day + ' 11:58:00');
  Object.assign(S, { keys: [primary, ...keys.filter(k => k !== primary)], primary, atUs, exp: new Expected(store, source, day) });
  Object.assign(report, { keys: S.keys, primary, atUs, at: new Date(atUs / 1000).toISOString() });
  console.log('[platform] ' + S.label + ' · ' + S.keys.length + ' instruments · target ' + report.at + ' · ' + S.dir);

  // ---- open the replay from the Replay panel, as a user does: UTC times, source, instruments (primary first), the day, Open ----
  const rp = S.replayPanel = await newPanel(page, 'Replay');
  const P = panelEl(page, rp);
  await P.locator('select.replay-tz').selectOption('utc');
  await P.locator('select.replay-source').selectOption(source);
  for (const k of S.keys) await P.locator('input[data-key="' + k + '"]').check({ timeout: 60_000 });
  await P.locator('button[data-day="' + day + '"]').click();
  await P.locator('select.replay-open-speed').selectOption('1');
  const before = new Set(((await hook(page, 'status'))?.replays || []).map(r => r.group));
  const t0 = Date.now();
  await P.locator('button.replay-open-btn').click();
  const rs = await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => !before.has(r.group) && r.source === source), { timeoutMs: 600_000, what: 'replay opened from the Replay panel' });
  S.group = rs.group; S.changes.openedReplay(rs.group); report.replay = { group: rs.group, openMs: Date.now() - t0 };
  S.idOf = Object.fromEntries(rs.keys.map((k, i) => [k, rs.ids[i]])); S.ids = S.keys.map(k => S.idOf[k]); S.pid = S.idOf[S.primary];
  // Every instrument shown in a Session stats panel so the page holds its market (as run.mjs) — tiled in a column to the right,
  // all visible: a hidden panel releases its market after 30 s (docs/WORKSPACE.md#hidden-panels).
  S.statsPanels = [];
  for (const k of S.keys) S.statsPanels.push(await page.evaluate(([state, ref]) => window.tradedesk.workspace.add('stats', state, ref ? { referencePanel: ref, direction: 'below' } : { referencePanel: window.tradedesk.workspace.api.panels[0].id, direction: 'right' }), [{ link: 'none', marketId: S.idOf[k] }, S.statsPanels.at(-1) || null]));
  S.mainRef = rp; // further panels open as tabs beside the Replay panel
  await showPanel(page, rp);
  // The replay at the target before any check (PL-REPLAY-CONTROLS repeats the Go to as its own first step).
  await setValue(P.locator('input.replay-seek'), utcInput(S.atUs)); await P.locator('button.replay-go').click();
  await waitClock(S, S.atUs); report.replay.firstSeekMs = Date.now() - t0;

  // ---- F15.01: Go to the target; +10 s; next 5-min bar; speed 10×, play, pause — state equals the recording at each position ----
  // datetime-local: the value is set as the browser's picker sets it (typing into it is locale-dependent), then Go is clicked.
  const seek = async us => { await setValue(P.locator('input.replay-seek'), utcInput(us)); await P.locator('button.replay-go').click(); };
  await check(S, 'PL-REPLAY-CONTROLS', S.primary, async () => {
    const steps = [];
    const c1 = S.atUs - 300e6, t1 = Date.now(); await seek(c1); await waitClock(S, c1); report.replay.seekMs = Date.now() - t1;
    steps.push({ step: 'Go to ' + utcInput(c1) + 'Z', clockUs: c1, ...(await digestCheck(S, S.primary, c1)) });
    await showPanel(page, rp);
    await P.locator('button.replay-step[data-step="+10 s"]').click(); const c2 = c1 + 10e6; await waitClock(S, c2, [S.pid], 120_000);
    steps.push({ step: '+10 s', clockUs: c2, ...(await digestCheck(S, S.primary, c2)) });
    await P.locator('button.replay-step[data-step="Next 5-min bar"]').click(); const c3 = Math.floor(c2 / 300e6) * 300e6 + 300e6; await waitClock(S, c3, [S.pid], 180_000);
    steps.push({ step: 'Next 5-min bar', clockUs: c3, ...(await digestCheck(S, S.primary, c3)) });
    await P.locator('select.replay-speed').selectOption('10');
    const speedOk = await waitFor(async () => Number((await replayStatus(S))?.speed) === 10, { timeoutMs: 15_000, what: 'speed 10×' }).catch(() => false);
    const w0 = Date.now(); await P.locator('button.replay-play').click();
    await waitFor(async () => (await replayStatus(S))?.state === 'playing', { timeoutMs: 15_000, what: 'playing' }).catch(async e => { throw Error(e.message + ' — status ' + JSON.stringify((({ state, speed, clockUs }) => ({ state, speed, clockUs }))(await replayStatus(S) || {})) + ' toasts ' + JSON.stringify(await toastsSince(page, w0))); });
    await sleep(4000);
    await P.locator('button.replay-pause').click();
    const paused = await waitFor(async () => { const r = await replayStatus(S); return r?.state === 'paused' ? r : null; }, { timeoutMs: 30_000, what: 'paused' });
    const wallS = (Date.now() - w0) / 1000, c4 = paused.clockUs; await waitClock(S, c4, [S.pid], 120_000);
    steps.push({ step: 'speed 10×, play ' + wallS.toFixed(1) + ' s, pause', clockUs: c4, replaySeconds: (c4 - c3) / 1e6, ratio: +((c4 - c3) / 1e6 / wallS).toFixed(2), ...(await digestCheck(S, S.primary, c4)) });
    await P.locator('select.replay-speed').selectOption('1');
    await seek(S.atUs); await waitClock(S, S.atUs); // back at the target for the next checks
    const ok = speedOk && c4 > c3 && (c4 - c3) / 1e6 <= wallS * 10 + 1 && steps.every(x => x.same);
    return pass(ok, { steps: steps.map(x => ({ step: x.step, clock: new Date(x.clockUs / 1000).toISOString(), same: x.same, ...(x.same ? { n: x.shown?.n } : { shown: x.shown, expected: x.expected }), ...(x.ratio != null ? { replaySeconds: x.replaySeconds, ratio: x.ratio } : {}) })), speed10: Boolean(speedOk),
      note: 'speed ratio is replay seconds per wall second over the play interval (≤ 10 at 10×; lower when the desk is busy applying messages)' });
  });

  // ---- F15.02: one clock for every instrument; an unlinked chart is inspected without moving the clock or the linked panels ----
  await check(S, 'PL-REPLAY-SYNC', null, async () => {
    await showPanel(page, rp);
    await P.locator('button.replay-play').click(); await sleep(2500); await P.locator('button.replay-pause').click();
    const r = await waitFor(async () => { const x = await replayStatus(S); return x?.state !== 'playing' ? x : null; }, { timeoutMs: 30_000, what: 'paused' }), at = r.clockUs;
    // One clock: the replay's (status). Each market's tape must equal the recording at that clock; a market with no message in
    // the played interval keeps the position of its last message (its state is the same), so its own position is ≤ the clock.
    const tapes = [];
    for (const k of S.keys) {
      const d = await waitFor(async () => { const x = await digestCheck(S, k, at, 'PL-REPLAY-SYNC'); return x.same ? x : null; }, { timeoutMs: 60_000, everyMs: 1000, what: k + ' tape at the clock' }).catch(() => digestCheck(S, k, at, 'PL-REPLAY-SYNC'));
      tapes.push({ key: k, same: d.same, n: d.shown?.n, ...(d.same ? {} : { shown: d.shown, expected: d.expected }) }); if (k !== S.primary) S.exp.forget(k);
    }
    const clocks = await storesAt(S, at), allAt = clocks.every(x => x.clockUs != null && x.clockUs <= at), atExactly = clocks.filter(x => x.clockUs === at).length;
    // Unlinked chart of the second instrument from its Replay row; pan / zoom it; nothing else moves.
    const second = S.keys[1], linked = (await panels(page)).filter(p => p.link && p.link !== 'none').map(p => ({ id: p.id, marketId: p.marketId }));
    const beforeIds = new Set((await panels(page)).map(p => p.id));
    await showPanel(page, rp);
    await P.locator('.replay-inst-row', { has: page.locator('b', { hasText: exact(second) }) }).locator('button.replay-inspect').click();
    const chartId = await waitFor(async () => (await panels(page)).find(p => !beforeIds.has(p.id) && p.kind === 'chart')?.id, { timeoutMs: 15_000, what: 'unlinked chart' });
    const cp = await drawn(page, chartId, S.idOf[second], 120_000).catch(() => null);
    const box = await panelEl(page, chartId).locator('canvas').first().boundingBox();
    if (box) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2, { steps: 8 }); await page.mouse.up(); await page.mouse.wheel(0, -300); }
    await sleep(800);
    const after = await replayStatus(S), linkedAfter = (await panels(page)).filter(p => linked.some(l => l.id === p.id)).map(p => ({ id: p.id, marketId: p.marketId }));
    const chart = (await panels(page)).find(p => p.id === chartId);
    await closePanel(page, chartId);
    await showPanel(page, rp); await seek(S.atUs); await waitClock(S, S.atUs);
    const ok = allAt && tapes.every(x => x.same) && after.clockUs === at && chart?.link === 'none' && chart?.marketId === S.idOf[second] && JSON.stringify(linked) === JSON.stringify(linkedAfter) && Boolean(cp);
    return pass(ok, { clock: new Date(at / 1000).toISOString(), everyMarketAtOrBeforeClock: allAt, marketsPositionedExactlyAtClock: atExactly + ' of ' + clocks.length, tapes, unlinkedChart: { marketId: chart?.marketId, link: chart?.link, drew: Boolean(cp) }, clockAfterInspection: new Date(after.clockUs / 1000).toISOString(), linkedPanelsUnchanged: JSON.stringify(linked) === JSON.stringify(linkedAfter) });
  });

  // ---- F15.06: a long seek replaced by a newer one — the newer target wins exactly ---------------------------------------
  await check(S, 'PL-SEEK-SUPERSEDE', S.primary, async () => {
    await showPanel(page, rp);
    const far = Date.parse(day + 'T00:00:00Z') * 1000 + 3600e6 * 2, target = S.atUs, start = S.atUs - 600e6;
    await seek(start); await waitClock(S, start, [S.pid]); // from another position, so the result shows the newer seek's work
    const at0 = Date.now();
    await seek(Math.max(far, (await replayStatus(S)).fromUs)); await sleep(150); await seek(target);
    await waitFor(async () => { const r = await replayStatus(S); return r?.clockUs === target && r.state !== 'playing'; }, { timeoutMs: 600_000, what: 'replay at the newer target' });
    await waitClock(S, target);
    const d = await waitFor(async () => { const x = await digestCheck(S, S.primary, target, 'PL-SEEK-SUPERSEDE'); return x.same ? x : null; }, { timeoutMs: 20_000, everyMs: 1000, what: 'tape at the target' }).catch(() => digestCheck(S, S.primary, target, 'PL-SEEK-SUPERSEDE'));
    const toasts = await toastsSince(page, at0);
    const r = await replayStatus(S);
    return pass(r.clockUs === target && d.same, { first: utcInput(far) + 'Z', newer: utcInput(target) + 'Z', clock: new Date(r.clockUs / 1000).toISOString(), tapeEqual: d.same, n: d.shown?.n, replacedToast: toasts.some(t => /replaced by a newer one/.test(t)), toasts: toasts.slice(0, 5),
      note: 'the earlier seek may finish before the newer one arrives on a fast desk (then no "replaced" notice); the criterion is the newer target, exact' });
  });

  for (const fn of [...PLATFORM_STEPS].sort((a, b) => (a.order ?? 50) - (b.order ?? 50))) await fn(S);
}
/** Further platform checks, in run order (each registers itself with check()). */
const PLATFORM_STEPS = [];

// ---- platform-live suite (live RTH / Schwab; read-only on the provider side) -------------------------------------------------
const LIVE_STEPS = [];
async function liveChecks(S) {
  const { page, a } = S, src = S.liveSource = a.liveSource || 'rithmic';
  let ids = ((await hook(page, 'status'))?.markets || []).map(m => m.id).filter(id => id.startsWith(src + '|'));
  // Container only: instruments to watch for the check (the desk uses its own watch list), added from a Watchlist's "+ Add instrument".
  if (!ids.length && a.liveKeys) {
    const wl = await newPanel(page, 'Watchlist');
    for (const key of String(a.liveKeys).split(',')) {
      const [ex, sym] = key.split(':');
      await panelEl(page, wl).locator('button', { hasText: exact('+ Add instrument') }).click();
      const m = modal(page); await m.locator('.pick-top select').first().selectOption(src); await typeInPicker(S, m, ex, sym); await m.locator('.pick-row.typed').first().click(); await sleep(500);
    }
    await closePanel(page, wl);
    ids = await waitFor(async () => { const x = ((await hook(page, 'status'))?.markets || []).map(m => m.id).filter(id => id.startsWith(src + '|')); return x.length ? x : null; }, { timeoutMs: 60_000, what: 'live markets' });
    await sleep(20_000); // let the newly watched markets record for a while
  }
  S.liveIds = ids; S.report.liveMarkets = ids;
  S.report.note += ' · platform-live: ' + src + ' markets ' + ids.join(', ');
  if (!ids.length) { for (const id of Object.keys(PLATFORM).filter(k => CHECKS[k].script === 'platform-live')) await check(S, id, null, async () => skip('no ' + src + ' market on the desk\'s watch list')); return; }
  for (const fn of LIVE_STEPS) await fn(S);
}
/**
 * Session totals of a live market from today's recording at receive times atUs − 3 s, atUs and atUs + 3 s (the harness's own
 * reader). The desk's market holds what its current subscription received: the history window it asked for at subscribe (HTO
 * 'subscribe') and everything after (docs/LIVE_PROTOCOL.md). Records of an earlier subscription (before a desk restart or a
 * re-watch) are not in it except through that window, so the expected tape starts at the last subscribe window at or before atUs.
 *
 * Definition (unchanged): records = readRecords(TYPES, sessionStart − 6 h … atUs + 5 s) from the last such HTO on; each value =
 * sessionTotals(tapeFrom(records, cut-off).rows) + the tape's last price. Computed in one streamed pass: the records are never
 * held (a live ES / NQ day with MBO depth is millions of lines — holding them ran the harness out of its 4 GB heap), only the
 * tape of the current subscription; every subscribe window at or before atUs restarts the tape and the three cut-offs, which
 * is the same as starting at the last one; a cut-off's tape is read when the first record past it arrives (tapeFrom stops there).
 */
export async function liveTotals(S, key, atUs) {
  const start = sessionStartUs(atUs), cuts = [atUs - 3e6, atUs, atUs + 3e6];
  const value = tape => ({ ...sessionTotals(tape.rows, start), lastPrice: tape.rows.at(-1)?.price ?? null });
  let tape = new TapeBuilder({ source: S.liveSource }), taken = [], prices = new Set();
  await forEachRecord(S.store, { source: S.liveSource, key, fromUs: start - 6 * 3600e6, toUs: atUs + 5e6, types: TYPES }, r => {
    if (r[1] === 'HTO' && r[3] === 'subscribe' && r[0] <= atUs) { tape = new TapeBuilder({ source: S.liveSource }); taken = []; prices = new Set(); }
    if (taken.length === cuts.length) return; // every cut-off read: only a later subscribe window can change the answer
    while (taken.length < cuts.length && r[0] > cuts[taken.length]) { taken.push(value(tape)); if (taken.length === 1 && tape.rows.length) prices.add(tape.rows.at(-1).price); }
    if (taken.length < cuts.length) { tape.push(r); if (taken.length >= 1 && tape.rows.length) prices.add(tape.rows.at(-1).price); }
  });
  while (taken.length < cuts.length) { taken.push(value(tape)); if (taken.length === 1 && tape.rows.length) prices.add(tape.rows.at(-1).price); }
  // lastPrices: every last price the tape held at some moment of [at − 3 s, at + 3 s] (the price a row read in that window can show).
  return { minus: taken[0], at: taken[1], plus: taken[2], lastPrices: [...prices] };
}
/** tapeFrom(readRecords(opts).records, opts.toUs) without holding the records (every record read is ≤ toUs): bounded memory on a full day. */
async function streamedTape(store, opts) { const tape = new TapeBuilder({ source: opts.source }); await forEachRecord(store, opts, r => tape.push(r)); return tape.result(); }
const withinLive = (shownText, t, f, fmt) => [t.minus, t.at, t.plus].some(x => x[f] != null && fmt(x[f]) === shownText);
/** A shown last price traded at some moment of the ± 3 s window (not only at its three cut points: a fast market moves between them). */
export const lastWithin = (shownText, t, fmt) => (t.lastPrices || []).some(p => fmt(p) === shownText) || withinLive(shownText, t, 'lastPrice', fmt);
/** A shown session volume (rounded K / M text) lies between the volumes at the window's ends (volume only grows). */
export function volumeWithin(shownText, t) {
  const n = parseVolumeText(shownText); if (n == null || t.minus?.volume == null || t.plus?.volume == null) return false;
  return n >= parseVolumeText(volumeText(t.minus.volume)) && n <= parseVolumeText(volumeText(t.plus.volume));
}
export function parseVolumeText(v) { const m = /^(-?[\d.]+)([KMB]?)$/.exec(String(v ?? '').trim()); return m ? Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : null; }

// ---- --print-expected platform ---------------------------------------------------------------------------------------------
/** Exact expected values for the manual steps of the platform rows, from the harness's own rules (no desk, no browser). */
export async function printExpected(a) {
  const day = a.day || '2026-10-12', atUs = a.at ? chicagoUs(a.at) : chicagoUs(day + ' 11:58:00'), p = zoneParts(atUs, CT), td = ymd(p.y, p.m, p.d), d = cmeEquityDay(td);
  const L = [], h = t => L.push('', '## ' + t), li = t => L.push('- ' + t);
  L.push('# Expected values — platform rows (harness rules; docs/ACCEPTANCE.md)', '', 'Target ' + zoneText(atUs) + ' CT (' + new Date(atUs / 1000).toISOString() + '). Re-derived by scripts/acceptance/checks/platform.mjs, never by desk code.');
  h('F18.01 sessions (CME equity index, trade date ' + td + ')'); li('Session ' + zoneText(d.open) + ' → ' + zoneText(d.close) + ' CT; RTH ' + zoneText(d.rth[0]) + ' → ' + zoneText(d.rth[1]) + ' CT');
  for (const [n, f, t] of d.segments) li(n + ': ' + zoneText(f) + ' → ' + zoneText(t));
  h('F18.02 market state'); li('At the target: ' + cmeEquityState(atUs) + ' (CME equity weekday table; 16:00–17:00 CT closed)');
  const q = Math.ceil(p.m / 3) * 3 - 3; // the quarter before the target's
  h('F18.03 roll calendar (ES; default 8 calendar days before the third-Friday expiry)'); for (const r of equityRolls('ES', q ? p.y : p.y - 1, q || 12, 4)) li(r.contract + ': last trade ' + r.expiry + ', roll ' + r.roll + ' → ' + r.next);
  li('Continuous ES chart roll marks (manual step): ' + equityRolls('ES', 2026, 9, 2).map(r => r.roll + ' ' + r.contract + '→' + r.next).join(', '));
  h('F17.02 / F01 specifications (CME Group)'); for (const [k, v] of Object.entries(SPECS)) li(k + ': tick ' + v.tick + ', tick value ' + v.tickValue + ' ' + v.currency + ', point value ' + v.pointValue + ' — ' + v.basis);
  li("Treasury price text: 112.515625 → " + treasuryText(112.515625) + ', 112.5 → ' + treasuryText(112.5) + '; 6J 0.0066945 → ' + priceText('6J', 0.0066945, 0.0000005));
  { const e = expectedMoveOf(100, 0.2), f = expectedMoveOf(600, 0.2); h('F14.05 expected move (docs/OPTIONS.md §13)'); li('daily = spot × ATM IV × √(1/252); 30 min = spot × ATM IV × √(30/390/252) (252 trading days of 390 minutes); bands spot ± k·move, k = 1, 2'); li('S 100, IV 0.20 → daily ±' + e.daily.toFixed(6) + ', 30 min ±' + e.m30.toFixed(6) + '; S 600, IV 0.20 → daily ±' + f.daily.toFixed(2) + ', 30 min ±' + f.m30.toFixed(2)); }
  h('F18.04 corporate actions'); li('AAPL split 2020-08-31 ratio 4: adjusted close before 2020-08-31 = close ÷ 4, adjusted volume = volume × 4; from 2020-08-31 unchanged');
  h('F16 journal (worked example A, ESZ6, $50 per point)'); for (const m of ['fifo', 'average']) li(m + ': realized ' + JOURNAL_A[m].realized.toFixed(2) + ', day nets ' + Object.entries(JOURNAL_A[m].dayNet).map(([k, v]) => k + ' ' + v.toFixed(2)).join(' / ') + ', day drawdown ' + JOURNAL_A[m].dayDrawdown.toFixed(2));
  li('round trip: qty 3, gross 200.00, commission 12.60, net 187.40');
  h('Automated checks of these rows (run.mjs --suite platform / platform-live)');
  for (const [id, , , ids, manual] of ROWS) { const mine = ids.filter(c => MINE.has(CHECKS[c]?.script)); if (mine.length || /^F1[4-9]/.test(id)) li(id + ': ' + (mine.join(' ') || 'manual') + ' — manual: ' + manual); }
  console.log(L.join('\n'));
  return { lines: L.length };
}

// ---- F18.01 / F18.02 / F18.03: Sessions panel, market state, roll calendar ---------------------------------------------------
/** Rows of the tables of a panel: [{ head: [...], rows: [[...], ...] }]. */
const tablesOf = (page, id, sel = 'table') => panelEl(page, id).evaluate((el, sel) => [...el.querySelectorAll(sel)].map(t => { const tr = [...t.querySelectorAll('tr')]; return { head: [...(tr[0]?.children || [])].map(c => c.textContent.trim()), rows: tr.slice(1).map(r => [...r.children].map(c => c.textContent.trim())) }; }), sel);
/** "label → value" rows (.stat-row: a label span and a <b> value). */
const statRows = (page, id, sel = '.stat-row') => panelEl(page, id).evaluate((el, sel) => [...el.querySelectorAll(sel)].map(r => [r.children[0]?.textContent.trim(), r.querySelector('b')?.textContent.trim()]), sel);
const rootOf = key => /:([A-Z0-9]+?)[FGHJKMNQUVXZ]\d{1,2}$/.exec(key)?.[1] || null;
const EQUITY_ROOTS = new Set(['ES', 'NQ', 'RTY', 'YM', 'MES', 'MNQ', 'M2K', 'MYM']);

PLATFORM_STEPS.push(async S => {
  const { page } = S, sym = S.primary.split(':')[1], root = rootOf(S.primary);
  if (!EQUITY_ROOTS.has(root)) { for (const id of ['PL-SESSIONS', 'PL-MARKET-STATE', 'PL-ROLLS']) await check(S, id, S.primary, async () => skip('primary ' + S.primary + ' is not a CME equity-index future: the harness re-derives that calendar only')); return; }
  const p = zoneParts(S.atUs, CT), tradeDate = ymd(p.y, p.m, p.d), day = cmeEquityDay(p.h >= 17 ? addDaysYmd(tradeDate, 1) : tradeDate);
  await showPanel(page, S.mainRef);
  const id = S.sessionsPanel = await addPanel(page, 'sessions', { link: 'none', marketId: S.pid });
  await waitFor(async () => (await statRows(page, id, '.sessions-state .stat-row')).length > 3, { timeoutMs: 30_000, what: 'Sessions panel' });
  await sleep(1200);
  await check(S, 'PL-SESSIONS', S.primary, async () => {
    const st = Object.fromEntries((await statRows(page, id, '.sessions-state .stat-row')).slice(1));
    const want = { Clock: zoneText(S.atUs) + ' (replay position)', Session: zoneText(day.open) + ' → ' + zoneText(day.close), RTH: zoneText(day.rth[0]) + ' → ' + zoneText(day.rth[1]) };
    if (perturbed(S, 'PL-SESSIONS')) want.RTH = zoneText(day.rth[0] + 60e6) + ' → ' + zoneText(day.rth[1]);
    const seg = (await tablesOf(page, id, '.sessions-table')).find(t => t.head[0] === 'Segment');
    const segWant = day.segments.map(([n, a, b]) => [n, zoneText(a), zoneText(b)]), segShown = (seg?.rows || []).map(r => r.slice(0, 3));
    const fields = Object.keys(want).map(k => ({ field: k, shown: st[k] ?? null, expected: want[k] })), tradeOk = String(st['Trade date'] || '').startsWith(day.tradeDate);
    const ok = fields.every(f => f.shown === f.expected) && tradeOk && JSON.stringify(segShown) === JSON.stringify(segWant);
    return pass(ok, { tradeDate: { shown: st['Trade date'], expected: day.tradeDate }, fields: fields.filter(f => f.shown !== f.expected).length ? fields : fields.map(f => f.field + ' ' + f.shown), segments: { shown: segShown, expected: segWant },
      basis: 'CME Globex equity weekday table (docs/SESSIONS.md): session 17:00 CT the evening before → 16:00 CT, RTH 08:30–15:00 CT; segments of the CME Globex preset' });
  });
  await check(S, 'PL-MARKET-STATE', S.primary, async () => {
    const want = cmeEquityState(S.atUs) + (perturbed(S, 'PL-MARKET-STATE') ? 'x' : '');
    const st = Object.fromEntries((await statRows(page, id, '.sessions-state .stat-row')).slice(0, 1).map(([a, b]) => ['state', b]));
    // The status bar shows one chip per ready store with an exchange, in store order, at most 6: the replay primary's chip is the
    // one at its index (a live store of the same symbol — e.g. the desk's default chart — has its own chip at the live clock). A replay chip is marked REPLAY (O1).
    const chips = await page.locator('footer.statusbar .market-state').allInnerTexts(), shownStores = (await hook(page, 'stores')).filter(x => x.ready && x.exchange).slice(0, 6).map(x => x.id);
    const chipAt = shownStores.indexOf(S.pid), chip = chipAt >= 0 && chips.length === shownStores.length ? chips[chipAt] : chipAt >= 0 ? chips.find(t => t.startsWith('REPLAY ' + sym + ' ')) ?? null : null;
    await showPanel(page, S.statsPanels[0]);
    const stats = Object.fromEntries(await statRows(page, S.statsPanels[0]));
    const shown = { sessionsPanel: st.state, statusBar: chip, sessionStats: stats['Market state'] ?? null };
    const ok = shown.sessionsPanel === want && shown.sessionStats === want && (chip == null || chip === 'REPLAY ' + sym + ' ' + want);
    return pass(ok, { at: zoneText(S.atUs) + ' CT (replay clock)', shown, expected: want, chips, chipStores: shownStores, note: chip == null ? 'status bar shows at most 6 chips; ' + sym + ' not among them' : undefined });
  });
  await check(S, 'PL-ROLLS', S.primary, async () => {
    await showPanel(page, id);
    const read = async () => (await tablesOf(page, id, '.sessions-table')).find(t => t.head[0] === 'Contract')?.rows || [];
    const year = 2020 + Number(S.primary.slice(-1)) + (Number(S.primary.slice(-1)) < 6 ? 10 : 0), month = MONTHS[S.primary.slice(-2, -1)];
    const prev = month === 3 ? [year - 1, 12] : [year, month - 3];
    const out = [];
    for (const [rule, opt] of [['default (8 calendar days)', 'default'], ['5 business days', 'bd5']]) {
      if (opt !== 'default') { await panelEl(page, id).locator('select').filter({ has: page.locator('option[value="bd5"]') }).selectOption(opt); await sleep(1500); }
      const want = equityRolls(root, prev[0], prev[1], 3, opt === 'bd5' ? { days: 5, unit: 'business' } : {});
      if (perturbed(S, 'PL-ROLLS')) want[1].roll = addDaysYmd(want[1].roll, 1);
      const rows = await read();
      for (const w of want) { const r = rows.find(x => x[0].startsWith(w.contract + ' ')); out.push({ rule, contract: w.contract, shown: r ? { expiry: r[1], roll: r[3] } : null, expected: { expiry: w.expiry, roll: w.roll + ' → ' + w.next } }); }
    }
    await panelEl(page, id).locator('select').filter({ has: page.locator('option[value="bd5"]') }).selectOption('default');
    const ok = out.every(x => x.shown && x.shown.expiry === x.expected.expiry && x.shown.roll === x.expected.roll);
    return pass(ok, { rows: out, basis: 'third Friday (docs/REFERENCE.md); roll 8 calendar days before (CME, TradeDesk default) or 5 business days before (docs/SESSIONS.md#rolls)' });
  });
  await closePanel(page, id);
});

// ---- Scanner and Correlation viewer (register rows), on the replay's instruments ---------------------------------------------
/** Expected session totals of every key at `atUs` (the reader, one instrument at a time). */
async function sessionVolumes(S, atUs) {
  if (S.volumesAt?.atUs === atUs) return S.volumesAt.byKey;
  const byKey = {}; for (const k of S.keys) { const rows = (await S.exp.tape(k, atUs)).rows; byKey[k] = sessionTotals(rows, sessionStartUs(atUs)); if (k !== S.primary && k !== S.keys[1]) S.exp.forget(k); }
  S.volumesAt = { atUs, byKey }; return byKey;
}
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-SCANNER', null, async () => {
    await showPanel(page, S.mainRef);
    const id = S.scannerPanel = await newPanel(page, 'Scanner'), P = panelEl(page, id);
    await P.locator('button.scan-list').click();
    await modal(page).locator('textarea').fill(S.ids.join('\n')); await dialogButton(page, 'Save');
    await P.locator('th.sortable', { hasText: /^Volume/ }).click();
    await sleep(2500);
    const t = (await tablesOf(page, id, 'table.grid'))[0], head = t.head, vi = head.findIndex(x => /^Volume/.test(x)), si = 0;
    const shown = t.rows.filter(r => r.length > vi).map(r => ({ symbol: r[si].replace(/ ·SIM$/, ''), volume: r[vi] }));
    const vols = await sessionVolumes(S, S.atUs), want = S.keys.map(k => ({ symbol: k.split(':')[1], volume: vols[k].volume })).sort((a, b) => b.volume - a.volume);
    if (perturbed(S, 'PL-SCANNER')) want[0].volume = Math.round(want[0].volume * 1.1); // visible at the column's rounding
    const bySym = Object.fromEntries(want.map(w => [w.symbol, volumeText(w.volume)]));
    const valuesOk = shown.length === want.length && shown.every(r => bySym[r.symbol] === r.volume);
    const orderOk = JSON.stringify(shown.map(r => bySym[r.symbol] != null ? want.find(w => w.symbol === r.symbol).volume : null)) === JSON.stringify(want.map(w => w.volume));
    return pass(valuesOk && orderOk && /▼/.test(head[vi]), { sortedBy: head[vi], shown, expected: want.map(w => ({ symbol: w.symbol, volume: volumeText(w.volume), exact: w.volume })), valuesOk, orderOk, sessionFrom: new Date(sessionStartUs(S.atUs) / 1000).toISOString() });
  });
  await check(S, 'PL-CORRELATION', null, async () => {
    const other = S.keys.find(k => /:NQZ?\w*$/.test(k) && !/MNQ/.test(k)) || S.keys[1];
    await showPanel(page, S.mainRef);
    const id = S.corrPanel = await newPanel(page, 'Correlation'), P = panelEl(page, id);
    // The scanner's ⇄ sends a row to the correlation panel of its link group (both green); the panel starts with the green market.
    await P.locator('select.corr-window-mode').selectOption('time');
    await P.locator('select').filter({ has: page.locator('option[value="86400"]') }).selectOption('1800');
    await P.locator('select').filter({ has: page.locator('option[value="900"]') }).selectOption('60');
    await P.locator('select.corr-returns').selectOption('log'); await P.locator('select.corr-missing').selectOption('ffill');
    await showPanel(page, S.scannerPanel);
    const chips0 = await panelEl(page, id).locator('.corr-chip').allInnerTexts();
    for (const k of [S.primary, other]) if (!chips0.some(c => c.startsWith(k.split(':')[1]))) await panelEl(page, S.scannerPanel).locator('tr', { has: page.locator('td', { hasText: exact(k.split(':')[1]) }) }).locator('button[title^="Compare"]').click();
    await showPanel(page, id); await sleep(2500);
    const chips = (await panelEl(page, id).locator('.corr-chip').allInnerTexts()).map(c => c.replace('✕', '').trim());
    const t = (await tablesOf(page, id, 'table.corr-matrix'))[0]; if (!t) return skip('no correlation matrix drawn', { chips });
    const names = t.head.slice(1), ia = names.indexOf(S.primary.split(':')[1]), ib = names.indexOf(other.split(':')[1]);
    if (ia < 0 || ib < 0) return pass(false, { chips, matrix: t, note: 'instruments not both in the panel' });
    const cell = t.rows[ia][ib + 1], m = /^(—|-?\d+\.\d\d)(?: \(n (\d+)\))?$/.exec(cell);
    const ra = (await S.exp.tape(S.primary, S.atUs)).rows, rb = (await S.exp.tape(other, S.atUs)).rows;
    const want = correlationOf(ra, rb, { stepSec: 60, windowSec: 1800 });
    const wantText = want.r == null ? '—' : want.r.toFixed(2), wantN = want.n + (perturbed(S, 'PL-CORRELATION') ? 1 : 0);
    const ok = m && m[1] === wantText && Number(m[2]) === wantN;
    return pass(ok, { header: t.head[0], cell, expected: { r: wantText, n: wantN, rExact: want.r, window: new Date(want.from / 1000).toISOString() + ' → ' + new Date(want.to / 1000).toISOString() }, pair: [S.primary, other],
      rule: 'last trade per 1-min interval over 30 min ending at the newest print, forward-filled, log returns, Pearson (docs/SCANNER.md#correlation)' });
  });
  await closePanel(page, S.corrPanel); await closePanel(page, S.scannerPanel);
});

// ---- F17.05: Overlay Symbol on a chart (percent scale) --------------------------------------------------------------------------
PLATFORM_STEPS.push(async S => {
  const { page } = S, other = S.keys.find(k => /:NQZ?\w*$/.test(k) && !/MNQ/.test(k)) || S.keys[1];
  await check(S, 'PL-OVERLAY', S.primary, async () => {
    await showPanel(page, S.mainRef);
    const id = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [], stats: { enabled: false, rows: [] } } });
    await drawn(page, id, S.pid, 120_000);
    await panelEl(page, id).locator('button[title="Chart menu"]').click(); await pickMenu(page, 'Overlay symbol…');
    const pk = modal(page); const [ex, sym] = other.split(':');
    await pk.locator('select').filter({ has: page.locator('option[value="' + ex + '"]') }).first().selectOption(ex);
    await pk.locator('input[type="search"]').fill(sym); await pk.locator('.pick-row.typed').first().click();
    await modal(page).locator('select').first().selectOption('percent'); await dialogButton(page, 'Save');
    const d = await waitFor(async () => { const p = await panelData(page, id); return p?.data?.overlay?.ok ? p.data.overlay : null; }, { timeoutMs: 60_000, what: 'overlay drawn' }).catch(async () => (await panelData(page, id))?.data?.overlay ?? null);
    const p = await panelData(page, id);
    await closePanel(page, id);
    if (!d?.ok) return pass(false, { overlay: d });
    // Expected: chart 5-minute bars from the recording; the overlay's last print before each next bar's start (≤ clock).
    const ra = (await S.exp.tape(S.primary, S.atUs)).rows, rb = (await S.exp.tape(other, S.atUs)).rows, tick = (await hook(page, 'stores')).find(s => s.id === S.pid).tickSize;
    const bars = timeBars(ra, 300, { tickSize: tick }), oth = []; let j = 0, last = null;
    for (let i = 0; i < bars.length; i++) { const end = i + 1 < bars.length ? bars[i + 1].start : S.atUs + 1; while (j < rb.length && rb[j].t < end && rb[j].t <= S.atUs) { last = rb[j].price; j++; } oth.push(last); }
    const a = oth.findIndex(v => v != null); if (a < 0) return pass(false, { note: 'no overlay prints in the recording' });
    const factor = bars[a].close / oth[a] * (perturbed(S, 'PL-OVERLAY') ? 1.001 : 1), k = oth.length - 1, nq = (oth[k] / oth[a] - 1) * 100, es = (bars[k].close / bars[a].close - 1) * 100;
    const shownPct = (d.latest?.text || '').match(/[+−-]?\d+\.\d+(?=%)/g)?.map(x => Number(x.replace('−', '-'))) || [];
    const ok = d.anchor?.time === bars[a].start && Math.abs(d.factor - factor) <= 1e-9 * factor && Math.abs(d.anchor.base - bars[a].close) < 1e-9 && Math.abs(d.anchor.other - oth[a]) < 1e-9 && shownPct.length === 2 && Math.abs(shownPct[0] - nq) < 0.0051 && Math.abs(shownPct[1] - es) < 0.0051;
    return pass(ok, { shown: { anchor: d.anchor, factor: d.factor, latest: d.latest?.text, label: d.label }, expected: { anchorTime: bars[a].start, anchorIso: new Date(bars[a].start / 1000).toISOString(), base: bars[a].close, other: oth[a], factor, latestPct: { [other]: +nq.toFixed(4), [S.primary]: +es.toFixed(4) } }, chartBars: p?.rendered?.bars,
      rule: 'docs/DEFINITIONS.md#overlay-symbol: anchor = first bar where both have a price; factor = chart close ÷ overlay price at the anchor; % change from the anchor' });
  });
});

/** Open a further replay from a new Replay panel (UTC times, the source, the given instruments, the range) and Go to `atUs`. */
async function openReplayUI(S, keys, fromUs, toUs, atUs = null) {
  const { page } = S; await showPanel(page, S.mainRef);
  const id = await newPanel(page, 'Replay'), P = panelEl(page, id);
  await P.locator('select.replay-tz').selectOption('utc'); await P.locator('select.replay-source').selectOption(S.source);
  for (const k of keys) await P.locator('input[data-key="' + k + '"]').check({ timeout: 60_000 });
  await setValue(P.locator('input.replay-from'), utcInput(fromUs)); await setValue(P.locator('input.replay-to'), utcInput(toUs));
  const before = new Set(((await hook(page, 'status'))?.replays || []).map(r => r.group));
  await P.locator('button.replay-open-btn').click();
  const rs = await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => !before.has(r.group)), { timeoutMs: 600_000, what: 'replay opened' });
  S.made.replays.push(rs.group); S.changes?.openedReplay?.(rs.group); // the restore closes it even when a check below throws
  if (atUs != null) try { await setValue(P.locator('input.replay-seek'), utcInput(atUs)); await P.locator('button.replay-go').click(); await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => r.group === rs.group)?.clockUs === Math.floor(atUs / 1e6) * 1e6, { timeoutMs: 600_000, what: 'second replay at the target' }); } // the seek input takes whole seconds (utcInput)
  catch (e) { await request(page, 'replay', { id: rs.ids[0], action: 'close' }).catch(() => {}); await closePanel(page, id).catch(() => {}); throw e; } // a timed-out seek leaves no replay behind (a desk restart would save it)
  return { panel: id, P, group: rs.group, idOf: Object.fromEntries(rs.keys.map((k, i) => [k, rs.ids[i]])), status: rs, close: async () => { await P.locator('button.replay-close').click().catch(() => {}); await sleep(500); await closePanel(page, id); } };
}

// ---- F01: instrument-aware precision (treasury 32nds, small decimal ticks) ------------------------------------------------------
const TREASURY = new Set(['ZN', 'ZB', 'ZF', 'ZT', 'UB', 'TN']);
const decimalsOf = tick => { const s = String(tick); if (/e-/.test(s)) return Number(s.split('e-')[1]) + (s.split('e-')[0].split('.')[1]?.length || 0); return s.split('.')[1]?.length || 0; };
export const priceText = (root, price, tick) => TREASURY.has(root) ? treasuryText(price) : price.toFixed(decimalsOf(tick));
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-PRECISION', null, async () => {
    const isPick = k => TREASURY.has(rootOf(k)) || ['6J', '6E', '6B', '6A', '6C'].includes(rootOf(k));
    let picks = S.keys.filter(isPick), idOf = S.idOf, extra = null, statsOf = k => S.statsPanels[S.keys.indexOf(k)];
    if (!picks.length) {
      // Not among the 12: a small second replay of ZN and 6J (when recorded that day) opened from a Replay panel at the target.
      const recorded = await recordedKeys(S.store, S.day, S.source), want = recorded.filter(k => /:ZN[A-Z]\d$/.test(k) || /:6J[A-Z]\d$/.test(k)).slice(0, 2);
      if (!want.length) return skip('no treasury or currency future recorded that day (manual step: ZN and 6J DOM / tape / axis)');
      extra = await openReplayUI(S, want, S.atUs - 1800e6, S.atUs + 60e6, S.atUs); picks = want; idOf = extra.idOf;
      const panels2 = {}; for (const k of want) panels2[k] = await addPanel(page, 'stats', { link: 'none', marketId: idOf[k] });
      statsOf = k => panels2[k]; extra.panels = Object.values(panels2);
      await waitFor(async () => { const all = await hook(page, 'stores'); return want.every(k => all.find(x => x.id === idOf[k])?.ready); }, { timeoutMs: 120_000, what: 'second replay markets' });
    }
    const out = [];
    for (const k of picks.slice(0, 3)) {
      const root = rootOf(k), st = (await hook(page, 'stores')).find(s => s.id === idOf[k]), tick = st.tickSize;
      const rows = (await S.exp.tape(k, S.atUs)).rows; S.exp.forget(k);
      const lastPrice = rows.at(-1)?.price; if (lastPrice == null) { out.push({ key: k, note: 'no prints before the target' }); continue; }
      const statsId = statsOf(k); await showPanel(page, statsId); await sleep(1200);
      const stats = Object.fromEntries(await statRows(page, statsId));
      const dom = await addPanel(page, 'dom', { link: 'none', marketId: idOf[k] });
      const dp = await drawn(page, dom, idOf[k], 60_000).catch(() => null), cells = dp?.data?.dom?.cells || {};
      await closePanel(page, dom);
      const priceCells = Object.entries(cells).filter(([, c]) => c.price != null).map(([t, c]) => ({ tick: Number(t), shown: c.price, expected: priceText(root, Number(t) * tick, tick) }));
      const bad = priceCells.filter(c => c.shown !== c.expected);
      let wantLast = priceText(root, lastPrice, tick); if (perturbed(S, 'PL-PRECISION')) wantLast += '0';
      // Tick / point value: compared as numbers (the row prints JavaScript's number text, e.g. 5e-7 for 0.0000005).
      const spec = SPECS[root], tp = /^(\S+) \/ (\S+) (\w+)$/.exec(stats['Tick / point value'] || ''), specOk = !spec || (tp && Number(tp[1]) === spec.tick && Number(tp[2]) === spec.pointValue && tp[3] === spec.currency);
      out.push({ key: k, last: { shown: stats.Last, expected: wantLast }, tickPoint: { shown: stats['Tick / point value'], expected: spec ? { tick: spec.tick, pointValue: spec.pointValue, currency: spec.currency } : 'no harness specification' }, domPriceCells: priceCells.length, domMismatches: bad.slice(0, 5),
        ok: stats.Last === wantLast && specOk && priceCells.length > 0 && !bad.length });
    }
    if (extra) { for (const id of extra.panels) await closePanel(page, id); await extra.close(); }
    return pass(out.length > 0 && out.every(x => x.ok), { instruments: out, ...(extra ? { secondReplay: extra.group + ' (' + picks.join(', ') + ')' } : {}), rule: "docs/REFERENCE.md: treasuries points'32nds (112'16.5), other prices at the tick's decimals; specifications: CME Group (harness table)" });
  });
  // ---- F02: accessible names of market panels (instrument and source state) ---------------------------------------------------
  await check(S, 'PL-A11Y', null, async () => {
    const labels = await page.evaluate(ids => ids.map(id => document.querySelector('[data-panel-id="' + id + '"]')?.getAttribute('aria-label') ?? null), S.statsPanels);
    const out = S.keys.map((k, i) => ({ key: k, label: labels[i], expected: '… — ' + k + ', replay ' + S.group + ', data ready' + (perturbed(S, 'PL-A11Y') ? '!' : '') }));
    const ok = out.every(x => x.label && x.label.endsWith(x.expected.slice(2)) && x.label.includes(x.key.split(':')[1]));
    return pass(ok, { panels: out.slice(0, 12), rule: 'docs/WORKSPACE.md: panel accessible name = title — instrument, source, data state' });
  });
  // ---- Read-only diagnostics: panel rows and the copied report equal the harness's own layout --------------------------------
  await check(S, 'PL-DIAGNOSTICS', null, async () => {
    await showPanel(page, S.mainRef);
    const id = await newPanel(page, 'Diagnostics (read-only)'), P = panelEl(page, id);
    await waitFor(async () => (await P.locator('.diag-row').count()) > 3, { timeoutMs: 20_000, what: 'diagnostics rows' });
    await sleep(1200);
    const rows = await P.locator('.diag-row').evaluateAll(els => els.map(e => ({ label: e.querySelector('.diag-label')?.textContent.replace(/: $/, ''), value: e.children[1]?.textContent, level: e.dataset.level })));
    const ids = (await panels(page)).map(p => p.id), hello = await hook(page, 'hello');
    const missing = ids.filter(i => !rows.some(r => (r.value || '').endsWith('id ' + i)));
    const fileRow = rows.find(r => r.label === 'File version'), link = rows.find(r => r.label === 'Server link');
    const sources = Object.keys(hello?.status?.sources || {}), srcMissing = sources.filter(s => !rows.some(r => r.label === s));
    let copied = null; const t0 = Date.now();
    await P.locator('button.diag-copy').click(); await sleep(600);
    try { copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText())); } catch (e) { copied = { error: String(e.message || e), toasts: await toastsSince(page, t0) }; }
    await closePanel(page, id);
    const copyOk = copied && !copied.error ? JSON.stringify(copied.panels.map(p => p.id).sort()) === JSON.stringify(ids.sort()) && copied.connection === 'open' : null;
    const ok = !missing.length && /^3\b/.test(fileRow?.value || '') && link?.value === 'connected' && !srcMissing.length && copyOk !== false && !perturbed(S, 'PL-DIAGNOSTICS');
    return pass(ok, { panels: ids.length, panelsMissingFromRows: missing, fileVersion: fileRow?.value, serverLink: link?.value, sources, sourcesMissing: srcMissing, copiedReport: copied?.error ? copied : copied ? { panels: copied.panels?.length, connection: copied.connection, workspace: copied.workspace?.name } : null, copyMatches: copyOk,
      note: copyOk == null ? 'the browser refused clipboard reading here: the copied report was not compared' : undefined });
  });
});

// ---- Preserved history and provenance; full trading-day coverage --------------------------------------------------------------
const fmtUtc = us => new Date(Math.floor(us / 1000)).toISOString().slice(0, 19).replace('T', ' ');
/** The coverage notes the Replay panel must show for an instrument, from the harness's own reading of the files. */
function coverageExpect(c, fromUs, toUs) {
  const hourOf = us => Math.floor(us / 3600e6);
  const quiet = c.quiet.filter(q => hourOf(q.toUs) - hourOf(q.fromUs) <= 1), missingHours = c.quiet.reduce((n, q) => n + Math.max(0, hourOf(q.toUs) - hourOf(q.fromUs) - 1), 0);
  return { starts: c.firstUs != null && c.firstUs > fromUs ? fmtUtc(c.firstUs) : null, ends: c.lastUs != null && c.lastUs < toUs ? fmtUtc(c.lastUs) : null, quiet: quiet.length, missingHours, damaged: c.damaged, gaps: c.gaps, absent: c.firstUs == null };
}
function coverageShown(notes, key) {
  const mine = notes.filter(n => n.startsWith(key + ': ')).map(n => n.slice(key.length + 2));
  const t = re => mine.map(n => re.exec(n)?.[1]).find(Boolean) ?? null;
  return { starts: t(/^Recording starts at (\S+ \S+)/), ends: t(/^Recording ends at (\S+ \S+)/), quiet: mine.filter(n => n.startsWith('No messages')).length,
    missingHours: mine.filter(n => n.startsWith('Not recorded')).length, damaged: mine.filter(n => n.startsWith('Damaged recording')).length, gaps: Number(t(/^Data source reported lost data (\d+)×/) || 0), absent: mine.some(n => n.startsWith('Nothing recorded')), notes: mine };
}
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-COVERAGE', null, async () => {
    await showPanel(page, S.replayPanel);
    const notes = (await panelEl(page, S.replayPanel).locator('.replay-note').allInnerTexts()).map(x => x.trim());
    const r = await replayStatus(S), out = [];
    for (const k of S.keys) {
      const want = coverageExpect(await coverageOf(S.store, S.source, k, r.fromUs, r.toUs), r.fromUs, r.toUs), shown = coverageShown(notes, k);
      if (perturbed(S, 'PL-COVERAGE') && k === S.primary) want.quiet += 1;
      const same = ['starts', 'ends', 'quiet', 'damaged', 'gaps', 'absent'].every(f => shown[f] === want[f]) && (want.missingHours === 0) === (shown.missingHours === 0);
      out.push({ key: k, same, shown: { ...shown, notes: shown.notes.slice(0, 4) }, expected: want });
    }
    return pass(out.every(x => x.same), { range: fmtUtc(r.fromUs) + ' → ' + fmtUtc(r.toUs) + ' UTC', instruments: out.map(x => x.same ? { key: x.key, ...x.expected } : x),
      rule: 'Replay panel coverage notes (UTC): recording start / end, stretches of ≥ 2 min without a message, hours not recorded, damaged segments, GAP lines — re-read from the files by the harness' });
  });
  await check(S, 'PL-DAY-COVERAGE', S.primary, async () => {
    const root = rootOf(S.primary); if (!EQUITY_ROOTS.has(root)) return skip('primary is not a CME equity-index future');
    const p = zoneParts(S.atUs, CT), day = cmeEquityDay(ymd(p.y, p.m, p.d));
    await showPanel(page, S.mainRef);
    const id = await newPanel(page, 'Replay'), P = panelEl(page, id);
    await P.locator('select.replay-tz').selectOption('utc'); await P.locator('select.replay-source').selectOption(S.source);
    await P.locator('input[data-key="' + S.primary + '"]').check({ timeout: 60_000 });
    await setValue(P.locator('input.replay-from'), utcInput(day.open)); await setValue(P.locator('input.replay-to'), utcInput(day.close - 1e6));
    const before = new Set(((await hook(page, 'status'))?.replays || []).map(r => r.group));
    await P.locator('button.replay-open-btn').click();
    const rs = await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => !before.has(r.group)), { timeoutMs: 600_000, what: 'session replay opened' });
    S.made.replays.push(rs.group);
    await sleep(1500);
    const notes = (await P.locator('.replay-note').allInnerTexts()).map(x => x.trim());
    await P.locator('button.replay-close').click().catch(() => {});
    const cov = await coverageOf(S.store, S.source, S.primary, rs.fromUs, rs.toUs), want = coverageExpect(cov, rs.fromUs, rs.toUs), shown = coverageShown(notes, S.primary);
    const consistent = ['starts', 'ends', 'quiet', 'damaged', 'gaps', 'absent'].every(f => shown[f] === want[f]);
    const full = !want.absent && cov.firstUs - day.open <= 60e6 && day.close - cov.lastUs <= 60e6 * 5 && !want.quiet && !want.missingHours && !want.damaged && !perturbed(S, 'PL-DAY-COVERAGE');
    return pass(consistent && full, { session: zoneText(day.open) + ' → ' + zoneText(day.close) + ' CT', recorded: { first: cov.firstUs && fmtUtc(cov.firstUs), last: cov.lastUs && fmtUtc(cov.lastUs), quiet: cov.quiet.slice(0, 5).map(q => fmtUtc(q.fromUs) + ' → ' + fmtUtc(q.toUs)) },
      panelMatchesFiles: consistent, shown: { ...shown, notes: shown.notes.slice(0, 6) }, expected: want, fullCoverage: full,
      rule: 'the session (17:00 CT → 16:00 CT) recorded from within 1 min of the open to within 5 min of the close, no stretch ≥ 2 min without a message, no hour missing, no damaged segment' });
  });
});

// ---- F16.01–F16.05: journal (harness CSV: worked example A + one NQZ6 round trip) --------------------------------------------
// Runs only when the desk's journal is empty before the run: it is then emptied again with the desk's own confirmed
// "delete everything" (deleting one import would leave the journal's "latest import" name behind — see the handoff).
const JOURNAL_IDS = ['PL-JOURNAL-IMPORT', 'PL-JOURNAL-LEDGER', 'PL-JOURNAL-REVIEW', 'PL-JOURNAL-HYPO', 'PL-JOURNAL-EXPORT'];
const CSV_NAME = 'td-acceptance-fills.csv';
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page } = S;
  if (!wants(S, JOURNAL_IDS)) return;
  if (!S.before.journalEmpty) { for (const id of JOURNAL_IDS) await check(S, id, null, async () => skip('the desk journal is not empty: the harness never imports into Kevin\'s journal — do the manual step (docs/ACCEPTANCE.md)', { journal: S.before.journal })); return; }
  const nqFrom = Math.floor((S.atUs - 600e6) / 1e6) * 1e6, nqTo = Math.floor((S.atUs - 300e6) / 1e6) * 1e6, csv = Buffer.from(journalCsv(nqFrom, nqTo));
  await showPanel(page, S.mainRef);
  const id = await newPanel(page, 'Trade journal'), P = panelEl(page, id);
  S.made.journal = true;
  const importFile = async () => {
    await P.locator('input[type="file"][accept^=".csv"]').setInputFiles({ name: CSV_NAME, mimeType: 'text/csv', buffer: csv });
    const m = modal(page); await m.locator('select').first().selectOption('rithmic'); await sleep(300);
    const preview = (await m.locator('p').allInnerTexts()).join(' | ');
    const t0 = Date.now(); await dialogButton(page, 'Import'); await sleep(1500);
    return { preview, toasts: await toastsSince(page, t0) };
  };
  const journal = () => request(page, 'journal-get');
  await check(S, 'PL-JOURNAL-IMPORT', null, async () => {
    const first = await importFile(), j1 = await journal(), second = await importFile(), j2 = await journal();
    const want = { rows: 6, fills: 6, added1: 6, added2: 0, dup2: 6 + (perturbed(S, 'PL-JOURNAL-IMPORT') ? 1 : 0) };
    const ok = /6 data rows → 6 fills, 0 not filled, 0 with problems/.test(first.preview) && /6 new, 0 already there/.test(first.preview) && /0 new, 6 already there/.test(second.preview)
      && j1.executions.length === want.fills && j2.executions.length === want.fills && j2.imports.length === 2 && j2.imports[1].added === want.added2 && j2.imports[1].duplicates === want.dup2;
    return pass(ok, { first: first.preview, second: second.preview, toasts: [...first.toasts, ...second.toasts].filter(t => t.includes(CSV_NAME)), journal: { executions: j2.executions.length, imports: j2.imports.map(i => ({ added: i.added, duplicates: i.duplicates, preset: i.preset })) }, expected: want });
  });
  if (S.only && !S.only.has('PL-JOURNAL-IMPORT')) await importFile(); // the other journal checks need the harness's fills
  const riskRows = async () => Object.fromEntries(await statRows(page, id, '.journal-risk .stat-row'));
  const dayRows = async () => { const d = P.locator('details.journal-days'); if (!(await d.evaluate(e => e.open))) await d.locator('summary').click(); return ((await tablesOf(page, id, 'details.journal-days table'))[0]?.rows || []).map(r => ({ day: r[0], net: num(r[5]) })); };
  await check(S, 'PL-JOURNAL-LEDGER', 'ESZ6', async () => {
    await P.locator('.panel-toolbar select').first().selectOption('ESZ6');
    const methodSel = P.locator('.panel-toolbar select').filter({ has: page.locator('option[value="average"]') });
    const out = {};
    for (const method of ['fifo', 'average']) {
      await methodSel.selectOption(method); await sleep(1200);
      const r = await riskRows(), days = await dayRows(), w = JOURNAL_A[method];
      const realized = num(Object.entries(r).find(([k]) => k.startsWith('Realized'))?.[1]), dd = Math.abs(num(Object.entries(r).find(([k]) => k.startsWith('Day drawdown'))?.[1]));
      const dayOk = Object.entries(w.dayNet).every(([d, v]) => days.some(x => x.day === d && Math.abs(x.net - v) < 0.005));
      out[method] = { realized: { shown: realized, expected: w.realized }, dayDrawdown: { shown: dd, expected: w.dayDrawdown + (perturbed(S, 'PL-JOURNAL-LEDGER') ? 1 : 0) }, days: { shown: days, expected: w.dayNet }, ok: Math.abs(realized - w.realized) < 0.005 && Math.abs(dd - out_dd(w, S)) < 0.005 && dayOk };
    }
    const stats = Object.fromEntries(await statRows(page, id, '.bt-stats:not(.journal-risk) .stat-row'));
    const net = num(stats['Net P&L']), tripOk = Math.abs(net - JOURNAL_A.trip.net) < 0.005;
    await methodSel.selectOption('fifo'); await P.locator('.panel-toolbar select').first().selectOption('');
    return pass(out.fifo.ok && out.average.ok && tripOk, { ...out, roundTripNet: { shown: net, expected: JOURNAL_A.trip.net }, source: 'docs/JOURNAL.md worked example A (hand-derived)' });
  });
  await check(S, 'PL-JOURNAL-REVIEW', 'NQZ6', async () => {
    const row = P.locator('tr[data-trade]', { has: page.locator('td', { hasText: exact('NQZ6') }) }).first();
    const tripId = await row.getAttribute('data-trade');
    await row.locator('button', { hasText: exact('Review') }).click();
    const m = modal(page);
    await m.locator('input[type="text"]').first().fill('acceptance, harness'); await m.locator('textarea').first().fill('td acceptance harness note');
    await m.locator('input[type="file"]').setInputFiles({ name: 'td-acceptance.png', mimeType: 'image/png', buffer: pngBytes() });
    await waitFor(async () => (await m.innerText()).includes('td-acceptance.png'), { timeoutMs: 20_000, what: 'screenshot listed' });
    await dialogButton(page, 'Save'); await sleep(800);
    const j = await journal(), rv = j.reviews?.[tripId];
    // Replay link: the desk's recording of NQZ6 from 2 minutes before entry to 2 minutes after exit (Rithmic recordings first).
    const before = new Set(((await hook(page, 'status'))?.replays || []).map(r => r.group)), t0 = Date.now();
    await row.locator('button', { hasText: exact('Replay') }).click();
    const rs = await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => !before.has(r.group)), { timeoutMs: 120_000, what: 'trade replay' }).catch(() => null);
    if (rs) S.made.replays.push(rs.group);
    const toasts = await toastsSince(page, t0);
    const want = { tags: ['acceptance', 'harness'], screenshots: 1, fromUs: nqFrom - 120e6, toUs: nqTo + 120e6 + (perturbed(S, 'PL-JOURNAL-REVIEW') ? 1 : 0) };
    const ok = rv && JSON.stringify(rv.tags) === JSON.stringify(want.tags) && rv.note === 'td acceptance harness note' && rv.screenshots?.length === 1 && rs && rs.source === 'rithmic' && rs.keys?.[0]?.endsWith(':NQZ6') && rs.fromUs === want.fromUs && rs.toUs === want.toUs;
    if (rs) await request(page, 'replay', { id: rs.ids[0], action: 'close' }).catch(() => {});
    return pass(ok, { tripId, review: rv ? { tags: rv.tags, note: rv.note, screenshots: rv.screenshots?.length } : null, replay: rs ? { source: rs.source, keys: rs.keys, from: fmtUtc(rs.fromUs), to: fmtUtc(rs.toUs) } : null, expected: { ...want, from: fmtUtc(want.fromUs), to: fmtUtc(want.toUs) }, toasts: toasts.slice(0, 3),
      note: rs ? undefined : 'no Rithmic / Schwab recording of NQZ6 on that day: the replay link is not offered (simulated recordings never are)' });
  });
  await check(S, 'PL-JOURNAL-HYPO', 'ESZ6', async () => {
    const j0 = await journal();
    await P.locator('button.journal-hypo-menu').click(); await pickMenu(page, 'New reward/risk scenario…');
    const m = modal(page);
    await m.locator('input.sc-symbol').fill('ESZ6');
    for (const [cls, v] of [['sc-entry', 6500], ['sc-stop', 6490], ['sc-target', 6530], ['sc-qty', 1], ['sc-fee', 2.10], ['sc-mult', 50], ['sc-tick', 0.25]]) await m.locator('input.' + cls).fill(String(v));
    await m.locator('input.sc-cur').fill('USD'); await sleep(300);
    const lines = (await m.locator('.sc-result div').allInnerTexts()).join(' | ');
    await dialogButton(page, 'Save scenario'); await sleep(800);
    const j = await journal();
    // docs/JOURNAL.md#scenario: risk 10 pt (40 ticks) → 10×50 + 2×2.10 = 504.20; reward 30 pt (120 ticks) → 1500 − 4.20 = 1,495.80; R:R 3.00; net R:R 2.97; break-even 25.2 %.
    const want = ['R:R 3.00', 'net R:R 2.97', 'Risk 10 (40 ticks)', '504.20', 'Reward 30 (120 ticks)', '495.80', 'Break-even win rate 25.2%'].map(x => perturbed(S, 'PL-JOURNAL-HYPO') && x === '504.20' ? '504.21' : x);
    const sc = j.scenarios?.at(-1);
    // The Pattern Builder report of PL-PATTERN-STATS imported as a hypothetical backtest book (kept apart from fills).
    let book = null;
    if (S.patternReport) {
      await P.locator('input[type="file"][accept^=".json"]').setInputFiles({ name: 'td-acceptance-pattern.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(S.patternReport)) });
      await modal(page).locator('.bt-import-preview').waitFor({ timeout: 10_000 }).catch(() => {}); await dialogButton(page, 'Import as hypothetical').catch(() => {}); await sleep(1500);
      const jb = await journal(), b = jb.backtests?.at(-1); book = b ? { hypothetical: b.hypothetical, label: b.label, file: b.file, hits: b.hits?.length ?? b.results?.all?.hits ?? null } : { missing: true, toasts: await toastsSince(page, Date.now() - 5000) };
    }
    const ok = (!S.patternReport || (book && book.hypothetical === true)) && want.every(x => lines.includes(x)) && j.scenarios.length === j0.scenarios.length + 1 && sc?.hypothetical === true && sc.label === 'hypothetical' && j.executions.length === j0.executions.length && /Hypothetical/.test(await P.locator('details.journal-hypothetical').innerText().catch(() => 'Hypothetical'));
    return pass(ok, { shown: lines, expected: want, saved: sc ? { hypothetical: sc.hypothetical, label: sc.label, entry: sc.entry, stop: sc.stop, target: sc.target } : null, fillsUnchanged: j.executions.length === j0.executions.length, backtestBook: book ?? 'no Pattern Builder report in this run' });
  });
  await check(S, 'PL-JOURNAL-EXPORT', null, async () => {
    // The NQZ6 trade carries a review (made by PL-JOURNAL-REVIEW; made here when that check did not run).
    { const row = P.locator('tr[data-trade]', { has: page.locator('td', { hasText: exact('NQZ6') }) }).first(), tid = await row.getAttribute('data-trade');
      if (!(await journal()).reviews?.[tid]) { await row.locator('button', { hasText: exact('Review') }).click(); await modal(page).locator('input[type="text"]').first().fill('acceptance, harness'); await dialogButton(page, 'Save'); await sleep(800); } }
    const exportBtn = P.locator('.panel-toolbar button', { hasText: exact('Export ▾') });
    const trades = await download(page, async () => { await exportBtn.click(); await pickMenu(page, 'Trades (CSV)'); });
    const all = await download(page, async () => { await exportBtn.click(); await pickMenu(page, 'Everything (JSON)'); });
    const lines = trades.text.trim().split(/\r?\n/), head = lines[0].split(','), rows = lines.slice(1).map(l => Object.fromEntries(l.split(',').map((v, i) => [head[i], v])));
    const es = rows.find(r => r.symbol === 'ESZ6'), nq = rows.find(r => r.symbol === 'NQZ6'), bundle = JSON.parse(all.text);
    const csvOk = rows.length === 2 && Math.abs(Number(es?.net) - JOURNAL_A.trip.net) < 0.005 && Math.abs(Number(nq?.net) - (10 * 20 - 2 + (perturbed(S, 'PL-JOURNAL-EXPORT') ? 1 : 0))) < 0.005 && /acceptance; harness/.test(nq?.tags || '');
    // Deletion with confirmation: a wrong word deletes nothing; DELETE deletes the review, then everything.
    const tripId = nq?.trade_id, row = P.locator('tr[data-trade="' + tripId + '"]');
    const confirm = async word => { const m = modal(page); await m.locator('input[placeholder="DELETE"]').fill(word); await dialogButton(page, 'Delete'); await sleep(800); };
    await row.locator('button', { hasText: exact('Review') }).click(); await dialogButton(page, 'Delete review…'); await confirm('delete');
    const kept = Boolean((await journal()).reviews?.[tripId]);
    await row.locator('button', { hasText: exact('Review') }).click(); await dialogButton(page, 'Delete review…'); await confirm('DELETE');
    const removed = !(await journal()).reviews?.[tripId];
    await P.locator('.panel-toolbar button', { hasText: /^Privacy/ }).click(); await dialogButton(page, 'Delete everything…'); await confirm('DELETE');
    const after = await journal(), empty = !after.executions.length && !after.imports.length && !after.scenarios.length && !Object.keys(after.reviews || {}).length;
    return pass(csvOk && bundle.executions?.length === 6 && kept && removed && empty, { tradesCsv: rows.map(r => ({ symbol: r.symbol, direction: r.direction, qty: r.qty, net: r.net, tags: r.tags })), json: { file: all.name, executions: bundle.executions?.length, keys: Object.keys(bundle).slice(0, 12) },
      wrongWordKeptReview: kept, deleteRemovedReview: removed, deleteEverythingEmptied: empty });
  });
  await closePanel(page, id);
}, { order: 45 }));
const out_dd = (w, S) => w.dayDrawdown + (perturbed(S, 'PL-JOURNAL-LEDGER') ? 1 : 0);

// ---- F17.01 / F17.02: instrument picker and registry fields (offline: the picker's own classification; no provider search) ----
async function openPicker(S, chartId) {
  await panelEl(S.page, chartId).locator('button.tb-symbol').click();
  const m = modal(S.page); await m.locator('.pick-top select').first().selectOption('sim'); // no provider lookup from the platform suite
  return m;
}
async function typeInPicker(S, m, exchange, text) { await m.locator('.pick-top select').nth(1).selectOption(exchange); await m.locator('input[type="search"]').fill(text); await sleep(900); }
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await showPanel(page, S.mainRef);
  const chartId = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [] } });
  await drawn(page, chartId, S.pid, 120_000).catch(() => null);
  await check(S, 'PL-PICKER', 'CME:NQZ6', async () => {
    let m = await openPicker(S, chartId);
    await typeInPicker(S, m, 'CME', 'NQ');
    const vague = await m.locator('.pick-row.typed').first().innerText().catch(() => null);
    const t0 = Date.now(); await dialogButton(page, 'Select'); await sleep(600);
    const notPicked = (await toastsSince(page, t0)).find(t => t.startsWith('Not selected')) || null, after = (await panelData(page, chartId))?.marketId;
    m = await openPicker(S, chartId);
    await typeInPicker(S, m, 'CME', 'NQZ6');
    const exactRow = await m.locator('.pick-row.typed').first().innerText().catch(() => null);
    await m.locator('select[title="Browse the contract months of a product"]').selectOption('NQ'); await sleep(500);
    const rows = await m.locator('.pick-results .pick-row').allInnerTexts();
    const nq = rows.find(r => r.startsWith('NQZ6')) || null, wantExpiry = thirdFriday(2026, 12) + (perturbed(S, 'PL-PICKER') ? 'x' : '');
    await dialogButton(page, 'Cancel');
    const ok = vague && /browse contracts/.test(vague) && notPicked && after === S.pid && exactRow && /^NQZ6/.test(exactRow) && /\(exact\)/.test(exactRow) && nq && nq.includes('last trade ' + wantExpiry);
    return pass(ok, { typedNQ: vague, selectWithNQ: notPicked, chartMarketUnchanged: after === S.pid, typedNQZ6: exactRow, browseRow: nq, expectedLastTrade: wantExpiry, note: 'provider search (listed contracts) is the live step: platform-live / manual' });
  });
  await check(S, 'PL-REGISTRY', null, async () => {
    const out = [];
    for (const [ex, sym, root] of [['CBOT', 'ZNZ6', 'ZN'], ['CME', '6JZ6', '6J'], ['CME', 'ESZ6', 'ES']]) {
      const m = await openPicker(S, chartId); await typeInPicker(S, m, ex, sym);
      await m.locator('.pick-row.typed button.pick-info').first().click();
      const info = modal(page); await info.locator('table.info-grid').first().waitFor({ timeout: 10_000 });
      const rows = Object.fromEntries(await info.locator('table.info-grid').first().locator('tr').evaluateAll(trs => trs.map(tr => [tr.querySelector('th')?.textContent.trim(), tr.querySelector('td')?.textContent.trim()])));
      await dialogButton(page, 'Close'); await dialogButton(page, 'Cancel');
      const spec = SPECS[root], tick = Number(String(rows.Tick || '').split(/[ \[]/)[0]), value = num(String(rows['Tick value'] || '').split(' ')[0].replace('$', '')), pv = num(String(rows['Point value'] || '').split(' ')[0]);
      const want = { ...spec, tickValue: spec.tickValue + (perturbed(S, 'PL-REGISTRY') && root === 'ZN' ? 1 : 0) };
      out.push({ symbol: sym, shown: { tick: rows.Tick, tickValue: rows['Tick value'], pointValue: rows['Point value'], notation: rows.Notation, currency: rows.Currency }, expected: want,
        ok: tick === want.tick && Math.abs(value - want.tickValue) < 1e-9 && pv === want.pointValue && rows.Currency === want.currency && (root !== 'ZN' || /32nds/.test(rows.Notation || '')) });
    }
    return pass(out.every(x => x.ok), { instruments: out });
  });
  S.pickerChart = chartId;
});

// ---- F19.01 / F19.02: saved arrangement with a pop-out; column and pane sizes dragged and restored -------------------------------
const WS_NAME = () => 'td-acceptance-' + new Date().toISOString().slice(11, 19).replace(/:/g, '');
async function findEdge(page, canvasSel, axis, from, to, at) {
  const box = await page.locator(canvasSel).boundingBox(); if (!box) return null;
  const step = from > to ? -1 : 1;
  for (let v = from; step > 0 ? v <= to : v >= to; v += step) {
    const x = axis === 'x' ? box.x + v : box.x + at, y = axis === 'x' ? box.y + at : box.y + v;
    await page.mouse.move(x, y);
    const cur = await page.locator(canvasSel).evaluate(el => el.style.cursor);
    if (cur === (axis === 'x' ? 'ew-resize' : 'ns-resize')) return { x, y, box };
  }
  return null;
}
async function reloadDesk(S) {
  await S.page.reload({ waitUntil: 'domcontentloaded' });
  await S.page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 60_000 });
  await watchToasts(S.page); await sleep(1500);
}
const serialized = page => page.evaluate(() => window.tradedesk.workspace.serialize());
PLATFORM_STEPS.push(async S => {
  const { page, context } = S;
  if (S.pickerChart) await closePanel(page, S.pickerChart);
  await showPanel(page, S.mainRef);
  const chart = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 }, profiles: [{ column: 'session', width: 90 }], panes: [{ study: 'cvd', height: 0.16 }] } });
  await drawn(page, chart, S.pid, 120_000);
  S.wsChart = chart;
  await check(S, 'PL-PANES', S.primary, async () => {
    const sel = '[data-panel-id="' + chart + '"] canvas.chart-overlay'; // the chart's pointer layer (it shows the resize cursors)
    await showPanel(page, chart); const box = await page.locator(sel).boundingBox();
    const col = await findEdge(page, sel, 'x', Math.round(box.width) - 40, Math.round(box.width) - 300, 40);
    const before = (await serialized(page)).states[chart].config;
    if (col) { await page.mouse.down(); await page.mouse.move(col.x - 40, col.y, { steps: 6 }); await page.mouse.up(); }
    const pane = await findEdge(page, sel, 'y', Math.round(box.height) - 30, Math.round(box.height * 0.5), 60);
    if (pane) { await page.mouse.down(); await page.mouse.move(pane.x, pane.y - 50, { steps: 6 }); await page.mouse.up(); }
    await sleep(600);
    const after = (await serialized(page)).states[chart].config;
    const wantW = Math.max(40, Math.min(400, before.profiles[0].width + 40)), wantH = Math.max(0.05, Math.min(0.6, before.panes[0].height + 50 / box.height)) + (perturbed(S, 'PL-PANES') ? 0.1 : 0);
    S.paneSizes = { width: after.profiles[0].width, height: after.panes[0].height };
    const ok = col && pane && after.profiles[0].width === wantW && Math.abs(after.panes[0].height - wantH) < 0.01;
    return pass(ok, { column: { edgeFound: Boolean(col), before: before.profiles[0].width, after: after.profiles[0].width, expected: wantW }, pane: { edgeFound: Boolean(pane), before: before.panes[0].height, after: after.panes[0].height, expected: +wantH.toFixed(4) },
      rule: 'docs/CHART.md F19.02: drag a column\'s left edge (40–400 px), a pane\'s top edge (5–60 % of the chart); saved with the chart (restored: PL-WORKSPACE)' });
  });
  await check(S, 'PL-WORKSPACE', null, async () => {
    const dom = await addPanel(page, 'dom', { link: 'none', marketId: S.pid }), tape = await addPanel(page, 'tape', { link: 'none', marketId: S.pid });
    await drawn(page, dom, S.pid, 60_000).catch(() => null);
    // Pop the DOM out (Window → Pop out active panel), then Window → Save workspace as… <name>.
    await showPanel(page, dom); const pages0 = context.pages().length;
    await menuBar(page, 'Window', 'Pop out active panel');
    await waitFor(async () => context.pages().length > pages0, { timeoutMs: 20_000, what: 'pop-out window' });
    await sleep(1500);
    const name = WS_NAME(); S.made.workspaces.push(name);
    const off = answerPrompts(page, [name]); const t0 = Date.now();
    await menuBar(page, 'Window', 'Save workspace as…');
    await waitFor(async () => (await toastsSince(page, t0)).some(t => t === 'Workspace saved: ' + name), { timeoutMs: 15_000, what: 'workspace saved' }); off();
    const saved = await serialized(page), savedIds = Object.keys(saved.states).sort(), popoutsSaved = JSON.stringify(saved.layout).includes('popoutGroups') ? (saved.layout.popoutGroups || []).length : 0;
    // Close the pop-out (its panel returns), reload the desk page, then Window → Open workspace… <name>.
    for (const p of context.pages().slice(1)) await p.close().catch(() => {});
    await sleep(1000);
    await reloadDesk(S);
    const pagesBefore = context.pages().length;
    await menuBar(page, 'Window', 'Open workspace…');
    await modal(page).locator('button.ws-item', { hasText: exact(name) }).click();
    await sleep(3000);
    const loaded = await serialized(page), loadedIds = Object.keys(loaded.states).sort();
    const popped = context.pages().length > pagesBefore, ps = await panels(page);
    const domWin = ps.find(p => p.id === dom)?.window, chartCfg = loaded.states[chart]?.config;
    const sameStates = savedIds.every(id => JSON.stringify(loaded.states[id]?.marketId) === JSON.stringify(saved.states[id]?.marketId) && loaded.kinds[id] === saved.kinds[id]);
    const sizesOk = chartCfg && chartCfg.profiles[0].width === S.paneSizes?.width && Math.abs(chartCfg.panes[0].height - S.paneSizes?.height) < 1e-9;
    await showPanel(page, chart); const chartDrawn = await drawn(page, chart, S.pid, 60_000).then(() => true, () => false);
    const r = (await hook(page, 'status'))?.replays?.find(x => x.group === S.group);
    const ok = JSON.stringify(savedIds) === JSON.stringify(loadedIds) && sameStates && popoutsSaved >= 1 && popped && domWin > 0 && sizesOk && chartDrawn && loaded.version === 3 && !perturbed(S, 'PL-WORKSPACE');
    // Return the pop-out and leave the harness layout as before the check.
    for (const p of context.pages().slice(1)) await p.close().catch(() => {});
    await sleep(800); await closePanel(page, dom); await closePanel(page, tape);
    S.wsName = name;
    return pass(ok, { name, panels: { saved: savedIds.length, loaded: loadedIds.length, sameIdsKindsMarkets: sameStates }, popout: { inSavedLayout: popoutsSaved, reopened: popped, domWindow: domWin }, sizesRestored: { width: chartCfg?.profiles?.[0]?.width, height: chartCfg?.panes?.[0]?.height, expected: S.paneSizes },
      chartDrawsAfterLoad: chartDrawn, fileVersion: loaded.version, replayStillAt: r ? new Date(r.clockUs / 1000).toISOString() : null, note: 'desk restart between save and open is the manual step (the harness reloads the page instead)' });
  });
});

// ---- F19.03: versioned configuration objects (chart template, custom theme, named workspace) — each reloaded separately --------
const LIB_TEMPLATES = 'tradedesk.desk.library.templates', THEMES_KEY = 'tradedesk.desk.themes.v1', ACTIVE_THEME = 'tradedesk.desk.theme.active.v1';
const local = (page, key) => page.evaluate(k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, key);
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-CONFIG-OBJECTS', S.primary, async () => {
    if (!S.wsChart) return skip('needs the chart of PL-PANES / PL-WORKSPACE');
    await showPanel(page, S.wsChart);
    const tpl = 'td-acceptance-tpl', theme = 'td-acceptance-theme';
    let off = answerPrompts(page, [tpl]);
    await panelEl(page, S.wsChart).locator('button[title="Chart menu"]').click(); await pickMenu(page, 'Save as chart template…'); await sleep(600); off();
    const lib = await local(page, LIB_TEMPLATES), item = lib?.items?.[tpl];
    // Load it (merge) onto a fresh chart: its column and pane are added.
    await showPanel(page, S.mainRef);
    const fresh = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [] } });
    await drawn(page, fresh, S.pid, 60_000).catch(() => null);
    await panelEl(page, fresh).locator('button[title="Chart menu"]').click(); await pickMenu(page, 'Load chart template', tpl, 'Merge: add its studies, panes and columns'); await sleep(800);
    const merged = (await serialized(page)).states[fresh]?.config;
    await closePanel(page, fresh);
    // A custom theme saved under a name (Options → Skin / theme settings… → Save as…), active again after a reload.
    off = answerPrompts(page, [theme]);
    await menuBar(page, 'Options', 'Skin / theme settings…'); await modal(page).locator('.pick-top select').selectOption('Deep Light'); await dialogButton(page, 'Save as…'); await sleep(500); off();
    const themes = await local(page, THEMES_KEY);
    await reloadDesk(S);
    const activeAfter = await page.evaluate(() => document.documentElement.dataset.theme);
    // The named workspace of PL-WORKSPACE, read back from the desk as saved.
    const ws = S.wsName ? (await request(page, 'workspace-load', { name: S.wsName })).data : null;
    const tplOk = lib?.format === 'tradedesk.templates' && Number.isInteger(lib?.version) && item && !('drawings' in item.body) && item.body.profiles?.some(p => p.column === 'session') && /^\d{4}-\d\d-\d\dT/.test(item.saved || '');
    const mergeOk = merged?.profiles?.some(p => p.column === 'session') && merged?.panes?.some(p => p.study === 'cvd');
    const themeOk = Array.isArray(themes) && themes.some(t => t.name === theme) && activeAfter === theme + (perturbed(S, 'PL-CONFIG-OBJECTS') ? 'x' : '');
    const wsOk = !S.wsName || (ws?.version === 3 && ws.states && Object.keys(ws.states).length > 0);
    return pass(tplOk && mergeOk && themeOk && wsOk, { template: { format: lib?.format, version: lib?.version, saved: item?.saved, columns: item?.body?.profiles?.map(p => p.column), panes: item?.body?.panes?.map(p => p.study), hasDrawings: item ? 'drawings' in item.body : null },
      mergedOntoNewChart: { columns: merged?.profiles?.map(p => p.column), panes: merged?.panes?.map(p => p.study) }, theme: { saved: themes?.map(t => t.name), activeAfterReload: activeAfter }, workspace: S.wsName ? { name: S.wsName, version: ws?.version, panels: ws ? Object.keys(ws.states).length : null } : 'PL-WORKSPACE not run',
      rule: 'docs/CHART.md F19.03: { format, version, items } libraries (templates in this browser), merge adds the template\'s columns / panes; workspace file version 3 on the desk; themes saved by name' });
  });
  // ---- F19.05: High Contrast in the main window, a pop-out and the chart canvas ------------------------------------------------
  await check(S, 'PL-THEME', null, async () => {
    await menuBar(page, 'Options', 'Skin / theme settings…'); await modal(page).locator('.pick-top select').selectOption('High Contrast'); await dialogButton(page, 'Set as default'); await sleep(600);
    const vars = doc => doc.evaluate(() => { const st = getComputedStyle(document.documentElement); return { theme: document.documentElement.dataset.theme, chartBg: st.getPropertyValue('--chartBg').trim(), text: st.getPropertyValue('--text').trim(), panelBg: st.getPropertyValue('--panelBg').trim() }; });
    const main = await vars(page);
    // A DOM panel popped out shows the same theme.
    await showPanel(page, S.mainRef);
    const dom = await addPanel(page, 'dom', { link: 'none', marketId: S.pid }); await drawn(page, dom, S.pid, 60_000).catch(() => null);
    const n0 = S.context.pages().length; await menuBar(page, 'Window', 'Pop out active panel');
    const child = await waitFor(async () => S.context.pages()[n0] || null, { timeoutMs: 20_000, what: 'pop-out' });
    await child.waitForLoadState('domcontentloaded').catch(() => {}); await sleep(1500);
    const pop = await vars(child);
    for (const p of S.context.pages().slice(1)) await p.close().catch(() => {});
    await sleep(800); await closePanel(page, dom);
    // The chart canvas background is the theme's chart background.
    let pixel = null;
    if (S.wsChart) { await showPanel(page, S.wsChart); await sleep(800); pixel = await panelEl(page, S.wsChart).locator('canvas.chart-canvas').evaluate(c => { // the canvas's most frequent colour = its background
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = new Map(); for (let i = 0; i < d.length; i += 4 * 7) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; n.set(k, (n.get(k) || 0) + 1); }
      const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0][0]; return '#' + top.toString(16).padStart(6, '0'); }).catch(() => null); }
    // docs/CHART.md F19.05 / theme.ts table: High Contrast = black canvas and panels, white text.
    const want = { theme: 'High Contrast', chartBg: '#000000', text: perturbed(S, 'PL-THEME') ? '#fefefe' : '#ffffff', panelBg: '#000000' };
    const same = x => x && Object.keys(want).every(k => String(x[k]).toLowerCase() === String(want[k]).toLowerCase());
    return pass(same(main) && same(pop) && (pixel == null || pixel === '#000000'), { main, popout: pop, chartPixel: pixel, expected: want });
  });
});

// ---- F19.06: visible bars as CSV equal the recording; image saved / copied ----------------------------------------------------
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-EXPORT', S.primary, async () => {
    if (!S.wsChart) return skip('needs the chart of PL-PANES / PL-WORKSPACE');
    await showPanel(page, S.wsChart); await drawn(page, S.wsChart, S.pid, 60_000);
    const menuOf = async (...labels) => { await panelEl(page, S.wsChart).locator('button[title="Chart menu"]').click(); await pickMenu(page, ...labels); };
    const csv = await download(page, () => menuOf('Export', 'Visible bars as CSV'));
    const lines = csv.text.trim().split(/\r?\n/), head = lines[0].split(','), rows = lines.slice(1).map(l => Object.fromEntries(l.split(',').map((v, i) => [head[i], v])));
    const st = (await hook(page, 'stores')).find(s => s.id === S.pid), dec = decimalsOf(st.tickSize);
    const bars = new Map(timeBars((await S.exp.tape(S.primary, S.atUs)).rows, 300, { tickSize: st.tickSize }).map(b => [new Date(b.start / 1000).toISOString(), b]));
    const mism = []; let compared = 0;
    for (const r of rows) {
      if (r.source !== 'tick tape') continue; const b = bars.get(r.start_utc); compared++;
      const want = b ? { open: b.open.toFixed(dec), high: b.high.toFixed(dec), low: b.low.toFixed(dec), close: b.close.toFixed(dec), volume: String(b.volume), buy: String(b.buy), sell: String(b.sell), no_side: String(b.unknown), trades: String(b.trades) } : null;
      if (perturbed(S, 'PL-EXPORT') && want && compared === 1) want.volume = String(b.volume + 1);
      if (!want || Object.keys(want).some(k => r[k] !== want[k])) mism.push({ start: r.start_utc, shown: r, expected: want });
    }
    const png = await download(page, () => menuOf('Export', 'Save image (PNG)'), true);
    const cw = await panelEl(page, S.wsChart).locator('canvas.chart-canvas').evaluate(c => c.width);
    const pngW = png.bytes.length > 24 && png.bytes.readUInt32BE(0) === 0x89504e47 ? png.bytes.readUInt32BE(16) : null;
    const t0 = Date.now(); await menuOf('Export', 'Copy image to the clipboard'); await sleep(1200);
    const copied = await page.evaluate(async () => { try { const items = await navigator.clipboard.read(); for (const it of items) if (it.types.includes('image/png')) return (await it.getType('image/png')).size; return 0; } catch (e) { return 'read refused: ' + e.message; } });
    const ok = compared > 0 && !mism.length && pngW === cw;
    return pass(ok, { csv: { file: csv.name, rows: rows.length, comparedTapeBars: compared, mismatches: mism.slice(0, 5), header: head }, png: { file: png.name, width: pngW, chartCanvasWidth: cw }, clipboard: { pngBytes: copied, toasts: await toastsSince(page, t0) },
      note: 'CSV bars from the tick tape are compared field by field with the harness\'s own 5-minute bars; minute-history bars (if any) are listed by source, not compared' });
  });
});

// ---- F19.07 + Runtime tool installation: install the probe tool from the desk, run it in a panel, remove it ----------------------
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-TOOL', S.primary, async () => {
    const t0 = Date.now();
    await menuBar(page, 'Options', 'Manage runtime tools…');
    let m = modal(page);
    await m.locator('input[type="file"]').setInputFiles([{ name: 'manifest.json', mimeType: 'application/json', buffer: Buffer.from(PROBE_MANIFEST) }, { name: 'bundle.js', mimeType: 'text/javascript', buffer: Buffer.from(PROBE_BUNDLE) }]);
    await m.locator('select[aria-label="Trust"]').selectOption('trusted');
    S.made.tool = true;
    await m.locator('button', { hasText: exact('Install / update') }).click();
    await waitFor(async () => (await m.locator('legend', { hasText: PROBE_ID }).count()) > 0, { timeoutMs: 15_000, what: 'probe installed' });
    const legend = await m.locator('legend', { hasText: PROBE_ID }).innerText();
    await dialogButton(page, 'Close');
    await showPanel(page, S.statsPanels[0]);
    const id = await newPanel(page, 'Runtime tool (installed tools)'), P = panelEl(page, id);
    await waitFor(async () => (await P.locator('select.tool-select option[value="' + PROBE_ID + '"]').count()) > 0, { timeoutMs: 20_000, what: 'tool in the picker' });
    await P.locator('select.tool-select').selectOption(PROBE_ID);
    const probe = await waitFor(async () => { const el = P.locator('.td-probe'); if (!(await el.count())) return null; const last = await el.getAttribute('data-probe-last'); return last && last !== 'undefined' ? { text: await el.innerText(), last, market: await el.getAttribute('data-probe-market') } : null; }, { timeoutMs: 30_000, what: 'probe running' }).catch(() => null);
    const marketId = (await panelData(page, id))?.marketId;
    const expectLast = (await S.exp.tape(S.primary, S.atUs)).rows.at(-1)?.price + (perturbed(S, 'PL-TOOL') ? 1 : 0);
    // Remove (Manage… → Remove): the panel says the tool is not installed, its settings kept.
    await P.locator('button.tool-manage').click(); m = modal(page);
    await m.locator('fieldset', { has: page.locator('legend', { hasText: PROBE_ID }) }).locator('button', { hasText: exact('Remove') }).click();
    await waitFor(async () => /not installed/.test(await m.locator('legend', { hasText: PROBE_ID }).innerText()), { timeoutMs: 15_000, what: 'probe removed' }).catch(() => null);
    const legendAfter = await m.locator('legend', { hasText: PROBE_ID }).innerText().catch(() => null);
    await dialogButton(page, 'Close');
    const missing = await waitFor(async () => { const s = await P.locator('.tool-status').getAttribute('data-state'); return s === 'missing' ? s : null; }, { timeoutMs: 20_000, what: 'tool panel shows not installed' }).catch(async () => P.locator('.tool-status').getAttribute('data-state'));
    const statusText = await P.locator('.tool-status').innerText().catch(() => '');
    await closePanel(page, id);
    const ok = /active 1\.0\.0-[0-9a-f]{12} \(trusted\)/.test(legend) && probe && Math.abs(Number(probe.last) - expectLast) < 1e-9 && probe.market === S.pid && marketId === S.pid && /not installed/.test(legendAfter || '') && missing === 'missing';
    return pass(ok, { installed: legend, probe, expectedLast: expectLast, panelMarket: marketId, removed: legendAfter, panelAfterRemove: { state: missing, text: statusText }, toasts: (await toastsSince(page, t0)).slice(0, 6),
      note: 'probe tool (tool API 2, quote channel) written by the harness; its stored versions are deleted at restore (the desk keeps every version by design)' });
  });
  // ---- F19.08: Ctrl+F6 / Ctrl+Shift+F6 move focus between panels; no data changes -----------------------------------------
  await check(S, 'PL-KEYS', null, async () => {
    const order = await page.evaluate(() => window.tradedesk.workspace.api.groups.flatMap(g => g.panels.map(p => p.id)));
    const active = () => page.evaluate(() => window.tradedesk.workspace.api.activePanel?.id ?? null);
    const snap = async () => { const st = await hook(page, 'stores'); const ps = await panels(page); return JSON.stringify({ stores: st.filter(s => S.ids.includes(s.id)).map(s => [s.id, s.version, s.tapeLength, s.last, s.replayAt?.clockUs]), markets: ps.map(p => [p.id, p.marketId, p.link]) }); };
    await showPanel(page, S.replayPanel);
    const before = await snap(), start = await active(), seen = [start];
    const steps = [['Control+F6', 1], ['Control+F6', 1], ['Control+Shift+F6', -1]];
    let expectedId = start, okSteps = true;
    for (const [key, dir] of steps) {
      await page.keyboard.press(key); await sleep(300);
      const i = order.indexOf(expectedId); expectedId = order[(i + dir + order.length) % order.length];
      const now = await active(); seen.push(now); if (now !== expectedId) okSteps = false;
    }
    if (perturbed(S, 'PL-KEYS')) okSteps = false;
    const after = await snap();
    return pass(okSteps && before === after, { order: order.length, start, focusPath: seen, dataUnchanged: before === after, rule: 'docs/WORKSPACE.md#keyboard: next / previous panel in the workspace order, wrapping; focus never changes data' });
  });
});

// ---- F15.03 / F15.04 / F15.05 (E12, E13): Pattern Builder rule, run, statistics, markers, costed report --------------------------
/**
 * Independent expected result of the harness's rule on 5-minute bars (docs/PATTERN.md, docs/BACKTEST.md): rule
 * AND[ close > SMA(close, 20), OR[ volume > V, trades > T ] ] on completed bars (the last bar is forming); long, exit after
 * `horizon` bars at the close; a hit whose exit bar is not complete is left out. Costed: a limit order at the signal close,
 * working bars i+1+delay … i+horizon in the signal bar's session; traded through → fills the rest at P; touched (low = P) →
 * fills up to the volume traded at P in that bar; entry P + slip, exit close − slip; fees 2 × fee × filled.
 */
export function patternExpect(rows, tick, { V, T, horizon = 3, qty = 2, fee = 2.10, slip = 1, delay = 0, tickValue, sessionOf = us => sessionStartUs(us) }) {
  const bars = timeBars(rows, 300, { tickSize: tick }), complete = bars.slice(0, Math.max(0, bars.length - 1)), n = complete.length;
  const c = complete.map(b => toTick(b.close, tick));
  const hits = []; let exitPending = 0, matches = 0;
  for (let i = 0; i < n; i++) {
    if (i < 19) continue;
    let sum = 0; for (let k = i - 19; k <= i; k++) sum += c[k];
    const b = complete[i]; if (!(c[i] > sum / 20 && (b.volume > V || b.trades > T))) continue;
    matches++; const j = i + horizon; if (j >= n) { exitPending++; continue; }
    const P = c[i], ret = c[j] - P;
    const working = complete.slice(i + 1, j + 1).map(x => ({ low: toTick(x.low, tick), close: toTick(x.close, tick), atP: (cl => cl ? cl[0] + cl[1] + cl[2] : 0)(x.cells.get(P)), sameSession: sessionOf(x.start) === sessionOf(b.start) }));
    hits.push({ time: new Date(b.start / 1000).toISOString(), entry: P, exit: c[j], ticks: ret, costed: costedOrder(working, P, { qty, fee, slip, delay, tickValue }) });
  }
  const rets = hits.map(h => h.ticks), costed = hits.filter(h => h.costed.filled > 0);
  return { completeBars: n, matches, exitPending, hits, all: { hits: hits.length, totalTicks: rets.reduce((a, x) => a + x, 0), winRate: hits.length ? hits.filter(h => h.ticks > 0).length / hits.length : 0 },
    costed: { hits: costed.length, units: costed.reduce((a, h) => a + h.costed.filled, 0), totalValue: costed.reduce((a, h) => a + h.costed.value, 0), totalFees: costed.reduce((a, h) => a + h.costed.fees, 0), counts: { filled: hits.filter(h => h.costed.status === 'filled').length, partial: hits.filter(h => h.costed.status === 'partial').length, unfilled: hits.filter(h => h.costed.status === 'unfilled').length } } };
}
/**
 * One hit's simulated long limit order (docs/BACKTEST.md "The simulated order"): `bars` = the bars after the signal bar through
 * the exit bar, in ticks { low, close, atP (volume traded at P in that bar), sameSession }; P = the signal close (ticks).
 */
export function costedOrder(bars, P, { qty = 1, fee = 0, slip = 0, delay = 0, tickValue = 1 } = {}) {
  let filled = 0, status = 'unfilled', reason = 1 + delay > bars.length ? 'delay-past-exit' : 'not-reached';
  for (let k = delay; k < bars.length && filled < qty; k++) {
    if (!bars[k].sameSession) { reason = 'session-ended'; break; }
    if (bars[k].low < P) filled = qty; else if (bars[k].low === P) filled = Math.min(qty, filled + bars[k].atP);
  }
  if (filled === qty) { status = 'filled'; reason = null; } else if (filled > 0) { status = 'partial'; reason = null; }
  const exit = bars.at(-1).close, gross = exit - P - 2 * slip, fees = 2 * fee * filled;
  return { status, reason, filled, entryFill: filled ? P + slip : null, exitFill: filled ? exit - slip : null, grossTicks: filled ? gross : null, netTicks: filled ? gross - 2 * fee / tickValue : null, fees: filled ? fees : null, value: filled ? gross * tickValue * filled - fees : null };
}
const PATTERN_IDS = ['PL-PATTERN-RULE', 'PL-PATTERN-STATS', 'PL-PATTERN-COSTS'];
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page } = S; if (!wants(S, PATTERN_IDS)) return;
  const st = (await hook(page, 'stores')).find(s => s.id === S.pid), tick = st.tickSize, spec = SPECS[rootOf(S.primary)];
  const rows = (await S.exp.tape(S.primary, S.atUs)).rows, bars = timeBars(rows, 300, { tickSize: tick }).slice(0, -1);
  if (bars.length < 30) { for (const id of PATTERN_IDS) await check(S, id, S.primary, async () => skip('fewer than 30 complete 5-minute bars before the target')); return; }
  const V = quantile(bars.map(b => b.volume), 0.4), T = quantile(bars.map(b => b.trades), 0.4);
  const tickValue = spec ? spec.tickValue : null;
  const want = patternExpect(rows, tick, { V, T, tickValue: tickValue ?? 1 });
  await showPanel(page, S.mainRef);
  const id = await addPanel(page, 'backtest', { link: 'none', marketId: S.pid }), P = panelEl(page, id);
  const chart = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [] } });
  await showPanel(page, id); await sleep(800);
  const name = 'td-acceptance-rule-' + Date.now().toString(36);
  const setNum = async (loc, v) => { await loc.fill(String(v)); await loc.dispatchEvent('change'); await sleep(150); };
  let built = null;
  await check(S, 'PL-PATTERN-RULE', S.primary, async () => {
    const top = P.locator('.pe-group.pe-depth-0').first();
    // 1. close > SMA(close, 20): the default comparison's right side changed from EMA to SMA, length 20.
    const row1 = () => top.locator(':scope > .pe-children > .pe-row.pe-cmp').first();
    await row1().locator('.pe-operand').nth(1).locator('select.pe-study').selectOption('sma');
    await setNum(row1().locator('.pe-operand').nth(1).locator('input[data-param="length"]'), 20);
    // 2. + Group (OR): volume > V; + Comparison in it: trades > T.
    await top.locator(':scope > .pe-group-head button.pe-add', { hasText: exact('+ Group') }).click();
    const grp = () => P.locator('.pe-group.pe-depth-1').first();
    await grp().locator(':scope > .pe-group-head select.pe-groupkind').selectOption('or');
    const setCmp = async (k, field, value) => {
      const row = () => grp().locator(':scope > .pe-children > .pe-row.pe-cmp').nth(k);
      await row().locator('.pe-operand').first().locator('select.pe-field').selectOption(field);
      await row().locator('.pe-operand').nth(1).locator('select.pe-kind').first().selectOption('num');
      await setNum(row().locator('.pe-operand').nth(1).locator('input.pe-num'), value);
    };
    await setCmp(0, 'volume', V);
    await grp().locator(':scope > .pe-group-head button.pe-add', { hasText: exact('+ Comparison') }).click();
    await setCmp(1, 'trades', T);
    await P.locator('input.pb-name').fill(name); await P.locator('input.pb-name').dispatchEvent('input');
    // Run settings: 5m, long, exit after 3, gap 1, every bar, no history, no split; costs qty 2, fee 2.10 / side, 1 tick slippage, touch, no delay.
    await P.locator('input.pb-spec').fill('5m'); await P.locator('select.pb-dir').selectOption('1'); await setNum(P.locator('input.pb-horizon'), 3); await setNum(P.locator('input.pb-gap'), 1);
    await P.locator('select.pb-trigger').selectOption('every'); await setNum(P.locator('input.pb-days'), 0); await setValue(P.locator('input.pb-split'), '');
    await setNum(P.locator('input.pb-cost-qty'), 2); await setNum(P.locator('input.pb-cost-fee'), 2.10); await setNum(P.locator('input.pb-cost-slip'), 1); await P.locator('select.pb-cost-fill').selectOption('touch'); await setNum(P.locator('input.pb-cost-delay'), 0);
    const reads = await P.locator('.pe-summary').innerText(), problems = await P.locator('.pe-problem').allInnerTexts();
    const t0 = Date.now(); await P.locator('button.pb-save').click();
    await waitFor(async () => (await toastsSince(page, t0)).some(t => t.startsWith('Saved "' + name + '"')), { timeoutMs: 15_000, what: 'rule saved' });
    const savedRule = ((await request(page, 'pattern-list')).rules || []).find(r => r.name === name); if (savedRule) (S.made.patterns ||= []).push(savedRule.id);
    built = { reads, problems, saved: savedRule ? { id: savedRule.id, revision: savedRule.revision } : null };
    const expr = savedRule?.rule?.expr;
    const ok = !problems.length && expr?.k === 'and' && expr.args[0]?.b?.s === 'sma' && expr.args[0]?.b?.p?.length === 20 && expr.args[1]?.k === 'or' && expr.args[1].args.length === 2 && expr.args[1].args[0].b?.v === V && expr.args[1].args[1].b?.v === T + (perturbed(S, 'PL-PATTERN-RULE') ? 1 : 0);
    return pass(ok, { reads, problems, saved: built.saved, constants: { V, T, basis: '40th percentile of the complete 5-minute bars\' volume / trades (harness)' } });
  });
  let report = null;
  await check(S, 'PL-PATTERN-STATS', S.primary, async () => {
    await P.locator('button.pb-run').click();
    await waitFor(async () => (await P.locator('.pb-reads').count()) > 0, { timeoutMs: 120_000, what: 'run finished' });
    const dl = await download(page, () => P.locator('button.pb-export-json').click()); report = JSON.parse(dl.text);
    const shownHits = report.hits.map(h => ({ time: h.time, ticks: h.ticks })), wantHits = want.hits.map(h => ({ time: h.time, ticks: h.ticks + (perturbed(S, 'PL-PATTERN-STATS') ? 1 : 0) }));
    const sameHits = JSON.stringify(shownHits) === JSON.stringify(wantHits), all = report.results?.all;
    // Markers on a chart of the same market: one per hit (Hits on chart).
    await showPanel(page, chart); const cp = await drawn(page, chart, S.pid, 60_000).catch(() => null);
    // The chart's count of analysis markers it was given (redrawn when markers change).
    const markerCount = await waitFor(async () => { const d = (await panelData(page, chart))?.data?.markers; return d != null && Number(d) === want.all.hits ? Number(d) : null; }, { timeoutMs: 15_000, what: 'hit markers' }).catch(async () => { const d = (await panelData(page, chart))?.data?.markers; return d == null ? null : Number(d); });
    await showPanel(page, id);
    const ok = sameHits && markerCount === want.all.hits && all?.hits === want.all.hits && all?.totalTicks === want.all.totalTicks && Math.abs((all?.winRate ?? -1) - want.all.winRate) < 1e-9 && report.coverage?.completeBars === want.completeBars && report.coverage?.exitPending === want.exitPending && report.hypothetical === true;
    return pass(ok, { shown: { hits: all?.hits, totalTicks: all?.totalTicks, winRate: all?.winRate, completeBars: report.coverage?.completeBars, exitPending: report.coverage?.exitPending, firstHits: shownHits.slice(0, 5) }, expected: { hits: want.all.hits, totalTicks: want.all.totalTicks, winRate: want.all.winRate, completeBars: want.completeBars, exitPending: want.exitPending, firstHits: wantHits.slice(0, 5) },
      sameHits, chartMarkers: markerCount, label: report.label, alertNote: 'Alert on this market: refused on a replay (alerts need a live or simulated instrument) — the alert step is manual / live' });
  });
  await check(S, 'PL-PATTERN-COSTS', S.primary, async () => {
    if (!report) return skip('no run report');
    if (tickValue == null) return skip('no harness specification for ' + S.primary + ' (tick value)');
    const mism = [];
    report.hits.forEach((h, k) => {
      const w = want.hits[k]?.costed, c = h.costed; if (!w) { mism.push({ k, shown: c, expected: null }); return; }
      const val = w.value == null ? null : +w.value.toFixed(2) + (perturbed(S, 'PL-PATTERN-COSTS') && k === 0 ? 1 : 0);
      const same = c && c.status === w.status && c.filled === w.filled && (w.filled ? Math.abs(c.netTicks - w.netTicks) < 1e-6 && Math.abs(c.value - val) < 0.006 && Math.abs(c.fees - w.fees) < 1e-6 : c.value == null);
      if (!same) mism.push({ k, time: h.time, shown: c && { status: c.status, filled: c.filled, entryFill: c.entryFill, exitFill: c.exitFill, netTicks: c.netTicks, value: c.value, fees: c.fees }, expected: w });
    });
    const cs = report.costed, totalsOk = cs && cs.units === want.costed.units && Math.abs(cs.totalValue - want.costed.totalValue) < 0.01 && Math.abs(cs.totalFees - want.costed.totalFees) < 0.01 && cs.counts?.filled === want.costed.counts.filled && cs.counts?.partial === want.costed.counts.partial;
    return pass(!mism.length && totalsOk && report.settings?.costs?.feeBasis === 'per side', { totals: { shown: cs && { units: cs.units, totalValue: cs.totalValue, totalFees: cs.totalFees, counts: cs.counts }, expected: want.costed }, mismatches: mism.slice(0, 5), costs: report.settings?.costs, tickValue,
      rule: 'docs/BACKTEST.md simulated order (hand-worked rules), re-derived on the recording\'s 5-minute bars' });
  });
  S.patternReport = report;
  await closePanel(page, chart);
  // The saved rule is deleted with the panel's own Delete (confirm).
  await showPanel(page, id);
  if (built?.saved) { const off = answerPrompts(page, [true]); await P.locator('button.pb-delete').click(); await sleep(800); off(); }
  await closePanel(page, id);
}, { order: 40 }));

// ---- F15.03 / E12 / Dynamic POC (feat/rules-inputs-final, DEFINITIONS B1, B2, B4): the editor offers the new inputs; a rule on the
// Dynamic POC is run and its hits equal the harness's own developing POC on the recording's 5-minute bars --------------------------
/**
 * Harness-side Dynamic POC rule "close > developing POC" (DEFINITIONS B4, re-derived here from the recorded prints, never with
 * desk code): per session (17:00 CT open), the volume per price of every complete bar through bar i (all sides); POC = the price
 * with the most volume, ties → the lower price. A hit at bar i when its close (ticks) is above it; exit after `horizon` bars.
 */
export function dpocExpect(rows, tick, { horizon = 3, sessionOf = us => sessionStartUs(us) } = {}) {
  const bars = timeBars(rows, 300, { tickSize: tick }), complete = bars.slice(0, Math.max(0, bars.length - 1)), n = complete.length;
  const c = complete.map(b => toTick(b.close, tick)), poc = [];
  let key = null, vol = new Map();
  for (const b of complete) {
    const k = sessionOf(b.start); if (k !== key) { key = k; vol = new Map(); }
    for (const [t, cell] of b.cells) vol.set(t, (vol.get(t) || 0) + cell[0] + cell[1] + cell[2]);
    let best = null, bv = -1; for (const [t, v] of vol) if (v > bv || (v === bv && t < best)) { best = t; bv = v; }
    poc.push(bv > 0 ? best : null);
  }
  const hits = []; let exitPending = 0;
  for (let i = 0; i < n; i++) {
    if (poc[i] == null || !(c[i] > poc[i])) continue;
    const j = i + horizon; if (j >= n) { exitPending++; continue; }
    hits.push({ time: new Date(complete[i].start / 1000).toISOString(), ticks: c[j] - c[i] });
  }
  return { completeBars: n, exitPending, hits, poc };
}
const INPUT_IDS = ['PL-PATTERN-INPUTS'];
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page } = S; if (!wants(S, INPUT_IDS)) return;
  const st = (await hook(page, 'stores')).find(s => s.id === S.pid), tick = st.tickSize;
  const rows = (await S.exp.tape(S.primary, S.atUs)).rows;
  if (timeBars(rows, 300, { tickSize: tick }).length < 10) { await check(S, 'PL-PATTERN-INPUTS', S.primary, async () => skip('fewer than 10 five-minute bars before the target')); return; }
  const want = dpocExpect(rows, tick, { horizon: 3 });
  await showPanel(page, S.mainRef);
  const id = await addPanel(page, 'backtest', { link: 'none', marketId: S.pid }), P = panelEl(page, id);
  await showPanel(page, id); await sleep(800);
  const setNum = async (loc, v) => { await loc.fill(String(v)); await loc.dispatchEvent('change'); await sleep(150); };
  await check(S, 'PL-PATTERN-INPUTS', S.primary, async () => {
    const top = P.locator('.pe-group.pe-depth-0').first(), row1 = () => top.locator(':scope > .pe-children > .pe-row.pe-cmp').first();
    const studySel = () => row1().locator('.pe-operand').nth(1).locator('select.pe-study');
    const offered = await studySel().locator('option').evaluateAll(os => os.map(o => o.value));
    // Register studies (DEFINITIONS B2) and Dynamic POC (B4) are rule studies; Deep Delta offers the Order unit (B1).
    const needStudies = ['tddeltapct', 'tdimportant', 'tdprofvals', 'dpoc'], missing = needStudies.filter(x => !offered.includes(x));
    await studySel().selectOption('dpoc'); await sleep(200);
    const outSel = row1().locator('.pe-operand').nth(1).locator('select.pe-output');
    if (await outSel.count()) await outSel.selectOption('poc');
    // Deep Delta's units, from a Deep Delta operand added to a scratch comparison and removed again is not needed: the option list is read from a fresh editor part.
    await top.locator(':scope > .pe-group-head button.pe-add', { hasText: exact('+ Comparison') }).click(); await sleep(200);
    const row2 = () => top.locator(':scope > .pe-children > .pe-row.pe-cmp').nth(1);
    await row2().locator('.pe-operand').first().locator('select.pe-kind').first().selectOption('dd'); await sleep(200);
    const ddUnits = await row2().locator('select.pe-dd-input').locator('option').evaluateAll(os => os.map(o => o.value));
    await row2().locator('button.pe-remove').first().click().catch(() => {}); await sleep(200);
    const rowsLeft = await top.locator(':scope > .pe-children > .pe-row.pe-cmp').count();
    await P.locator('input.pb-spec').fill('5m'); await P.locator('select.pb-dir').selectOption('1'); await setNum(P.locator('input.pb-horizon'), 3); await setNum(P.locator('input.pb-gap'), 1);
    await P.locator('select.pb-trigger').selectOption('every'); await setNum(P.locator('input.pb-days'), 0); await setValue(P.locator('input.pb-split'), '');
    const problems = await P.locator('.pe-problem').allInnerTexts();
    await P.locator('button.pb-run').click();
    await waitFor(async () => (await P.locator('.pb-reads').count()) > 0, { timeoutMs: 120_000, what: 'run finished' });
    const report = JSON.parse((await download(page, () => P.locator('button.pb-export-json').click())).text);
    const shown = report.hits.map(h => ({ time: h.time, ticks: h.ticks })), wanted = want.hits.map(h => ({ time: h.time, ticks: h.ticks + (perturbed(S, 'PL-PATTERN-INPUTS') ? 1 : 0) }));
    const sameHits = JSON.stringify(shown) === JSON.stringify(wanted);
    const ok = !missing.length && ddUnits.includes('order') && rowsLeft === 1 && !problems.length && sameHits && report.coverage?.completeBars === want.completeBars && report.coverage?.exitPending === want.exitPending;
    return pass(ok, { missingStudies: missing, ddUnits, rowsLeft, problems, shown: { hits: shown.length, first: shown.slice(0, 5), completeBars: report.coverage?.completeBars, exitPending: report.coverage?.exitPending },
      expected: { hits: wanted.length, first: wanted.slice(0, 5), completeBars: want.completeBars, exitPending: want.exitPending }, rule: 'close > Dynamic POC (developing, trading session; harness re-derivation from the recorded prints, DEFINITIONS B4)' });
  });
  await closePanel(page, id);
}, { order: 41 }));

// ---- F19.04: preset slots P1–P7 (built-in option presets) toggle on and off; a template slot in toggle mode restores ----------------
const PRESET_PARTS = { P3: c => c.panes?.some(p => p.study === 'opt:summary'), P5: c => c.panes?.some(p => p.study === 'opt:oi'), P6: c => c.profiles?.some(p => p.column === 'gex'), P7: c => c.panes?.some(p => p.study === 'opt:gex') }; // docs/OPTIONS.md §presets
PLATFORM_STEPS.push(async S => {
  const { page } = S;
  await check(S, 'PL-PRESETS', S.primary, async () => {
    await showPanel(page, S.mainRef);
    const newChart = async () => { const id = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [] } }); await drawn(page, id, S.pid, 60_000).catch(() => null); return id; };
    const cfgOf = async id => (await serialized(page)).states[id].config;
    // Settings compared by meaning: a gamma flag that is absent has its default (call/put levels shown; the other groups off).
    const norm = c => JSON.stringify({ ...c, drawings: undefined, drawingsByMarket: undefined, scaleView: undefined, gex: c.gex && { ...c.gex, walls: c.gex.walls !== false, em: Boolean(c.gex.em), zeroGamma: Boolean(c.gex.zeroGamma), envelopes: Boolean(c.gex.envelopes) } });
    const out = [];
    for (let k = 0; k < 7; k++) { // each preset on a fresh chart: on, then off — the chart's settings must be as before
      const id = await newChart(), slot = panelEl(page, id).locator('.templates-bar button.preset').nth(k);
      const before = await cfgOf(id), label = await slot.innerText();
      await slot.click(); await sleep(400);
      const on = await cfgOf(id), onClass = /\bon\b/.test(await slot.getAttribute('class') || '');
      await slot.click(); await sleep(400);
      const after = await cfgOf(id), part = PRESET_PARTS['P' + (k + 1)];
      const restored = norm(after) === norm(before) && !perturbed(S, 'PL-PRESETS');
      out.push({ slot: 'P' + (k + 1), label, changedWhenOn: norm(on) !== norm(before), partShown: part ? part(on) : null, buttonOn: onClass, restoredWhenOff: restored,
        ...(restored ? {} : { diff: Object.keys(after).filter(x => JSON.stringify(after[x]) !== JSON.stringify(before[x])).map(x => ({ key: x, before: before[x], after: after[x] })) }) });
      await closePanel(page, id);
    }
    const id = await newChart(), slots = panelEl(page, id).locator('.templates-bar button.preset'), cfg = () => cfgOf(id), strip = norm;
    // A template in slot P1, mode toggle (right-click → settings): click applies it, click again restores the chart.
    let tplToggle = null; const tpl = Object.keys((await local(page, LIB_TEMPLATES))?.items || {})[0];
    if (tpl) {
      await slots.nth(0).click({ button: 'right' }); const m = modal(page);
      await m.locator('select').nth(0).selectOption(tpl); await m.locator('select').nth(1).selectOption('toggle'); await m.locator('input[type="text"]').fill('ACC'); await dialogButton(page, 'Save'); await sleep(400);
      const before = await cfg(); await slots.nth(0).click(); await sleep(400); const on = await cfg(); await slots.nth(0).click(); await sleep(400); const after = await cfg();
      tplToggle = { template: tpl, applied: strip(on) !== strip(before), restored: strip(after) === strip(before) };
      await slots.nth(0).click({ button: 'right' }); await dialogButton(page, 'Clear slot'); await sleep(300);
    }
    await closePanel(page, id);
    const ok = out.every(x => x.changedWhenOn && x.restoredWhenOff && x.partShown !== false) && (!tplToggle || (tplToggle.applied && tplToggle.restored));
    return pass(ok, { presets: out, templateToggle: tplToggle ?? 'no saved template in this browser (PL-CONFIG-OBJECTS makes one)', note: 'chain data drawn by the presets is the Schwab step (platform-live / manual); settings only here' });
  });
});

// ---- platform-live checks -----------------------------------------------------------------------------------------------------
const nowUs = () => Date.now() * 1000;
LIVE_STEPS.push(async S => {
  const { page } = S;
  // Watchlist and confluence: every live row's last and volume equal the recording at the moment it was read (± 3 s of receive
  // time), days to expiry and the ≤ 8-day roll warning from the harness's own last-trading-day rule (equity index futures).
  await check(S, 'PLL-WATCHLIST', null, async () => {
    const id = await newPanel(page, 'Watchlist'); await sleep(2500);
    const readAt = nowUs(), t = (await tablesOf(page, id, 'table.grid'))[0], head = t.head, statusMarkets = (await hook(page, 'status'))?.markets || [], statusVol = Object.fromEntries(statusMarkets.map(m => [m.id, m.volume])), statusTick = Object.fromEntries(statusMarkets.map(m => [m.id, m.tickSize]));
    const rolls = await panelEl(page, id).locator('tr').evaluateAll(trs => trs.map(tr => tr.textContent.includes('Roll')));
    await closePanel(page, id); await sleep(10_000); // the recorder writes behind
    const col = n => head.indexOf(n), out = [];
    for (const [r, row] of t.rows.entries()) {
      const sym = row[col('Symbol')]?.split(/\s+/)[0], ex = row[col('Symbol')]?.split(/\s+/)[1], key = ex + ':' + sym; if (!S.liveIds.some(x => x.endsWith('|' + key))) continue;
      // The tick (and so the decimals the desk shows) is the provider's reference tick from the hub's market summary: every watched
      // market has one (the open-chart stores only hold charted markets — RTY / FX fell back to 0.25 and two decimals).
      const tot = await liveTotals(S, key, readAt), tick = statusTick[S.liveSource + '|' + key], root = rootOf(key);
      // The row shows the desk's session volume rounded (K / M): the exact figure behind it (the 1 Hz status the row is drawn from) is
      // compared too, within the same ± 3 s of receive time.
      const exact = statusVol[S.liveSource + '|' + key], exactOk = exact != null && exact >= tot.minus.volume && exact <= tot.plus.volume;
      const volOk = volumeWithin(row[col('Volume')], tot) && exactOk, lastOk = Number.isFinite(tick) && tick > 0 && lastWithin(row[col('Last')], tot, p => priceText(root, p, tick));
      let expiry = null, rollWant = null;
      if (EQUITY_ROOTS.has(root)) { const y = 2020 + Number(sym.slice(-1)) + (Number(sym.slice(-1)) < 6 ? 10 : 0), m = MONTHS[sym.slice(-2, -1)]; const d = thirdFriday(y, m); expiry = Math.ceil((Date.UTC(...d.split('-').map((v, i) => i === 1 ? v - 1 : +v)) - Date.now()) / 86400e3) + 'd'; rollWant = parseInt(expiry) <= 8; }
      out.push({ key, exactVolume: { shown: exact, expectedBetween: [tot.minus.volume, tot.plus.volume] }, shown: { last: row[col('Last')], volume: row[col('Volume')], expires: row[col('Expires')]?.replace(/\s*Roll$/, ''), roll: rolls[r + 1] }, tick, expected: { last: tot.at.lastPrice == null || !(tick > 0) ? null : priceText(root, tot.at.lastPrice, tick), volume: volumeText(tot.at.volume), expires: expiry, roll: rollWant },
        ok: volOk && lastOk && (expiry == null || (row[col('Expires')]?.startsWith(expiry) && rolls[r + 1] === rollWant)) && !perturbed(S, 'PLL-WATCHLIST') });
    }
    return pass(out.length > 0 && out.every(x => x.ok), { readAt: new Date(readAt / 1000).toISOString(), rows: out, note: 'Confluence Identifier stays a manual look (a study, no recorded expected value)' });
  });
  await check(S, 'PLL-SCANNER', null, async () => {
    const id = await newPanel(page, 'Scanner'), P = panelEl(page, id);
    await P.locator('select.scan-universe').selectOption('desk');
    await P.locator('th.sortable', { hasText: /^Volume/ }).click(); await sleep(2500);
    const readAt = nowUs(), t = (await tablesOf(page, id, 'table.grid'))[0], vi = t.head.findIndex(x => /^Volume/.test(x)), ci = t.head.indexOf('Contract'), di = t.head.indexOf('Data');
    const titles = await P.locator('tr').evaluateAll(trs => trs.map(tr => [...tr.children].map(td => td.getAttribute('title') || '')));
    await closePanel(page, id); await sleep(10_000);
    const rows = t.rows.filter(r => r.length > vi), parse = v => { const m = /^(-?[\d.]+)([KMB]?)$/.exec(v || ''); return m ? Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : null; };
    const sortedOk = rows.every((r, k) => k === 0 || (parse(rows[k - 1][vi]) ?? -1) >= (parse(r[vi]) ?? -1));
    const out = [];
    for (const [k, r] of rows.entries()) {
      const sym = r[0].replace(/ ·SIM$/, ''), id2 = S.liveIds.find(x => x.endsWith(':' + sym)); if (!id2) continue;
      const key = id2.split('|')[1], tot = await liveTotals(S, key, readAt), root = rootOf(key);
      const contractTitle = titles[k + 1]?.[ci] || '', expiryOk = !EQUITY_ROOTS.has(root) || contractTitle.includes(thirdFriday(2020 + Number(sym.slice(-1)) + (Number(sym.slice(-1)) < 6 ? 10 : 0), MONTHS[sym.slice(-2, -1)]));
      out.push({ key, volume: r[vi], expected: volumeText(tot.at.volume), contract: r[ci], contractTitle: contractTitle.slice(0, 120), data: r[di], ok: volumeWithin(r[vi], tot) && expiryOk && Boolean(r[di]) && !perturbed(S, 'PLL-SCANNER') });
    }
    return pass(sortedOk && out.length > 0 && out.every(x => x.ok), { sortedDescending: sortedOk, rows: out });
  });
  // F17.01 live: the provider's listed contracts for NQ include NQZ6 with its expiry (read-only reference lookup).
  await check(S, 'PLL-SEARCH', 'NQ', async () => {
    const chart = await addPanel(page, 'chart', { link: 'none', marketId: S.liveIds[0] }); await sleep(1000);
    await panelEl(page, chart).locator('button.tb-symbol').click(); const m = modal(page);
    await m.locator('.pick-top select').first().selectOption(S.liveSource);
    await m.locator('select[title="Browse the contract months of a product"]').selectOption('NQ');
    await m.locator('button', { hasText: /^Listed contracts from/ }).click();
    const rows = await waitFor(async () => { const r = await m.locator('.pick-results .pick-row').allInnerTexts(); return r.length ? r : null; }, { timeoutMs: 30_000, what: 'listed contracts' }).catch(async () => m.locator('.pick-results').allInnerTexts());
    await dialogButton(page, 'Cancel'); await closePanel(page, chart);
    const nq = rows.find(r => /^NQZ6\b/.test(r)) || null, want = thirdFriday(2026, 12);
    return pass(Boolean(nq && nq.replace(/-/g, '').includes(want.replace(/-/g, '')) && !perturbed(S, 'PLL-SEARCH')), { rows: rows.slice(0, 8), nqz6: nq, expectedExpiry: want });
  });
  // F17.03: the capability matrix of a live market names its source; every feature not enabled says why.
  await check(S, 'PLL-CAPS', null, async () => {
    const id = await newPanel(page, 'Scanner'), P = panelEl(page, id); await P.locator('select.scan-universe').selectOption('desk'); await sleep(2000);
    const out = [];
    for (const src of [...new Set(S.liveIds.map(x => x.split('|')[0]))]) {
      const sym = S.liveIds.find(x => x.startsWith(src + '|')).split(':')[1];
      await P.locator('tr', { has: page.locator('td', { hasText: new RegExp('^' + sym + '( ·SIM)?$') }) }).first().locator('button[title^="Instrument details"]').click();
      const info = modal(page); await info.locator('table.caps').waitFor({ timeout: 10_000 });
      const head = await info.locator('table.caps th').first().innerText(), feats = await info.locator('table.feats tr').evaluateAll(trs => trs.slice(1).map(tr => [...tr.children].map(td => td.textContent.trim())));
      await dialogButton(page, 'Close');
      const off = feats.filter(f => f[1] !== 'enabled');
      out.push({ source: src, symbol: sym, header: head, features: feats.length, notEnabled: off.map(f => f[0] + ': ' + f[1] + ' — ' + f[2]).slice(0, 8), ok: head.includes(src) && feats.length > 0 && off.every(f => f[2] && f[2].length > 3) && !perturbed(S, 'PLL-CAPS') });
    }
    await closePanel(page, id);
    return pass(out.every(x => x.ok), { markets: out, note: 'a Schwab row appears when a Schwab market is watched' });
  });
  // F17.04: a product outside ES/NQ (default NKDZ6, CME Nikkei 225 USD) on a chart and a DOM, without any host change; removed at restore.
  // COMEX:HGZ6 was the default until 2026-10-25: Kevin's Rithmic depth covers CME only, so it was refused (error 13) and left the source degraded.
  await check(S, 'PLL-ADD', S.a.addInstrument || 'CME:NKDZ6', async () => {
    const key = S.a.addInstrument || 'CME:NKDZ6', [ex, sym] = key.split(':');
    const chart = await addPanel(page, 'chart', { link: 'none', marketId: S.liveIds[0] }); await sleep(800);
    await panelEl(page, chart).locator('button.tb-symbol').click(); const m = modal(page);
    await m.locator('.pick-top select').first().selectOption(S.liveSource); await typeInPicker(S, m, ex, sym); await m.locator('.pick-row.typed').first().click();
    const id = S.liveSource + '|' + key;
    const dom = await addPanel(page, 'dom', { link: 'none', marketId: id });
    const st = await waitFor(async () => { const s = (await hook(page, 'stores')).find(x => x.id === id); return s?.ready && s.tapeLength > 0 ? s : null; }, { timeoutMs: 90_000, what: key + ' data' }).catch(async () => (await hook(page, 'stores')).find(x => x.id === id));
    const chartMarket = (await panelData(page, chart))?.marketId, domDrawn = await drawn(page, dom, id, 30_000).then(() => true, () => false);
    await closePanel(page, dom); await closePanel(page, chart);
    return pass(chartMarket === id && st?.ready && st.tapeLength > 0 && domDrawn && !perturbed(S, 'PLL-ADD'), { chartMarket, store: st && { ready: st.ready, tapeLength: st.tapeLength, bookState: st.bookState, tickSize: st.tickSize }, domDrawn, note: 'the desk records every subscribed instrument: a few minutes of ' + key + ' stay in the recording (removed from the watch list at restore)' });
  });
  // F18.02 live: the status-bar market state of each live equity-index market equals the harness's calendar at this moment.
  await check(S, 'PLL-MARKET-STATE', null, async () => {
    const chips = await page.locator('footer.statusbar .market-state').allInnerTexts(), at = nowUs(), out = [];
    for (const id of S.liveIds) { const key = id.split('|')[1], sym = key.split(':')[1]; if (!EQUITY_ROOTS.has(rootOf(key))) continue; const chip = chips.find(c => c.startsWith(sym + ' ')); if (chip == null) continue; const want = sym + ' ' + cmeEquityState(at) + (perturbed(S, 'PLL-MARKET-STATE') ? 'x' : ''); out.push({ key, shown: chip, expected: want, ok: chip === want }); }
    if (!out.length) return skip('no live CME equity-index market among the status-bar chips', { chips });
    return pass(out.every(x => x.ok), { at: zoneText(at) + ' CT', chips: out, note: 'a holiday or halt day needs the calendar table (docs/SESSIONS.md); the harness knows the weekday table only' });
  });
});

// =============================================================================================================================
// acceptance/platform2 (batch B4): F15.01 pacing, F19.01 pop-out sizes and desk restart, F14.13 as-of from stored captures,
// Manual prep and session review. Pass rules: docs/DEFINITIONS.md#acceptance-platform2 (TradeDesk's own).
// =============================================================================================================================

/** F14.05 expected move (docs/OPTIONS.md §13): move = S·σ·√h, h = 1/252 (daily) and 30/390/252 (30 minutes). */
export function expectedMoveOf(spot, iv) { return { daily: spot * iv * Math.sqrt(1 / 252), m30: spot * iv * Math.sqrt(30 / 390 / 252) }; }

/** Folders that may be the hub's runtime (its tool store is <runtime>/tool-store): --tool-runtime when given, else the candidates. */
export async function toolRuntimes(S) {
  if (S.toolRuntime) return [S.toolRuntime];
  const c = [S.deskRuntime, join(repo, 'runtime')];
  try { for (const d of await readdir(join(repo, 'runtime', 'acceptance'), { withFileTypes: true })) if (d.isDirectory()) c.push(join(repo, 'runtime', 'acceptance', d.name)); } catch { /* none */ }
  return [...new Set(c.map(x => resolve(x)))];
}
/** The candidate runtimes whose tool store (or tools folder) holds the harness's probe tool. */
async function probeStores(S) {
  const out = [];
  for (const root of await toolRuntimes(S)) for (const sub of ['tool-store', 'tools']) { try { await readdir(join(root, sub, PROBE_ID)); out.push(root); break; } catch { /* not here */ } }
  return out;
}

// ---- P1 (F15.01): replay pacing at 10× ------------------------------------------------------------------------------------------
/**
 * Judge pacing samples (DEFINITIONS P1). samples: [{ w ms wall, clock µs replay, store µs store clock, playing, len tape length,
 * ver store version, drawn chart's drawn version }] taken every ~250 ms while playing.
 */
export function judgePacing(samples, { speed = 10, windowMs = 5000, stallMs = 1000 } = {}) {
  const play = samples.filter(x => x.playing && x.clock != null);
  if (play.length < 3) return { ok: false, reason: 'fewer than 3 samples while playing', samples: play.length };
  const wallS = (play.at(-1).w - play[0].w) / 1000, replayS = (play.at(-1).clock - play[0].clock) / 1e6, rate = wallS > 0 ? replayS / wallS : 0;
  // Sliding 5-s windows: one starting at every sample (a freeze followed by a catch-up cannot hide between window edges).
  const windows = [];
  for (let i = 0, j = 0; i < play.length; i++) {
    const start = play[i]; if (j < i) j = i; while (j + 1 < play.length && play[j + 1].w - start.w <= windowMs) j++;
    if (play[j].w - start.w < windowMs - 300 || j === i) break; // the last partial windows are left out
    const end = play[j], adv = (end.clock - start.clock) / 1e6, grew = end.len > start.len, redrew = end.drawn != null && start.ver != null && end.drawn >= start.ver + 1;
    windows.push({ fromS: +((start.w - play[0].w) / 1000).toFixed(2), replayS: +adv.toFixed(2), x: +(adv / ((end.w - start.w) / 1000)).toFixed(2), tapeGrew: grew, chartRedrew: redrew });
  }
  let stall = 0, since = play[0].w, last = play[0].store;
  // Unchanged interval = from the first sample showing a store clock to the first sample showing a different one.
  for (const x of play) if (x.store !== last) { stall = Math.max(stall, x.w - since); last = x.store; since = x.w; }
  stall = Math.max(stall, play.at(-1).w - since);
  const lo = speed * 0.9, hi = speed * 1.1, wlo = speed * windowMs / 1000 * 0.5, whi = speed * windowMs / 1000 * 1.5;
  const badWindows = windows.filter(wd => wd.replayS < wlo || wd.replayS > whi), noRedraw = windows.filter(wd => wd.tapeGrew && !wd.chartRedrew);
  const ok = rate >= lo && rate <= hi && windows.length > 0 && !badWindows.length && stall <= stallMs && !noRedraw.length;
  return { ok, wallS: +wallS.toFixed(2), replayS: +replayS.toFixed(2), rate: +rate.toFixed(3), windows: windows.length, windowRange: windows.length ? [Math.min(...windows.map(x => x.replayS)), Math.max(...windows.map(x => x.replayS))] : null,
    badWindows: badWindows.length, firstBadWindows: badWindows.slice(0, 5), noRedraw: noRedraw.length, firstNoRedraw: noRedraw.slice(0, 5), longestStoreStallMs: Math.round(stall), samples: play.length,
    rule: 'rate ' + lo + '–' + hi + '; each ' + windowMs / 1000 + '-s window ' + wlo + '–' + whi + ' replay s; store clock unchanged ≤ ' + stallMs + ' ms; chart redraw in every window the tape grew (DEFINITIONS P1)' };
}
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page } = S, rp = S.replayPanel, P = panelEl(page, rp);
  await check(S, 'PL-REPLAY-PACING', S.primary, async () => {
    await showPanel(page, rp);
    const chart = await page.evaluate(([rp, state]) => window.tradedesk.workspace.add('chart', state, { referencePanel: rp, direction: 'below' }), [rp, { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 60 } } }]);
    await drawn(page, chart, S.pid, 120_000);
    await showPanel(page, rp);
    await P.locator('select.replay-speed').selectOption('10');
    await waitFor(async () => Number((await replayStatus(S))?.speed) === 10, { timeoutMs: 15_000, what: 'speed 10×' });
    // Sampler in the page: one read per 250 ms of the replay status, the primary store and the chart's last completed draw.
    await page.evaluate(([group, pid, chart]) => {
      const out = window.__tdHarnessPacing = [];
      window.__tdHarnessPacingTimer = setInterval(() => {
        const r = (window.__tdAcceptance.status()?.replays || []).find(x => x.group === group), st = window.tradedesk.stores.stores.get(pid);
        let d = null; try { d = window.tradedesk.workspace.hosts.get(chart)?.panel?.rendered?.() ?? null; } catch { /* rebuilding */ }
        out.push({ w: performance.now(), clock: r?.clockUs ?? null, playing: r?.state === 'playing', store: st?.replayAt?.clockUs ?? null, len: st?.tape?.length ?? null, ver: st?.version ?? null, drawn: d?.version ?? null });
      }, 250);
    }, [S.group, S.pid, chart]);
    await P.locator('button.replay-play').click();
    await waitFor(async () => (await replayStatus(S))?.state === 'playing', { timeoutMs: 15_000, what: 'playing' });
    await sleep(60_000);
    await P.locator('button.replay-pause').click();
    const paused = await waitFor(async () => { const r = await replayStatus(S); return r?.state === 'paused' ? r : null; }, { timeoutMs: 30_000, what: 'paused' });
    const samples = await page.evaluate(() => { clearInterval(window.__tdHarnessPacingTimer); const s = window.__tdHarnessPacing; delete window.__tdHarnessPacing; return s; });
    await waitClock(S, paused.clockUs, [S.pid], 120_000);
    const d = await waitFor(async () => { const x = await digestCheck(S, S.primary, paused.clockUs, 'PL-REPLAY-PACING'); return x.same ? x : null; }, { timeoutMs: 20_000, everyMs: 1000, what: 'tape at the paused clock' }).catch(() => digestCheck(S, S.primary, paused.clockUs, 'PL-REPLAY-PACING'));
    const j = judgePacing(samples, { speed: perturbed(S, 'PL-REPLAY-PACING') ? 20 : 10 });
    await closePanel(page, chart);
    await P.locator('select.replay-speed').selectOption('1');
    await seek(S, S.atUs); await waitClock(S, S.atUs);
    S.exp.forget(S.primary);
    return pass(j.ok && d.same, { ...j, pausedAt: new Date(paused.clockUs / 1000).toISOString(), tapeAtPause: d.same ? { same: true, n: d.shown?.n } : { same: false, shown: d.shown, expected: d.expected } });
  });
}, { order: 5 }));
/** Go to a replay time with the main Replay panel's own control. */
async function seek(S, us) { const P = panelEl(S.page, S.replayPanel); await showPanel(S.page, S.replayPanel); await setValue(P.locator('input.replay-seek'), utcInput(us)); await P.locator('button.replay-go').click(); }

// ---- P2 (F19.01): pop-out window size across refreshes ---------------------------------------------------------------------------
/** The pop-out pages of the browser context (every page but the main desk page). */
const popups = S => S.context.pages().filter(p => p !== S.page);
const innerSize = async p => p.evaluate(() => ({ width: innerWidth, height: innerHeight })).catch(() => null);
/** The pop-out size the saved layout holds for a panel (Dockview popoutGroups[].position width / height). */
async function savedPopoutSize(page, panelId) {
  const w = await serialized(page), g = (w.layout?.popoutGroups || []).find(x => JSON.stringify(x).includes('"' + panelId + '"'));
  return g?.position ? { width: g.position.width, height: g.position.height } : null;
}
/** Wait until a reopened pop-out page holds the panel and its size check settled; returns its content size. */
async function popoutOf(S, panelId, timeoutMs = 30_000) {
  const p = await waitFor(async () => { for (const x of popups(S)) { try { if (await x.evaluate(id => Boolean(document.querySelector('[data-panel-id="' + id + '"]')), panelId)) return x; } catch { /* loading */ } } return null; }, { timeoutMs, what: 'pop-out of ' + panelId });
  await sleep(2500); // fitSize: 250 ms settle, one correction, 250 ms (popout-placement.ts), with margin
  return { page: p, size: await innerSize(p) };
}
const within2 = (a, b) => Boolean(a && b) && Math.abs(a.width - b.width) <= 2 && Math.abs(a.height - b.height) <= 2;
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page, context } = S;
  await check(S, 'PL-POPOUT-SIZE', S.primary, async () => {
    if (S.a.headless) return skip('headless browser: pop-out windows get a fixed emulated viewport, so a window size cannot be set or kept — run without --headless (e.g. --only PL-POPOUT-SIZE)');
    await showPanel(page, S.mainRef);
    const tape = await addPanel(page, 'tape', { link: 'none', marketId: S.pid });
    await drawn(page, tape, S.pid, 60_000).catch(() => null);
    await showPanel(page, tape); const n0 = popups(S).length;
    await menuBar(page, 'Window', 'Pop out active panel');
    await waitFor(async () => popups(S).length > n0, { timeoutMs: 20_000, what: 'pop-out window' });
    const first = await popoutOf(S, tape);
    // The user's resize: the window's bounds through the browser (CDP), 140 × 90 px larger than it opened.
    const opened = first.size;
    const placed = await placeWindow(context, first.page, { width: opened.width + 140 + 16, height: opened.height + 90 + 80 });
    await sleep(2000);
    const userSize = await innerSize(first.page);
    const want = perturbed(S, 'PL-POPOUT-SIZE') ? { width: userSize.width + 10, height: userSize.height } : userSize;
    const savedBefore = await savedPopoutSize(page, tape);
    const refreshes = [];
    for (let i = 1; i <= 3; i++) {
      await reloadDesk(S);
      const r = await popoutOf(S, tape, 60_000).catch(e => ({ error: e.message }));
      refreshes.push({ refresh: i, size: r.size ?? null, error: r.error, within2px: within2(r.size, want) });
    }
    const savedAfter = await savedPopoutSize(page, tape);
    for (const p of popups(S)) await p.close().catch(() => {});
    await sleep(800); await closePanel(page, tape);
    const changed = userSize && opened && (Math.abs(userSize.width - opened.width) > 2 || Math.abs(userSize.height - opened.height) > 2);
    const ok = placed && changed && refreshes.every(x => x.within2px) && within2(savedAfter, want);
    return pass(ok, { opened, userResizedTo: userSize, resizeApplied: Boolean(changed), savedLayout: { afterResize: savedBefore, afterRefreshes: savedAfter }, refreshes,
      rule: 'content size after each refresh within ±2 px of the size the user set (no drift); saved layout holds it (DEFINITIONS P2, docs/WORKSPACE.md §3)' });
  });
}, { order: 60 }));

// ---- P4 (F14.13): as-of from stored captures ------------------------------------------------------------------------------------
const NY = 'America/New_York';
const NY_TEXT = new Intl.DateTimeFormat('en-US', { timeZone: NY, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
const nyDate = ms => { const p = zoneParts(ms * 1000, NY); return ymd(p.y, p.m, p.d); };
/** The documented ETF of a future (docs/OPTIONS.md: QQQ for NQ / MNQ, SPY for ES / MES) — the pairs PL-ASOF tries. */
export const ASOF_PAIRS = [['QQQ', 'NQ'], ['SPY', 'ES']];
/** Stored capture times (ms) per New York date of one symbol: { date: [ms…] } (file names <capturedAt>.json.gz). */
export async function storedCaptures(root, symbol) {
  const out = {}; let dates = [];
  try { dates = (await readdir(join(root, symbol))).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return out; }
  for (const d of dates) { const t = (await readdir(join(root, symbol, d))).map(f => /^(\d+)\.json\.gz$/.exec(f)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b); if (t.length) out[d] = t; }
  return out;
}
/** A capture file read by the harness itself (gzip JSON, packed v1: fields + rows). */
/**
 * The spot the panel's AS-OF line shows for a stored capture (docs/OPTIONS.md §7, derived here from the file, not from the desk's code):
 * the underlying's last when the newest contract quote time is more than 15 minutes older than the chain's quote time and the last is a
 * different positive price; otherwise the file's own spot.
 */
export function anchorSpotOf(p) {
  const qi = p.fields.indexOf('quoteTime');
  let newest = 0; if (qi >= 0) for (const r of p.rows) { const q = r[qi]; if (q > newest) newest = q; }
  const stale = newest > 0 && p.quoteTime > 0 && p.quoteTime - newest > 15 * 60e3;
  return stale && p.last > 0 && p.last !== p.spot ? p.last : p.spot;
}
export async function readCapture(root, symbol, ms) {
  const { gunzipSync } = await import('node:zlib');
  const p = JSON.parse(gunzipSync(await readFile(join(root, symbol, nyDate(ms), ms + '.json.gz'))).toString('utf8'));
  if (p.v !== 1 || !Array.isArray(p.fields) || !Array.isArray(p.rows)) throw Error('capture ' + ms + ': not packed format v1');
  return p;
}
/** The recorded ratio for a capture and root (ratios.jsonl of its folder), or null. */
async function ratioOf(root, symbol, ms, futRoot) {
  let text = ''; try { text = await readFile(join(root, symbol, nyDate(ms), 'ratios.jsonl'), 'utf8'); } catch { return null; }
  let hit = null; for (const line of text.split('\n')) { try { const r = JSON.parse(line); if (r.capturedAt === ms && r.root === futRoot && r.ratio > 0) { hit = r; break; } } catch { /* partial line */ } } return hit;
}
/** Expected As-of list (docs/OPTIONS.md §9): capture times ≤ cap of the cap's New York date and the previous stored date, newest first. */
export function asOfList(byDate, capMs) {
  const day = nyDate(capMs), dates = Object.keys(byDate).sort().filter(d => d <= day).slice(-2);
  return dates.flatMap(d => byDate[d].filter(t => t <= capMs)).sort((a, b) => b - a);
}
/** Latest stored capture ≤ t over every stored date up to t's New York date (ChainStore.at rule, docs/OPTIONS.md §9), or null. */
export function captureAt(byDate, t) { let best = null; for (const d of Object.keys(byDate)) if (d <= nyDate(t)) for (const x of byDate[d]) if (x <= t && (best == null || x > best)) best = x; return best; }
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page } = S;
  await check(S, 'PL-ASOF', null, async () => {
    const root = join(S.deskRuntime, 'options-chains'), today = new Date().toISOString().slice(0, 10);
    // Pick the pair, day and capture: the latest capture (with an earlier one) on a UTC day before today with a recording of the future around it.
    let pick = null; const tried = [];
    for (const [etf, futRoot] of ASOF_PAIRS) {
      const byDate = await storedCaptures(root, etf), all = Object.values(byDate).flat().sort((a, b) => a - b);
      for (let i = all.length - 1; i >= 1 && tried.length < 12 && !pick; i--) {
        const c = all[i], utcDay = new Date(c).toISOString().slice(0, 10); if (utcDay >= today) continue;
        const key = (await recordedKeys(S.store, utcDay, S.source)).find(k => new RegExp(':' + futRoot + '[FGHJKMNQUVXZ]\\d{1,2}$').test(k));
        tried.push({ etf, capture: new Date(c).toISOString(), key: key || null }); if (!key) continue;
        const cov = await coverageOf(S.store, S.source, key, c * 1000 - 1800e6, c * 1000 + 30e6);
        if (cov.firstUs == null || cov.lastUs < c * 1000) {
          // Captures go on after the future's recording stops (Schwab captures run outside futures hours, e.g. Friday evening):
          // jump straight back to the latest capture the recording reaches (or 30 min back when none of this window is recorded)
          // instead of spending the tries one capture at a time.
          tried.at(-1).note = 'recording does not reach the capture';
          const limitMs = cov.lastUs != null ? cov.lastUs / 1000 : c - 1800e3;
          while (i - 1 >= 1 && all[i - 1] > limitMs) i--;
          continue;
        }
        // A capture outside the future's trading (Schwab captures go on after the CME close) caps the replay at the last trade,
        // before the capture: the earlier capture the check selects would then be later than the cap. Use a capture with a print
        // of the future at or after it.
        const lastTrade = (await streamedTape(S.store, { source: S.source, key, fromUs: c * 1000 - 1800e6, toUs: c * 1000 + 30e6, types: TYPES })).rows.reduce((m, r) => Math.max(m, r.srcT ?? r.t), -Infinity);
        if (!(lastTrade >= c * 1000)) {
          tried.at(-1).note = 'no print of the future at or after the capture (market closed)';
          const limitMs = Number.isFinite(lastTrade) ? lastTrade / 1000 : c - 1800e3;
          while (i - 1 >= 1 && all[i - 1] > limitMs) i--;
          continue;
        }
        pick = { etf, futRoot, key, byDate, all, k: i, c, prev: all[i - 1] };
      }
      if (pick) break;
    }
    if (!pick) return skip('no stored QQQ / SPY capture (with an earlier one) on a recorded day before today under ' + root, { tried: tried.slice(0, 6) });
    const atUs = pick.c * 1000 + 30e6;
    const extra = await openReplayUI(S, [pick.key], pick.c * 1000 - 1800e6, pick.c * 1000 + 1800e6, atUs), id = extra.idOf[pick.key];
    try {
      // Cap = min(replay clock, the future's last recorded trade time at or before it) — never a later capture.
      const lastTrade = (await streamedTape(S.store, { source: S.source, key: pick.key, fromUs: pick.c * 1000 - 1800e6, toUs: atUs, types: TYPES })).rows.reduce((m, r) => Math.max(m, r.srcT ?? r.t), -Infinity);
      const capMs = Math.floor(Math.min(atUs, lastTrade) / 1000), wantNow = captureAt(pick.byDate, capMs), wantList = asOfList(pick.byDate, capMs);
      const gp = await addPanel(page, 'gamma', { link: 'none', marketId: id });
      const G = panelEl(page, gp), asSel = G.locator('select[title="As-of time (captured chains)"]');
      const lineOf = async () => (await G.locator('.gamma-info').innerText().catch(() => '')).split('\n').find(l => l.startsWith('AS-OF')) || '';
      const parse = l => ({ time: /chain (.+?) · spot/.exec(l)?.[1] ?? null, spot: Number(/ · spot ([0-9.]+)/.exec(l)?.[1] ?? NaN), ratio: /×([0-9.]+) to (\S+)/.exec(l)?.slice(1) ?? null });
      const expectLine = async ms => { const f = await readCapture(root, pick.etf, ms), r = await ratioOf(root, pick.etf, ms, pick.futRoot); return { time: NY_TEXT.format(new Date(ms)), spot: anchorSpotOf(f), ratio: r && r.ratio !== 1 ? [r.ratio.toFixed(4), pick.key.split(':')[1]] : null, underlying: f.underlying }; };
      const same = (shown, want) => shown.time === want.time && shown.spot === want.spot && JSON.stringify(shown.ratio) === JSON.stringify(want.ratio);
      const want1 = wantNow == null ? null : await expectLine(wantNow);
      if (want1 && perturbed(S, 'PL-ASOF')) want1.spot += 1;
      const line1 = want1 ? await waitFor(async () => { const l = await lineOf(); return l && same(parse(l), want1) ? l : null; }, { timeoutMs: 30_000, what: 'AS-OF line' }).catch(lineOf) : await lineOf();
      const listShown = (await asSel.locator('option').evaluateAll(os => os.map(o => o.value))).filter(v => v !== 'live').map(Number);
      // An earlier capture chosen from the list: that capture only.
      const want2 = await expectLine(pick.prev);
      let line2 = '';
      if (listShown.includes(pick.prev)) { await asSel.selectOption(String(pick.prev)); line2 = await waitFor(async () => { const l = await lineOf(); return l && same(parse(l), want2) ? l : null; }, { timeoutMs: 30_000, what: 'AS-OF of the earlier capture' }).catch(lineOf); }
      // The server's as-of rule on the files: between captures → the earlier one, rows equal; before the first stored capture → none.
      const file2 = await readCapture(root, pick.etf, pick.prev), r2 = await request(page, 'gex-chain', { id, at: pick.prev + 1 }), r0 = await request(page, 'gex-chain', { id, at: pick.all[0] - 1 });
      const rowsEqual = Boolean(r2.chain) && r2.chain.capturedAt === pick.prev && r2.chain.spot === file2.spot && JSON.stringify(r2.chain.fields) === JSON.stringify(file2.fields) && JSON.stringify(r2.chain.rows) === JSON.stringify(file2.rows);
      await closePanel(page, gp);
      const s1 = parse(line1), s2 = parse(line2);
      const listOk = JSON.stringify([...listShown].sort((a, b) => b - a)) === JSON.stringify(wantList);
      const ok = want1 != null && same(s1, want1) && listOk && same(s2, want2) && rowsEqual && r0.chain == null;
      return pass(ok, { pair: pick.etf + ' / ' + pick.key, replayAt: new Date(atUs / 1000).toISOString(), cap: new Date(capMs).toISOString(), current: { shown: line1, expected: want1 && { capture: new Date(wantNow).toISOString(), ...want1 } },
        asOfList: { shown: listShown.length, expected: wantList.length, same: listOk, ...(listOk ? {} : { shownTimes: listShown.slice(0, 8), expectedTimes: wantList.slice(0, 8) }) },
        earlierChosen: { capture: new Date(pick.prev).toISOString(), shown: line2, expected: want2, offered: listShown.includes(pick.prev) }, gexChainBetween: { capturedAt: r2.chain?.capturedAt ?? null, rowsEqualFile: rowsEqual, rows: file2.rows.length }, gexChainBeforeFirst: r0.chain == null ? 'none' : r0.chain.capturedAt,
        rule: 'DEFINITIONS P4 / docs/OPTIONS.md §9: latest capture at or before the time, never a later one; capture files read by the harness' });
    } finally { await extra.close(); }
  });
}, { order: 80 }));

// ---- P5 (Manual prep and session review): Prep and Review panels from the loaded tape ------------------------------------------
/** CT trade date of a session that starts at `startUs` (17:00 CT open → the next calendar day). */
const tradeDateOf = startUs => { const p = zoneParts(startUs + 12 * 3600e6, CT); return ymd(p.y, p.m, p.d); };
/** The harness's own ETH session levels (docs/SCANNER.md#prep) of rows with startUs ≤ t < endUs, prices in ticks. */
export function sessionLevels(rows, tickSize, startUs, endUs) {
  const mine = rows.filter(r => r.t >= startUs && r.t < endUs); if (!mine.length) return null;
  let high = -Infinity, low = Infinity, volume = 0;
  for (const r of mine) { const k = toTick(r.price, tickSize); high = Math.max(high, k); low = Math.min(low, k); volume += r.size; }
  const va = valueArea(volumeProfile(mine, tickSize, { fromUs: startUs, toUs: endUs }), 70, 'low'), late = (mine[0].t - startUs) / 60e6;
  return { open: toTick(mine[0].price, tickSize), high, low, close: toTick(mine.at(-1).price, tickSize), volume, trades: mine.length, poc: va.poc, vah: va.vah, val: va.val, firstUs: mine[0].t, partialMin: late > 1 ? Math.round(late) : 0 };
}
/** First trade time (µs) at each tick in [startUs, endUs); null = not touched. */
export function firstTouchesOf(rows, tickSize, startUs, endUs, ticks) { const out = new Map(ticks.map(t => [t, null])); for (const r of rows) { if (r.t < startUs || r.t >= endUs) continue; const k = toTick(r.price, tickSize); if (out.has(k) && out.get(k) == null) out.set(k, r.t); } return out; }
/** Add a panel next to another (both stay visible). */
const addBeside = (page, kind, state, ref, direction) => page.evaluate(([kind, state, ref, direction]) => window.tradedesk.workspace.add(kind, state, { referencePanel: ref, direction }), [kind, state, ref, direction]);
const utcClock = us => new Date(Math.floor(us / 1000)).toISOString().slice(11, 19) + ' UTC';
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page } = S, ids = ['PL-PREP', 'PL-REVIEW'];
  if (!wants(S, ids)) return;
  const root = rootOf(S.primary);
  if (!EQUITY_ROOTS.has(root)) { for (const id of ids) await check(S, id, S.primary, async () => skip('primary is not a CME equity-index future (the harness re-derives that session calendar only)')); return; }
  const day = S.a.prepDay || S.day, d = cmeEquityDay(day), next = d.close + 3600e6; // 16:00 CT close; next session opens 17:00 CT
  const prepAt = d.close - 1800e6, reviewAt = next + 300e6, fromUs = Date.parse(day + 'T00:00:00Z') * 1000, toUs = next + 600e6;
  const cov = await coverageOf(S.store, S.source, S.primary, prepAt, reviewAt);
  if (cov.lastUs == null || cov.lastUs < next) { for (const id of ids) await check(S, id, S.primary, async () => skip('the recording of ' + S.primary + ' on ' + day + ' does not reach the 17:00 CT open (needs data through ' + zoneText(reviewAt) + ' CT)', { recordedUntil: cov.lastUs && fmtUtc(cov.lastUs) })); return; }
  let extra = null, prepPanel = null, saved = null;
  try {
    extra = await openReplayUI(S, [S.primary], fromUs, toUs, prepAt);
    const id = extra.idOf[S.primary];
    prepPanel = await addBeside(page, 'prep', { link: 'none', marketId: id }, extra.panel, 'below'); // shown beside its Replay panel (a hidden panel releases its market)
    const st = await waitFor(async () => (await hook(page, 'stores')).find(s => s.id === id && s.ready && s.tickSize), { timeoutMs: 60_000, what: 'prep replay market' }), tick = st.tickSize;
    const tape = (await streamedTape(S.store, { source: S.source, key: S.primary, fromUs, toUs: reviewAt, types: TYPES })).rows, sessStart = d.open, sessEnd = next;
    const goTo = async us => { await setValue(extra.P.locator('input.replay-seek'), utcInput(us)); await extra.P.locator('button.replay-go').click(); await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => r.group === extra.group)?.clockUs === us, { timeoutMs: 600_000, what: 'prep replay at ' + utcInput(us) }); await waitClock(S, us, [id], 120_000); };
    const px = t => t == null ? null : +(t * tick).toFixed(10);
    await check(S, 'PL-PREP', S.primary, async () => {
      const Pp = panelEl(page, prepPanel);
      const info1 = await waitFor(async () => { const t = await Pp.locator('.prep-info').innerText(); return /^Prep for /.test(t) ? t : null; }, { timeoutMs: 30_000, what: 'Prep panel' });
      const row1 = await texts(page, prepPanel, '.prep-levels td');
      const soFar = sessionLevels(tape.filter(r => r.t <= prepAt), tick, sessStart, sessEnd);
      const unavailable = /unavailable: no completed session loaded/.test(info1) && row1.length === 1 && /nothing is guessed/.test(row1[0]);
      // Two key levels typed as the user does, then Save prep → version 1 for this session's trade date.
      const keys = soFar ? [{ tick: soFar.high, label: 'acceptance high so far' }, { tick: soFar.high + 200, label: 'acceptance far level' }] : [];
      await Pp.locator('textarea.prep-keys').fill(keys.map(k => px(k.tick).toFixed(Math.max(0, decimalsOf(tick))) + ' ' + k.label).join('\n'));
      await Pp.locator('select.prep-bias').selectOption('long');
      const t0 = Date.now(); await Pp.locator('button.prep-save').click();
      const toast1 = await waitFor(async () => (await toastsSince(page, t0)).find(t => /^Prep saved \(version \d+\)/.test(t)), { timeoutMs: 10_000, what: 'prep saved' }).catch(() => null);
      saved = { keys, date: tradeDateOf(sessStart) };
      const versions = await Pp.locator('.prep-versions').innerText();
      // Next session open + 5 min: the completed session's levels.
      await goTo(reviewAt);
      const want = sessionLevels(tape, tick, sessStart, sessEnd), wantCov = want.partialMin ? 'partial (data starts ' + want.partialMin + ' min after the session open)' : 'from the open';
      if (perturbed(S, 'PL-PREP')) want.volume += 1;
      const wantRow = [px(want.open), px(want.high), px(want.low), px(want.close), px(want.poc), px(want.vah), px(want.val), want.volume, want.trades];
      const got = await waitFor(async () => { const r = await texts(page, prepPanel, '.prep-levels td'); return r.length === 9 ? r : null; }, { timeoutMs: 30_000, what: 'prior-session row' }).catch(() => texts(page, prepPanel, '.prep-levels td'));
      const info2 = await Pp.locator('.prep-info').innerText();
      const gotRow = got.map(num), rowOk = got.length === 9 && wantRow.every((v, i) => Math.abs(gotRow[i] - v) < 1e-9);
      const infoWant = 'prior session ' + tradeDateOf(sessStart) + ' (ETH, ' + wantCov + ')', infoOk = info2.includes(infoWant) && info2.includes('session ' + tradeDateOf(next));
      const ok = unavailable && Boolean(toast1) && /version 1\)/.test(toast1 || '') && rowOk && infoOk;
      return pass(ok, { beforeClose: { at: zoneText(prepAt) + ' CT', info: info1, unavailable }, saved: { toast: toast1, versions, keyLevels: keys.map(k => px(k.tick) + ' ' + k.label) },
        afterOpen: { at: zoneText(reviewAt) + ' CT', info: info2, infoExpected: infoWant, shown: got, expected: wantRow, same: rowOk }, rule: 'docs/SCANNER.md#prep: completed session only, ETH, 70 % pairs value area (lower-price POC tie), coverage stated (DEFINITIONS P5)' });
    });
    await check(S, 'PL-REVIEW', S.primary, async () => {
      if (!saved) return skip('PL-PREP did not run (its saved prep is the review\'s input)');
      const rv = await addBeside(page, 'review', { link: 'none', marketId: id }, prepPanel, 'right'), R = panelEl(page, rv);
      const info = await waitFor(async () => { const t = await R.locator('.review-info').innerText(); return /^Review /.test(t) && /journal trade|Journal/.test(t) ? t : null; }, { timeoutMs: 30_000, what: 'Review panel' });
      const want = sessionLevels(tape, tick, sessStart, sessEnd), touches = firstTouchesOf(tape, tick, sessStart, sessEnd, saved.keys.map(k => k.tick));
      if (perturbed(S, 'PL-REVIEW')) want.close += 1;
      const plan = await R.locator('.review-plan').innerText();
      const rows = (await tablesOf(page, rv, 'table.review-levels'))[0]?.rows || [];
      const levelRows = saved.keys.map(k => { const shown = rows.find(r => r[0] === k.label) || null, t = touches.get(k.tick); const wantText = t == null ? 'not touched' : 'first at ' + utcClock(t); return { label: k.label, price: px(k.tick), shown, expected: wantText, ok: Boolean(shown) && Math.abs(num(shown[1]) - px(k.tick)) < 1e-9 && shown[2] === 'plan' && shown[3] === wantText }; });
      const ohlc = /· O (\S+) H (\S+) L (\S+) C (\S+) · volume (\d+)/.exec(info), wantO = [px(want.open), px(want.high), px(want.low), px(want.close), want.volume];
      const ohlcOk = Boolean(ohlc) && ohlc.slice(1).map(num).every((v, i) => Math.abs(v - wantO[i]) < 1e-9);
      const ok = info.includes('session ' + saved.date) && ohlcOk && /Prep v1 .*written after the open/.test(plan) && /bias long/.test(plan) && levelRows.every(x => x.ok);
      await closePanel(page, rv);
      return pass(ok, { info, expected: { session: saved.date, ohlcVolume: wantO }, plan, keyLevels: levelRows, note: 'Kevin\'s journal is only read (journal-get); the prep lives in the harness\'s own browser profile' });
    });
  } finally {
    if (prepPanel) await closePanel(page, prepPanel);
    if (extra) await extra.close();
  }
}, { order: 82 }));

// ---- P3 (F19.01): desk restart between Save and Open workspace (opt-in --with-restart) --------------------------------------------
const deskUp = async url => { try { const r = await fetch(url.replace(/\/$/, '') + '/api/health', { signal: AbortSignal.timeout(3000) }); return r.ok && Boolean((await r.json()).desk); } catch { return false; } };
/** Run a shell command (the PM's own CLI): resolves with { code, out } (never throws). */
async function shell(cmd, { detached = false } = {}) {
  const { spawn } = await import('node:child_process');
  return new Promise(res => {
    const c = spawn(cmd, { shell: true, cwd: repo, detached, stdio: detached ? 'ignore' : ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (detached) { c.unref(); res({ code: null, out: 'started detached' }); return; }
    let out = ''; c.stdout.on('data', b => { out += b; }); c.stderr.on('data', b => { out += b; });
    c.on('error', e => res({ code: -1, out: String(e.message) })); c.on('close', code => res({ code, out: out.slice(-2000) }));
  });
}
PLATFORM_STEPS.push(Object.assign(async S => {
  const { page, context } = S;
  await check(S, 'PL-RESTART', null, async () => {
    if (!S.a.withRestart) return skip('opt-in: run with --with-restart (the PM, on the desk: the desk is stopped with TradeDesk.cmd stop between Save and Open workspace)');
    const stopCmd = S.a.stopCommand || (process.platform === 'win32' ? '"' + join(repo, 'TradeDesk.cmd') + '" stop' : null);
    if (!stopCmd) return skip('no stop command on this platform: pass --stop-command');
    const waitS = Number(S.a.restartWait || 600);
    // The arrangement: chart (primary), DOM popped out, tape; Save workspace as…
    await showPanel(page, S.mainRef);
    const chart = await addPanel(page, 'chart', { link: 'none', marketId: S.pid, config: { spec: { kind: 'time', seconds: 300 } } }), dom = await addPanel(page, 'dom', { link: 'none', marketId: S.pid }), tape = await addPanel(page, 'tape', { link: 'none', marketId: S.pid });
    await drawn(page, chart, S.pid, 120_000).catch(() => null);
    await showPanel(page, dom); const n0 = popups(S).length;
    await menuBar(page, 'Window', 'Pop out active panel');
    await waitFor(async () => popups(S).length > n0, { timeoutMs: 20_000, what: 'pop-out window' });
    const popBefore = (await popoutOf(S, dom)).size;
    const name = WS_NAME(); S.made.workspaces.push(name);
    const off = answerPrompts(page, [name]); const t0 = Date.now();
    await menuBar(page, 'Window', 'Save workspace as…');
    await waitFor(async () => (await toastsSince(page, t0)).some(t => t === 'Workspace saved: ' + name), { timeoutMs: 15_000, what: 'workspace saved' }); off();
    const saved = await serialized(page), keyOf = new Map(S.keys.map(k => [S.idOf[k], k]));
    const before = await replayStatus(S), clockBefore = before.clockUs;
    const panelKeys = st => Object.fromEntries(Object.entries(st.states).map(([pid, x]) => [pid, x?.marketId ? (keyOf.get(x.marketId) ?? x.marketId) : null]));
    const savedKeys = panelKeys(saved);
    // Stop the desk (its own launcher), wait until it is gone, then until it answers again (the PM starts it, or --start-command).
    for (const p of popups(S)) await p.close().catch(() => {});
    const stop = await shell(stopCmd);
    const down = await waitFor(async () => !(await deskUp(S.url)), { timeoutMs: 120_000, everyMs: 1000, what: 'desk stopped' }).then(() => true, () => false);
    if (!down) return pass(false, { stop, note: 'the desk still answered 120 s after the stop command' });
    let start = null;
    if (S.a.startCommand) start = await shell(S.a.startCommand, { detached: true });
    else console.log('[platform] PL-RESTART: the desk is stopped — start it now with TradeDesk.cmd (the harness waits up to ' + waitS + ' s)');
    const up = await waitFor(() => deskUp(S.url), { timeoutMs: waitS * 1000, everyMs: 2000, what: 'desk started again' }).then(() => true, () => false);
    if (!up) return pass(false, { stop, start, note: 'the desk did not answer within ' + waitS + ' s' });
    await page.goto(S.url.replace(/\/$/, '') + '/?acceptance=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 120_000 }); await watchToasts(page); await sleep(1500);
    for (const p of popups(S)) await p.close().catch(() => {}); // the harness layout's own pop-out reopened by the reload
    // Reopen the replay the desk saved at its stop (Replay panel → Reopen), then Window → Open workspace… <name>.
    const rp = await newPanel(page, 'Replay'), RP = panelEl(page, rp);
    const reopenBtn = RP.locator('.replay-saved-row[data-group="' + S.group + '"] button.replay-reopen');
    await reopenBtn.waitFor({ timeout: 60_000 });
    const groupsBefore = new Set(((await hook(page, 'status'))?.replays || []).map(r => r.group));
    await reopenBtn.click();
    const re = await waitFor(async () => ((await hook(page, 'status'))?.replays || []).find(r => !groupsBefore.has(r.group) && r.source === S.source), { timeoutMs: 600_000, what: 'replay reopened' });
    // The reopened replay replaces the old group: the harness follows it (later checks and the restore close it).
    const oldGroup = S.group; S.group = re.group; S.changes.openedReplay(re.group); S.made.replays.push(re.group);
    S.idOf = Object.fromEntries(re.keys.map((k, i) => [k, re.ids[i]])); S.ids = S.keys.map(k => S.idOf[k]); S.pid = S.idOf[S.primary];
    for (const [k, nid] of Object.entries(S.idOf)) keyOf.set(nid, k);
    await closePanel(page, rp);
    const pagesBefore = popups(S).length;
    await menuBar(page, 'Window', 'Open workspace…');
    await modal(page).locator('button.ws-item', { hasText: exact(name) }).click();
    await sleep(3000);
    const loaded = await serialized(page), loadedKeys = panelKeys(loaded);
    const popAfter = popups(S).length > pagesBefore ? (await popoutOf(S, dom).catch(() => ({ size: null }))).size : null;
    await showPanel(page, chart); const chartDrawn = await drawn(page, chart, S.pid, 120_000).then(() => true, () => false);
    const clockAfter = (await replayStatus(S))?.clockUs ?? null;
    const sameIds = JSON.stringify(Object.keys(saved.states).sort()) === JSON.stringify(Object.keys(loaded.states).sort()) && Object.keys(saved.states).every(pid => loaded.kinds[pid] === saved.kinds[pid]);
    const sameKeys = Object.keys(savedKeys).every(pid => loadedKeys[pid] === savedKeys[pid]);
    const ok = sameIds && sameKeys && within2(popAfter, popBefore) && chartDrawn && clockAfter === clockBefore && !perturbed(S, 'PL-RESTART');
    for (const p of popups(S)) await p.close().catch(() => {});
    await sleep(800); for (const pid of [chart, dom, tape]) await closePanel(page, pid);
    S.exp.forget(S.primary);
    return pass(ok, { name, stop: { command: stopCmd, code: stop.code }, start: start ? { command: S.a.startCommand } : 'started by the PM', replay: { savedGroup: oldGroup, reopenedGroup: re.group, clockBefore: new Date(clockBefore / 1000).toISOString(), clockAfter: clockAfter && new Date(clockAfter / 1000).toISOString() },
      panels: { saved: Object.keys(saved.states).length, sameIdsKinds: sameIds, sameInstruments: sameKeys, ...(sameKeys ? {} : { savedKeys, loadedKeys }) }, popout: { before: popBefore, after: popAfter }, chartDrawn, rule: 'DEFINITIONS P3' });
  });
}, { order: 99 }));

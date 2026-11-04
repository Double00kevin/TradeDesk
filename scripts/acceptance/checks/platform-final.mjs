// Acceptance suite `platform-final` (batch feat/platform-final; docs/DEFINITIONS.md#platform-final):
//   node scripts/acceptance/run.mjs --suite platform-final [--url …] [--day 2026-10-12] [--store <live-store>] [--desk-runtime <runtime>]
//        [--headless] [--executable <chromium>] [--out <folder>] [--only PL-BACKUP,…] [--perturb <id>|all] [--keep-backup]
//
//   PL-PROVENANCE  the desk builds the day's provenance manifest (Replay panel → Provenance; hub request provenance-build);
//                  every recording file's path, bytes and SHA-256, records, GAP count and the missing hours = the harness's own
//                  reading of the files; the lineage view in the Replay panel names that manifest version and its file count.
//   PL-BACKUP      `scripts/desk/backup.mjs backup` of the desk's runtime into a temporary folder: the manifest's files = the
//                  harness's own listing of the desk-state set (DEFINITIONS P1) with equal SHA-256; no credential, log, process
//                  or cache file; the backup's scratch-restore verification n of n; a restore into a new scratch runtime gives
//                  equal hashes; a restore against the running desk is refused. The desk's own runtime is only read.
//   PL-EMCAL       the hub's expected-move calibration report (em-calibration) vs the harness's own planning of observations from
//                  the capture file names, its own expected move (OPTIONS §3–5, §13) and z for kept observations, and the
//                  sufficiency rule (insufficient sessions until 20 daily pairs / 10 sessions + 100 windows).
// Expected values come from the files and the documents only: nothing here imports server/ or src/ code (backup.mjs is the
// desk's command under test, run as a separate process). Container / fixture results are never acceptance.
import { recordingKey } from '../../../server/desk/recorder.mjs';
import { readdir, readFile, rm, mkdtemp, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { launch, openDesk, request, runFolder, waitFor } from '../lib/browser.mjs';
import { segmentOrder, decodeSegment } from '../lib/recording.mjs';
import { zoneParts, zoneTime } from '../lib/expect.mjs';
import { ROWS, CHECKS } from '../matrix.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const NY = 'America/New_York', DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const rowsOf = id => ROWS.filter(r => r[3].includes(id)).map(r => r[0]);

// ---- independent helpers (from the documents) ---------------------------------------------------------------------------------
async function sha256(file) { const h = createHash('sha256'); let n = 0; for await (const c of createReadStream(file)) { h.update(c); n += c.length; } return { sha256: h.digest('hex'), bytes: n }; }
async function filesUnder(root, rel = '') {
  const out = []; let ents; try { ents = await readdir(join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) { for (const f of await filesUnder(root, r)) out.push(f); } else if (e.isFile()) out.push(r); }
  return out;
}
/** DEFINITIONS P1 desk-state set, written here from the definition's text (not from backup.mjs). */
export async function deskStateSet(runtime) {
  const named = ['settings', 'replays', 'journal', 'alerts', 'patterns', 'browser-state', 'em-calibration'];
  const top = (await readdir(join(runtime, 'desk'), { withFileTypes: true }).catch(() => [])).filter(e => e.isFile()).map(e => e.name)
    .filter(n => n === 'alerts-log.ndjson' || (n.endsWith('.json') && named.some(b => n === b + '.json' || (n.startsWith(b + '.') && !/\.tmp$/.test(n))))).map(n => 'desk/' + n);
  const dirs = ['desk/workspaces', 'desk/journal-imports', 'desk/journal-media', 'desk/provenance', 'tools', 'tool-store', 'tool-backups'];
  const inner = (await Promise.all(dirs.map(d => filesUnder(runtime, d)))).flat().filter(p => !/\.(tmp|part)$/i.test(p) && !p.includes('/.uploads/'));
  return [...top, ...inner].sort();
}
const NEVER = [/(^|\/)control\.token$/, /^desk\/bin\//, /\.log$/, /\.pid$/, /^desk\/supervisor\./, /^desk\/shutdown-result\.json$/, /^desk\/verified-reads\.json$/, /^desk\/replay-checkpoints\//, /^live-store/, /^options-chains\//];

/** Independent day reading for PL-PROVENANCE: every segment's bytes / SHA-256 / records, GAPs and missing hours per instrument. */
export async function dayFiles(store, day) {
  const files = [], instruments = [];
  for (const source of (await readdir(join(store, day)).catch(() => [])).sort()) for (const inst of (await readdir(join(store, day, source)).catch(() => [])).sort()) {
    const segs = segmentOrder(await readdir(join(store, day, source, inst)).catch(() => [])); if (!segs.length) continue;
    let gaps = 0;
    for (const s of segs) {
      const path = day + '/' + source + '/' + inst + '/' + s.name, buf = await readFile(join(store, day, source, inst, s.name));
      let records = 0;
      const d = await decodeSegment(buf, line => { let r; try { r = JSON.parse(line); } catch { return; } if (Array.isArray(r) && typeof r[0] === 'number' && typeof r[1] === 'string') { records++; if (r[1] === 'GAP') gaps++; } });
      files.push({ path, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), records, complete: d.complete });
    }
    const hours = [...new Set(segs.map(s => s.hour))].sort((a, b) => a - b), missing = [];
    for (let h = hours[0]; h <= hours.at(-1); h++) if (!hours.includes(h)) missing.push(h);
    instruments.push({ source, folder: inst, hours, missingHours: missing, gaps });
  }
  return { files, instruments };
}

/** OPTIONS §3–5 and §13, written here: the desk's expected move of one capture (default selection), or { reason }. */
export function expectedMoveOf(cap, horizon) {
  const S = cap.spot, asOf = cap.capturedAt, std = cap.standardMultiplier ?? 100;
  if (!(S > 0)) return { reason: 'no spot' };
  const rows = cap.rows.map(r => Object.fromEntries(cap.fields.map((f, i) => [f, r[i]])));
  const p = zoneParts(asOf * 1000, NY), today = p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0');
  const noon = zoneTime({ y: p.y, m: p.m, d: p.d, h: 12 }, NY) / 1000, lp = zoneParts((noon + 45 * 86400e3) * 1000, NY);
  const lastDate = lp.y + '-' + String(lp.m).padStart(2, '0') + '-' + String(lp.d).padStart(2, '0');
  const expiryMs = (date, st) => { const [y, m, d] = date.split('-').map(Number); return zoneTime({ y, m, d, h: st === 'A' ? 9 : 16, mi: st === 'A' ? 30 : 0 }, NY) / 1000; };
  const live = rows.filter(c => (c.putCall === 'CALL' || c.putCall === 'PUT') && c.strike > 0 && DAY_RE.test(c.expiration || '') && asOf < expiryMs(c.expiration, c.settlement === 'A' ? 'A' : 'P')
    && c.expiration <= lastDate && !c.nonStandard && c.multiplier === std);
  const chosen = [...new Set(live.map(c => c.expiration))].sort().slice(0, 2), picked = [];
  for (const e of chosen) {
    const list = live.filter(c => c.expiration === e), keep = new Set([...new Set(list.map(c => c.strike))].sort((a, b) => Math.abs(a - S) - Math.abs(b - S) || a - b).slice(0, 40));
    for (const c of list) if (keep.has(c.strike)) picked.push({ ...c, T: (expiryMs(e, c.settlement === 'A' ? 'A' : 'P') - asOf) / (365 * 86400e3) });
  }
  const withIv = picked.filter(c => c.iv > 0 && c.T > 0), minT = horizon === 'day' ? 1 / 365 : 30 / 525600;
  const exps = [...new Set(withIv.map(c => c.expiration))].sort().filter(e => withIv.find(c => c.expiration === e).T >= minT);
  if (!exps.length) return { reason: 'no expiry with IV' };
  const list = withIv.filter(c => c.expiration === exps[0]), k = [...new Set(list.map(c => c.strike))].sort((a, b) => Math.abs(a - S) - Math.abs(b - S) || a - b)[0];
  const atm = list.filter(c => c.strike === k), iv = atm.reduce((a, c) => a + c.iv, 0) / atm.length;
  return { move: S * iv * Math.sqrt(horizon === 'day' ? 1 / 252 : 30 / 390 / 252), iv, expiry: exps[0], strike: k };
}
/** DEFINITIONS P3 planning, written here from the capture file names: ids `key|horizon|startMs`. */
export function planned(key, dates, nowMs) {
  const at = (d, h, mi) => { const [y, m, dd] = d.split('-').map(Number); return zoneTime({ y, m, d: dd, h, mi }, NY) / 1000; };
  const days = Object.keys(dates).filter(d => dates[d].length).sort(), out = [];
  const close = d => dates[d].filter(t => t >= at(d, 15, 45) && t <= at(d, 16, 0)).pop();
  for (let i = 0; i + 1 < days.length; i++) {
    const d1 = days[i], d2 = days[i + 1]; if (nowMs < at(d2, 16, 5)) continue;
    const a = close(d1), b = close(d2); if (a == null || b == null) continue;
    let between = 0; for (let t = Date.parse(d1 + 'T12:00:00Z') + 86400e3; t < Date.parse(d2 + 'T12:00:00Z'); t += 86400e3) { const w = new Date(t).getUTCDay(); if (w && w !== 6) between++; }
    if (!between) out.push({ id: key + '|day|' + a, horizon: 'day', date: d1, a, b });
  }
  for (const d of days) for (let m = 570; m <= 930; m += 30) {
    const w = at(d, Math.floor(m / 60), m % 60), a = dates[d].find(t => t >= w && t <= w + 120e3), b = dates[d].find(t => t >= w + 1800e3 && t <= w + 1920e3);
    if (a != null && b != null) out.push({ id: key + '|m30|' + a, horizon: 'm30', date: d, a, b });
  }
  return out;
}
const nyDay = ms => { const p = zoneParts(ms * 1000, NY); return p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); };

// ---- the run --------------------------------------------------------------------------------------------------------------------
export async function runPlatformFinal(a) {
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  if (a.perturb && label === 'desk') throw Error('--perturb is a harness self-test; never on a desk run');
  const url = a.url || 'http://127.0.0.1:8740', day = a.day || '2026-10-12';
  const store = resolve(a.store || join(repo, 'runtime', 'live-store')), deskRuntime = resolve(a.deskRuntime || dirname(store));
  const { dir } = await runFolder(repo, 'platform-final', a.out ? resolve(a.out) : null);
  const only = a.only ? new Set(String(a.only).split(',')) : null, perturbed = id => a.perturb === 'all' || String(a.perturb || '').split(',').includes(id);
  const report = { kind: 'acceptance-platform-final', label, acceptance: label === 'desk', note: label === 'desk' ? 'Run on Kevin\'s desk' : 'OFFLINE HARNESS CHECK — NOT ACCEPTANCE (container / synthetic data)',
    startedAt: new Date().toISOString(), url, day, store, deskRuntime, checks: [], errors: [], ...(a.perturb ? { perturbed: a.perturb } : {}) };
  const push = (id, status, detail) => { report.checks.push({ id, rows: rowsOf(id), status, ...detail }); console.log('[platform-final] ' + id + ' ' + status); };
  const run = async (id, fn) => { if (only && !only.has(id)) return; console.log('[platform-final] ' + id + ' …'); const t0 = Date.now(); try { const r = await fn(); push(id, r.status, { ...r.detail, ms: Date.now() - t0 }); } catch (e) { push(id, 'FAIL', { error: String(e.stack || e).slice(0, 2000), ms: Date.now() - t0 }); } };
  const context = await launch({ channel: a.channel || null, executable: a.executable || null, headless: Boolean(a.headless), profileDir: join(dir, 'profile') });
  try {
    const page = await openDesk(context, url);
    await run('PL-PROVENANCE', () => provenanceCheck(page, { store, deskRuntime, day, perturb: perturbed('PL-PROVENANCE') }));
    await run('PL-BACKUP', () => backupCheck({ deskRuntime, url, perturb: perturbed('PL-BACKUP'), keep: Boolean(a.keepBackup) }));
    await run('PL-EMCAL', () => calibrationCheck(page, { deskRuntime, perturb: perturbed('PL-EMCAL') }));
    report.deskErrors = page.deskErrors.slice(0, 50);
  } catch (e) { report.errors.push(String(e.stack || e)); console.error(e); }
  finally { await context.close().catch(() => {}); await rm(join(dir, 'profile'), { recursive: true, force: true }).catch(() => {}); }
  report.finishedAt = new Date().toISOString();
  report.matrix = ROWS.filter(r => r[3].some(c => CHECKS[c]?.script === 'platform-final')).map(([row, , , ids, manual]) => {
    const mine = ids.filter(c => CHECKS[c]?.script === 'platform-final'), res = report.checks.filter(c => mine.includes(c.id));
    return { row, automated: res.length ? (res.every(c => c.status === 'PASS') ? 'PASS' : res.some(c => c.status === 'FAIL') ? 'FAIL' : 'SKIP') : '—', manual };
  });
  const md = ['# Acceptance run — platform-final — ' + label, '', '**' + report.note + '**', '', '- Desk: ' + url + ' · recording day ' + day + ' · runtime ' + deskRuntime, ...(report.perturbed ? ['- **Self-test: expected value of ' + report.perturbed + ' perturbed (it must FAIL)**'] : []),
    '', '| Check | Status | PROJECT rows | Detail |', '|---|---|---|---|', ...report.checks.map(({ id, status, rows, ...d }) => '| ' + id + ' | **' + status + '** | ' + rows.join(', ') + ' | ' + JSON.stringify(d).replace(/\|/g, '/').slice(0, 900) + ' |'),
    '', '| Row | Automated | Manual step (pending) |', '|---|---|---|', ...report.matrix.map(m => '| ' + m.row + ' | ' + m.automated + ' | ' + m.manual + ' |'), ...(report.errors.length ? ['', '```', ...report.errors, '```'] : [])];
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2)); await writeFile(join(dir, 'report.md'), md.join('\n') + '\n');
  const counts = report.checks.reduce((c, x) => (c[x.status] = (c[x.status] || 0) + 1, c), {});
  console.log('[platform-final] ' + JSON.stringify(counts) + ' → ' + join(dir, 'report.md'));
  process.exitCode = report.errors.length || counts.FAIL ? 1 : 0;
  return report;
}

async function provenanceCheck(page, { store, deskRuntime, day, perturb }) {
  const exp = await dayFiles(store, day);
  if (!exp.files.length) return { status: 'SKIP', detail: { note: 'no recording for ' + day + ' under ' + store } };
  const built = await request(page, 'provenance-build', { day }, 3600_000);
  const m = JSON.parse(await readFile(join(deskRuntime, 'desk', 'provenance', 'manifests', day + '.v' + built.version + '.json'), 'utf8'));
  const problems = [], want = new Map(exp.files.map(f => [f.path, f]));
  if (perturb) want.get(exp.files[0].path).sha256 = '0'.repeat(64);
  for (const f of m.files) {
    const w = want.get(f.path); if (!w) { problems.push('manifest names a file not in the recording: ' + f.path); continue; }
    if (f.bytes !== w.bytes || f.sha256 !== w.sha256) problems.push(f.path + ': bytes/sha256 ' + f.bytes + '/' + f.sha256.slice(0, 12) + ' ≠ ' + w.bytes + '/' + w.sha256.slice(0, 12));
    if (w.complete && f.records !== w.records) problems.push(f.path + ': records ' + f.records + ' ≠ ' + w.records);
  }
  for (const p of want.keys()) if (!m.files.some(f => f.path === p)) problems.push('recording file missing from the manifest: ' + p);
  for (const i of exp.instruments) {
    const g = m.instruments.find(x => x.source === i.source && x.instrument === recordingKey(i.folder));
    if (!g) { problems.push('instrument missing: ' + i.source + ' ' + i.folder); continue; }
    if (JSON.stringify(g.missingHours) !== JSON.stringify(i.missingHours)) problems.push(i.folder + ' missing hours ' + JSON.stringify(g.missingHours) + ' ≠ ' + JSON.stringify(i.missingHours));
    if (g.gaps !== i.gaps) problems.push(i.folder + ' GAP ' + g.gaps + ' ≠ ' + i.gaps);
  }
  // The lineage view: Replay panel → Provenance (the desk's own control), the day's line names the version and file count.
  const pid = await page.evaluate(() => window.tradedesk.workspace.add('replay', {}));
  let viewText = '';
  try {
    const P = page.locator('[data-panel-id="' + pid + '"]');
    await P.locator('button', { hasText: /^Provenance$/ }).click();
    viewText = await waitFor(async () => { const t = await page.locator('.modal-shade').last().innerText().catch(() => ''); return t.includes(day + ' — manifest v') ? t : null; }, { timeoutMs: 60_000, what: 'provenance view for ' + day });
    const line = viewText.split('\n').find(l => l.startsWith(day + ' — '));
    if (!line.includes('manifest v' + built.version) || !line.includes(exp.files.length + ' files')) problems.push('lineage view line "' + line + '" does not name v' + built.version + ' / ' + exp.files.length + ' files');
  } finally { await page.keyboard.press('Escape').catch(() => {}); await page.evaluate(id => { const ws = window.tradedesk.workspace; const p = ws.api.getPanel(id); if (p) ws.api.removePanel(p); }, pid).catch(() => {}); }
  return { status: problems.length ? 'FAIL' : 'PASS', detail: { version: built.version, written: built.written, files: exp.files.length, instruments: exp.instruments.length, missingHours: exp.instruments.filter(i => i.missingHours.length).map(i => i.folder + ':' + i.missingHours.join(',')), gaps: exp.instruments.reduce((s, i) => s + i.gaps, 0), problems: problems.slice(0, 20) } };
}

async function backupCheck({ deskRuntime, url, perturb, keep }) {
  const node = process.execPath, script = join(repo, 'scripts', 'desk', 'backup.mjs'), sh = promisify(execFile);
  const exec = (...args) => sh(node, [script, ...args], { cwd: repo, maxBuffer: 64 << 20 }).then(r => ({ code: 0, out: r.stdout + r.stderr }), e => ({ code: e.code, out: (e.stdout || '') + (e.stderr || '') }));
  const target = await mkdtemp(join(tmpdir(), 'td-acc-backup-')), scratch = await mkdtemp(join(tmpdir(), 'td-acc-restore-')), problems = [];
  try {
    const startedMs = Date.now(), listed = await deskStateSet(deskRuntime);
    const b = await exec('backup', target, '--runtime', deskRuntime);
    if (b.code !== 0) problems.push('backup exit ' + b.code + ': ' + b.out.slice(0, 400));
    const bdir = join(target, (await readdir(target))[0] || 'none');
    const m = JSON.parse(await readFile(join(bdir, 'manifest.json'), 'utf8')), v = JSON.parse(await readFile(join(bdir, 'verify.json'), 'utf8'));
    const got = new Map(m.files.map(f => [f.path, f])), changedSince = [];
    if (perturb) listed.push('desk/settings.perturbed.json');
    for (const p of listed) {
      const f = got.get(p), st = await stat(join(deskRuntime, ...p.split('/'))).catch(() => null);
      if (st && st.mtimeMs >= startedMs - 2000) { changedSince.push(p); continue; } // written by the running desk during the check
      if (!f) { problems.push('desk-state file not in the backup: ' + p); continue; }
      const h = await sha256(join(deskRuntime, ...p.split('/'))); if (h.sha256 !== f.sha256 || h.bytes !== f.bytes) problems.push(p + ': SHA-256 differs from the runtime file');
    }
    for (const p of got.keys()) { if (!listed.includes(p) && !changedSince.includes(p)) problems.push('backup holds a file outside the desk-state set: ' + p); if (NEVER.some(r => r.test(p))) problems.push('backup holds a never-included file: ' + p); }
    if (!v.ok || v.equal !== m.files.length || v.restored !== m.files.length) problems.push('scratch-restore verification ' + v.equal + ' of ' + v.restored + ' (files ' + m.files.length + ')');
    // Restore into a new scratch runtime (port 1: nothing listens) → every hash equal to the manifest, by the harness's own hashing.
    const r = await exec('restore', bdir, '--runtime', scratch, '--port', '1');
    if (r.code !== 0) problems.push('restore exit ' + r.code + ': ' + r.out.slice(0, 400));
    let equal = 0; for (const f of m.files) { const h = await sha256(join(scratch, ...f.path.split('/'))).catch(() => null); if (h && h.sha256 === f.sha256) equal++; else problems.push('restored ' + f.path + ' differs'); }
    // Against the running desk: refused (its runtime is a further scratch folder, so nothing could be touched either way).
    const port = new URL(url).port || '80', other = await mkdtemp(join(tmpdir(), 'td-acc-refuse-'));
    const refused = await exec('restore', bdir, '--runtime', other, '--port', port);
    if (refused.code === 0 || !/desk is running/.test(refused.out)) problems.push('restore while the desk runs was not refused: ' + refused.out.slice(0, 200));
    if ((await readdir(other)).length) problems.push('the refused restore wrote into its runtime');
    await rm(other, { recursive: true, force: true });
    return { status: problems.length ? 'FAIL' : 'PASS', detail: { files: m.files.length, bytes: m.totals.bytes, verify: v.text, restoredEqual: equal, changedDuringCheck: changedSince, backup: keep ? bdir : '(deleted after the check)', problems: problems.slice(0, 20) } };
  } finally {
    if (!keep) await rm(target, { recursive: true, force: true }).catch(() => {});
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

async function calibrationCheck(page, { deskRuntime, perturb }) {
  const root = join(deskRuntime, 'options-chains'), keys = (await readdir(root).catch(() => [])).sort();
  const hub = (await request(page, 'em-calibration', {}, 3600_000)).report, nowMs = Date.now(), problems = [];
  const ledger = JSON.parse(await readFile(join(deskRuntime, 'desk', 'em-calibration.json'), 'utf8').catch(() => '{"observations":{}}')).observations || {};
  let plannedN = 0, recomputed = 0;
  for (const key of keys) {
    const dates = {};
    for (const d of (await readdir(join(root, key)).catch(() => [])).filter(d => DAY_RE.test(d))) dates[d] = (await readdir(join(root, key, d))).map(f => /^(\d+)\.json\.gz$/.exec(f)?.[1]).filter(Boolean).map(Number).sort((x, y) => x - y);
    const plan = planned(key, dates, nowMs); plannedN += plan.length;
    for (const p of plan) if (!ledger[p.id]) problems.push('observation not kept: ' + p.id);
    // Up to 4 kept observations per key and horizon recomputed from their captures.
    for (const hz of ['day', 'm30']) for (const p of plan.filter(x => x.horizon === hz).slice(-4)) {
      const o = ledger[p.id]; if (!o) continue;
      const load = t => JSON.parse(gunzipSync(readFileSync(join(root, key, nyDay(t), t + '.json.gz'))));
      let A, B; try { A = load(p.a); B = load(p.b); } catch { continue; }
      const e = expectedMoveOf(A, hz); recomputed++;
      if (e.reason) { if (!o.skip) problems.push(p.id + ': kept z ' + o.z + ' but the expected move is unavailable (' + e.reason + ')'); continue; }
      const z = Math.abs(B.spot - A.spot) / e.move * (perturb ? 1.01 : 1);
      if (o.skip || Math.abs(o.z - z) > 1e-9 * Math.max(1, z)) problems.push(p.id + ': z ' + o.z + ' ≠ ' + z);
    }
  }
  // The sufficiency rule and the coverage counts, from the kept observations.
  const groups = new Map(); for (const o of Object.values(ledger)) { const g = o.key + '|' + o.horizon; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(o); }
  for (const [g, list] of groups) {
    const [key, horizon] = [g.slice(0, g.lastIndexOf('|')), g.slice(g.lastIndexOf('|') + 1)], used = list.filter(o => Number.isFinite(o.z)), sessions = new Set(used.map(o => o.date)).size;
    const enough = horizon === 'day' ? used.length >= 20 : used.length >= 100 && sessions >= 10, row = hub.rows.find(r => r.key === key && r.horizon === horizon);
    if (!row) { problems.push('report has no row for ' + g); continue; }
    if ((row.status === 'ok') !== enough) problems.push(g + ': status ' + row.status + ' with ' + used.length + ' observations / ' + sessions + ' sessions');
    if (!enough && !/insufficient sessions/.test(row.text)) problems.push(g + ': text "' + row.text + '" does not say insufficient sessions');
    if (enough) for (const k of [1, 2]) { const hits = used.filter(o => o.z <= k + 1e-12).length, c = row.coverage.find(x => x.k === k); if (c.hits !== hits) problems.push(g + ' within ' + k + 'σ ' + c.hits + ' ≠ ' + hits); }
  }
  if (!keys.length && hub.rows.length) problems.push('report rows without any capture');
  const statuses = hub.rows.map(r => r.key + ' ' + r.horizon + ': ' + r.text);
  return { status: problems.length ? 'FAIL' : 'PASS', detail: { captureKeys: keys.length, planned: plannedN, kept: Object.keys(ledger).length, recomputed, statuses: statuses.length ? statuses : ['insufficient sessions: no chain captures stored'], problems: problems.slice(0, 20) } };
}

// Expected-move calibration ledger and report (F14.05 / E26; docs/DEFINITIONS.md#em-calibration, P3).
// Reads only TradeDesk's own stored chain captures (runtime/options-chains, gex.mjs ChainStore layout); keeps every
// observation in runtime/desk/em-calibration.json so that capture retention does not shrink the report. Never fetches.

import { readdir, readFile, writeFile, rename, mkdir, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { unpackChain, anchorChain } from '../../src/core/gex.mjs';
import { EM_CALIBRATION_VERSION, planObservations, observe, calibrationReport } from '../../src/core/em-calibration.mjs';

const gunzipAsync = promisify(gunzip), SAFE = /^[A-Za-z0-9$._~-]{1,40}$/;
export const ledgerPath = runtime => join(runtime, 'desk', 'em-calibration.json');

async function loadLedger(runtime) {
  const path = ledgerPath(runtime);
  let saved; try { saved = JSON.parse(await readFile(path, 'utf8')); } catch (e) { return { version: EM_CALIBRATION_VERSION, observations: {} }; }
  if (saved?.version !== EM_CALIBRATION_VERSION) { // a new definition version starts a new ledger; the old one is kept
    await copyFile(path, join(runtime, 'desk', 'em-calibration.v' + (saved?.version ?? 'unknown') + '.json')).catch(() => {});
    return { version: EM_CALIBRATION_VERSION, observations: {} };
  }
  return { version: EM_CALIBRATION_VERSION, observations: saved.observations && typeof saved.observations === 'object' ? saved.observations : {} };
}
async function saveLedger(runtime, ledger) {
  const path = ledgerPath(runtime), temp = path + '.' + randomUUID() + '.tmp';
  await mkdir(join(runtime, 'desk'), { recursive: true });
  await writeFile(temp, JSON.stringify({ version: ledger.version, savedAt: new Date().toISOString(), observations: ledger.observations })); await rename(temp, path);
}
async function captureTimes(root, key) {
  const dates = {};
  for (const d of (await readdir(join(root, key)).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort())
    dates[d] = (await readdir(join(root, key, d)).catch(() => [])).map(f => /^(\d+)\.json\.gz$/.exec(f)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
  return dates;
}
async function loadCapture(root, key, date, t) { return anchorChain(unpackChain(JSON.parse(String(await gunzipAsync(await readFile(join(root, key, date, t + '.json.gz'))))))); }
const NY_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const nyDate = ms => NY_DATE.format(new Date(ms));

/**
 * Update the ledger from the stored captures and return the report. `turn` (async) is awaited between capture reads (the
 * hub passes an idle turn so a report never competes with replay work). Returns { ...report, captureKeys, added, unreadable }.
 */
export async function emCalibration(runtime, { now = Date.now(), turn = null, save = true } = {}) {
  const root = join(runtime, 'options-chains'), ledger = await loadLedger(runtime);
  const keys = (await readdir(root).catch(() => [])).filter(k => SAFE.test(k)).sort();
  let added = 0, unreadable = 0, notConsecutive = 0;
  for (const key of keys) {
    const { planned, skipped } = planObservations(key, await captureTimes(root, key), { now });
    notConsecutive += skipped.notConsecutive;
    for (const p of planned) {
      if (ledger.observations[p.id]) continue; // kept: not recomputed
      if (turn) await turn();
      let a, b; try { a = await loadCapture(root, key, nyDate(p.startMs), p.startMs); b = await loadCapture(root, key, nyDate(p.endMs), p.endMs); }
      catch { unreadable++; continue; } // retried next time (it may be a capture still being written)
      ledger.observations[p.id] = observe(p, a, b); added++;
    }
  }
  if (added && save) await saveLedger(runtime, ledger);
  const report = calibrationReport(Object.values(ledger.observations), { asOf: now });
  return { ...report, captureKeys: keys, added, unreadable, skippedNotConsecutive: notConsecutive, ledger: ledgerPath(runtime) };
}

/** Plain text of a report (CLI and logs). */
export function calibrationText(r) {
  const pct = x => (x * 100).toFixed(1) + ' %';
  const lines = ['Expected-move calibration (TradeDesk definition P3, version ' + r.version + ') — ' + r.note];
  if (!r.rows.length) lines.push(r.captureKeys.length ? '  insufficient sessions: no observation yet (' + r.captureKeys.length + ' capture keys)' : '  insufficient sessions: no chain captures stored yet');
  for (const x of r.rows) {
    lines.push('  ' + x.key + ' ' + x.label + ': ' + x.text + (Object.keys(x.skipped).length ? ' · skipped ' + Object.entries(x.skipped).map(([k, v]) => v + ' ' + k).join(', ') : ''));
    if (x.status === 'ok') {
      for (const c of x.coverage) lines.push('    within ' + c.k + 'σ: ' + c.hits + '/' + x.observations + ' = ' + pct(c.share) + ' (95 % ' + pct(c.interval.low) + '–' + pct(c.interval.high) + '; normal ' + pct(c.normal) + ')');
      lines.push('    scale ratio √mean z² ' + x.scaleRatio.toFixed(3) + ' · median z ' + x.medianZ.toFixed(3));
    }
  }
  if (r.skippedNotConsecutive) lines.push('  daily pairs skipped across a missing weekday or holiday: ' + r.skippedNotConsecutive);
  if (r.unreadable) lines.push('  unreadable captures (retried next time): ' + r.unreadable);
  return lines.join('\n');
}

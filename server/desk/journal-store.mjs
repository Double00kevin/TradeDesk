// Saved trade journal (runtime/desk/journal.json): read and save with three guarantees —
//  * saves to the same file run one at a time (a second import waits for the first), so a
//    concurrent import can never overwrite another's fills;
//  * each write goes to its own uniquely named temporary file, then is renamed into place;
//  * a missing journal is the normal first-import case; any other read or parse problem
//    rejects the save and leaves the existing file untouched (fail closed).
//
// Analysis records (pattern backtest results sent from the Pattern Builder) are kept in the same
// file under `analysis`, apart from executions: they are labelled "analysis — no fills", hold
// forward-return measurements only, and never enter round trips, P&L or journal statistics.

import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mergeExecutions } from '../../src/core/executions.mjs';

const locks = new Map(); // journal path → tail of its save queue

export const journalPath = runtime => join(runtime, 'desk', 'journal.json');

/** Saved journal, or null when none exists yet. Throws when the file exists but cannot be used. */
export async function readJournal(runtime) {
  let text;
  try { text = await readFile(journalPath(runtime), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw Error('The saved journal could not be read (' + (e.code || e.message) + '); nothing was changed'); }
  let data;
  try { data = JSON.parse(text); } catch { throw Error('The saved journal file is damaged (not valid JSON); nothing was changed'); }
  if (!data || !Array.isArray(data.executions) || (data.analysis !== undefined && !Array.isArray(data.analysis))) throw Error('The saved journal file has an unexpected format; nothing was changed');
  return data;
}

/** Normalise one execution from a client; commission null = not reported (never 0). */
export function cleanExecution(e) {
  return { time: Number(e.time), symbol: String(e.symbol).slice(0, 32), side: e.side > 0 ? 1 : -1, qty: Number(e.qty), price: Number(e.price),
    commission: e.commission == null || !Number.isFinite(Number(e.commission)) ? null : Number(e.commission), account: e.account ? String(e.account).slice(0, 64) : undefined };
}

/**
 * Merge (default) or replace the saved journal with `executions`. Resolves to
 * { count, added, duplicates } only after the new file is in place.
 */
export function saveJournal(runtime, { executions, file = '', mode = 'merge' }) {
  const path = journalPath(runtime);
  const run = async () => {
    const clean = executions.map(cleanExecution).filter(e => Number.isFinite(e.time) && e.qty > 0 && Number.isFinite(e.price));
    await mkdir(join(runtime, 'desk'), { recursive: true });
    const saved = await readJournal(runtime) ?? { executions: [], imports: [] }; // throws → nothing written
    const replace = mode === 'replace', name = String(file || '').slice(0, 200), now = Date.now();
    const result = replace ? { executions: clean.slice().sort((a, b) => a.time - b.time), added: clean.length, duplicates: 0 } : mergeExecutions(saved.executions, clean);
    const imports = [...(replace ? [] : saved.imports || []), { file: name, importedAt: now, mode: replace ? 'replace' : 'merge', rows: clean.length, added: result.added, duplicates: result.duplicates }].slice(-500);
    const temp = path + '.' + process.pid + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({ version: 2, file: name, importedAt: now, imports, executions: result.executions, analysis: saved.analysis || [] }));
      await rename(temp, path);
    } catch (e) { await rm(temp, { force: true }).catch(() => {}); throw e; }
    return { count: result.executions.length, added: result.added, duplicates: result.duplicates };
  };
  return queued(path, run);
}

/** Run `fn` after every earlier change to the same journal file (whether it succeeded or not). */
function queued(path, fn) {
  const previous = locks.get(path) || Promise.resolve();
  const current = previous.then(fn, fn);
  const tail = current.catch(() => {});
  locks.set(path, tail);
  tail.then(() => { if (locks.get(path) === tail) locks.delete(path); });
  return current;
}

async function writeJournalFile(runtime, data) {
  const path = journalPath(runtime), temp = path + '.' + process.pid + '.' + randomUUID() + '.tmp';
  await mkdir(join(runtime, 'desk'), { recursive: true });
  try { await writeFile(temp, JSON.stringify(data)); await rename(temp, path); }
  catch (e) { await rm(temp, { force: true }).catch(() => {}); throw e; }
}

export const MAX_ANALYSIS = 200, MAX_ANALYSIS_HITS = 5000;
const finite = (v, name) => { const n = Number(v); if (!Number.isFinite(n)) throw Error('Analysis record: ' + name + ' must be a number'); return n; };
const summary = (x, name) => x == null ? null : { hits: finite(x.hits, name + '.hits'), winRate: finite(x.winRate, name + '.winRate'), avgTicks: finite(x.avgTicks, name + '.avgTicks'), totalTicks: finite(x.totalTicks, name + '.totalTicks') };
/** Validate an analysis record from a client (throws with the reason). Ticks, not money; no fills. */
export function cleanAnalysis(r, now = Date.now()) {
  if (!r || typeof r !== 'object') throw Error('Analysis record: missing');
  if (!Array.isArray(r.hits) || r.hits.length > MAX_ANALYSIS_HITS) throw Error('Analysis record: 0–' + MAX_ANALYSIS_HITS + ' hits');
  const text = (v, n) => String(v ?? '').slice(0, n);
  if (!/^(rithmic|sim|schwab|replay-\d+)\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/.test(String(r.market))) throw Error('Analysis record: unknown market');
  return {
    id: 'an' + randomUUID().replace(/-/g, '').slice(0, 16), kind: 'analysis', label: 'analysis — no fills', createdAt: now,
    rule: { id: r.rule?.id ? text(r.rule.id, 40) : null, name: text(r.rule?.name, 80) || 'Unsaved rule', revision: r.rule?.revision == null ? null : finite(r.rule.revision, 'rule.revision'), reads: text(r.rule?.reads, 2000) },
    market: String(r.market), symbol: text(r.symbol, 32), bars: text(r.bars, 16), direction: r.direction < 0 ? -1 : 1, horizon: finite(r.horizon, 'horizon'),
    splitUs: r.splitUs == null ? null : finite(r.splitUs, 'splitUs'), tickSize: finite(r.tickSize, 'tickSize'), pointValue: r.pointValue == null ? null : finite(r.pointValue, 'pointValue'), currency: r.currency ? text(r.currency, 8) : null,
    results: { all: summary(r.results?.all, 'all'), inSample: summary(r.results?.inSample, 'inSample'), outOfSample: summary(r.results?.outOfSample, 'outOfSample') },
    flags: (Array.isArray(r.flags) ? r.flags : []).slice(0, 20).map(f => text(f, 400)),
    replayPosition: r.replayPosition == null ? null : { lines: finite(r.replayPosition.lines, 'replayPosition.lines'), clockUs: finite(r.replayPosition.clockUs, 'replayPosition.clockUs') }, // replay runs: where the inputs were read
    hits: r.hits.map((h, i) => ({ time: finite(h.time, 'hits[' + i + '].time'), entryTick: finite(h.entryTick, 'hits[' + i + '].entryTick'), exitTick: finite(h.exitTick, 'hits[' + i + '].exitTick'), ticks: finite(h.ticks, 'hits[' + i + '].ticks'), sample: ['all', 'in', 'out'].includes(h.sample) ? h.sample : 'all' })),
  };
}
/** Add an analysis record to the journal (kept apart from executions). Resolves to the saved record. */
export function saveAnalysis(runtime, record) {
  const clean = cleanAnalysis(record);
  return queued(journalPath(runtime), async () => {
    const saved = await readJournal(runtime) ?? { version: 2, file: '', importedAt: null, imports: [], executions: [] }; // throws → nothing written
    const analysis = [...(saved.analysis || []), clean];
    if (analysis.length > MAX_ANALYSIS) throw Error('At most ' + MAX_ANALYSIS + ' analysis records: delete some first');
    await writeJournalFile(runtime, { ...saved, version: 2, analysis });
    return clean;
  });
}
/** Remove one analysis record. */
export function removeAnalysis(runtime, id) {
  return queued(journalPath(runtime), async () => {
    const saved = await readJournal(runtime); if (!saved) throw Error('No journal yet');
    const analysis = (saved.analysis || []).filter(a => a.id !== id);
    if (analysis.length === (saved.analysis || []).length) throw Error('Unknown analysis record');
    await writeJournalFile(runtime, { ...saved, analysis });
  });
}

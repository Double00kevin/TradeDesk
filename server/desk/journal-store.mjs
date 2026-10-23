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
//
// Step 9a (October 21; rules in docs/JOURNAL.md): fills carry a journal id, the platform's fill/order ids and their
// original row (file line + text, never edited); each import records the original file's SHA-256 and the file itself is
// archived write-once under runtime/desk/journal-imports/; corrections supersede (never edit) earlier rows; trade
// reviews (tags, notes, screenshots under runtime/desk/journal-media/), settings (matching method, instrument table,
// user FX rates, marks) and user-confirmed deletion. Everything stays on this PC: nothing here sends data anywhere.
//
// Step 9b (F16.04; docs/JOURNAL.md#hypothetical): hypothetical reward/risk scenarios (`scenarios`) and imported Pattern
// Builder backtest books (`backtests`) are kept beside, never inside, `executions`; duplicates of a run are refused.

import { readFile, writeFile, mkdir, rename, rm, readdir, stat, open, link, copyFile } from 'node:fs/promises';
import { createReadStream, constants as fsConstants } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { executionKey, mergeFills } from '../../src/core/executions.mjs';
import { readBacktestExport, scenarioResult } from '../../src/core/hypothetical.mjs';

const locks = new Map(); // journal path → tail of its save queue

export const journalPath = runtime => join(runtime, 'desk', 'journal.json');

/** Saved journal, or null when none exists yet. Throws when the file exists but cannot be used. */
export async function readJournal(runtime) {
  let text;
  try { text = await readFile(journalPath(runtime), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw Error('The saved journal could not be read (' + (e.code || e.message) + '); nothing was changed'); }
  let data;
  try { data = JSON.parse(text); } catch { throw Error('The saved journal file is damaged (not valid JSON); nothing was changed'); }
  if (!data || !Array.isArray(data.executions) || [data.analysis, data.backtests, data.scenarios].some(x => x !== undefined && !Array.isArray(x))) throw Error('The saved journal file has an unexpected format; nothing was changed');
  return withIds(data);
}
/** Fills saved before step 9a have no id: give each a stable one from its content and occurrence (not written until the next save). */
function withIds(data) {
  if (data.executions.every(e => e.id)) return data;
  const seen = new Map();
  data.executions = data.executions.map(e => {
    if (e.id) return e;
    const k = executionKey(e), n = (seen.get(k) || 0) + 1; seen.set(k, n);
    return { ...e, id: 'L' + createHash('sha1').update(k + '#' + n).digest('hex').slice(0, 15) };
  });
  return data;
}
const newId = prefix => prefix + randomUUID().replace(/-/g, '').slice(0, 16);
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

/** Normalise one execution from a client; commission null = not reported (never 0). */
export function cleanExecution(e) {
  const out = { time: Number(e.time), symbol: String(e.symbol).slice(0, 48), side: e.side > 0 ? 1 : -1, qty: Number(e.qty), price: Number(e.price),
    commission: e.commission == null || !Number.isFinite(Number(e.commission)) ? null : Number(e.commission), account: e.account ? String(e.account).slice(0, 64) : undefined };
  if (e.fillId) out.fillId = String(e.fillId).slice(0, 64);
  if (e.orderId) out.orderId = String(e.orderId).slice(0, 64);
  if (e.orderLevel && e.orderId && !e.fillId) out.orderLevel = true;
  if (Number(e.multiplier) > 0 && /^[A-Z]{3}$/.test(String(e.currency || ''))) { out.multiplier = Number(e.multiplier); out.currency = String(e.currency); }
  if (e.src && Number.isInteger(Number(e.src.line)) && typeof e.src.raw === 'string') out.src = { line: Number(e.src.line), raw: e.src.raw.slice(0, 2000) };
  else if (e.src && Number.isInteger(Number(e.src.line)) && Number(e.src.line) > 0) out.src = { line: Number(e.src.line) }; // uploaded original: the row is read from the file (saveJournal)
  return out;
}
export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const importsDir = runtime => join(runtime, 'desk', 'journal-imports'), mediaDir = runtime => join(runtime, 'desk', 'journal-media');
/** Archive the original file write-once under its SHA-256 (an existing archive with that hash is the same bytes). */
async function archiveSource(runtime, text) {
  const buf = Buffer.from(text, 'utf8'), hash = sha256(buf);
  if (buf.length > MAX_SOURCE_BYTES) return { sha256: hash, bytes: buf.length, archived: false, why: 'larger than ' + MAX_SOURCE_BYTES / 1048576 + ' MB: rows are kept with each fill, the whole file is not' };
  await mkdir(importsDir(runtime), { recursive: true });
  try { await writeFile(join(importsDir(runtime), hash + '.csv'), buf, { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  return { sha256: hash, bytes: buf.length, archived: true };
}
/** Every fill's original row must be in the file it came from (its provenance is checked, not trusted). */
function checkProvenance(clean, text) {
  const lines = new Set(text.split(/\r?\n/));
  for (const e of clean) if (e.src && (typeof e.src.raw !== 'string' || (!lines.has(e.src.raw) && !text.includes(e.src.raw)))) throw Error('Fill from line ' + e.src.line + ' does not match the imported file; nothing was saved');
}

// ---- original files over 8 MB: chunked, write-once upload (F16.02 hub2; docs/JOURNAL.md#provenance) -------------------
// The desk's websocket refuses frames over 16 MB, so a large original travels in chunks of 4 MiB (≈ 5.6 MB of base64 per
// message). Bounded memory: one chunk and one running SHA-256 per upload; at most 4 uploads at once; files up to 256 MiB.
// Each chunk carries its offset and SHA-256 and is written at that offset into runtime/desk/journal-imports/.uploads/
// <id>.part; at the end the size and the whole file's SHA-256 must equal what the client declared, then the part
// becomes .uploads/<sha256>.ready. A save naming that hash moves it to journal-imports/<sha256>.csv (never overwritten)
// after the fills' rows are read from it. Uploads idle for 10 minutes, failed checks and aborts are removed.
export const SOURCE_CHUNK_BYTES = 4 * 1024 * 1024, MAX_UPLOAD_BYTES = 256 * 1024 * 1024, UPLOAD_IDLE_MS = 10 * 60 * 1000, MAX_UPLOADS = 4;
const SHA256 = /^[0-9a-f]{64}$/, BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const uploads = new Map(); // upload id → { runtime, sha256, bytes, received, hash, part, busy }
const uploadsDir = runtime => join(importsDir(runtime), '.uploads');
/** Remove upload files idle longer than UPLOAD_IDLE_MS (also left by a desk that stopped mid-upload) and forget their uploads. */
async function sweepUploads(runtime, now = Date.now()) {
  const dir = uploadsDir(runtime);
  for (const name of await readdir(dir).catch(() => [])) {
    const path = join(dir, name), st = await stat(path).catch(() => null);
    if (st && now - st.mtimeMs > UPLOAD_IDLE_MS) await rm(path, { force: true });
  }
  for (const [id, u] of uploads) if (u.runtime === runtime && !(await stat(u.part).catch(() => null))) uploads.delete(id);
}
/** The upload steps (journal-save with `upload`): begin → chunk … → finish, or abort. */
export async function uploadSource(runtime, x = {}) {
  if (x.action === 'begin') {
    const sha = String(x.sha256 || ''), bytes = Number(x.bytes);
    if (!SHA256.test(sha) || !Number.isInteger(bytes) || bytes < 1) throw Error('Upload: a SHA-256 and a size are needed');
    if (bytes > MAX_UPLOAD_BYTES) throw Error('Upload: the original file is larger than ' + MAX_UPLOAD_BYTES / 1048576 + ' MB and is not archived');
    await sweepUploads(runtime);
    const kept = await stat(join(importsDir(runtime), sha + '.csv')).catch(() => null);
    if (kept && kept.size === bytes) return { uploadId: null, existing: true, sha256: sha, bytes }; // archived before (write-once)
    if ([...uploads.values()].filter(u => u.runtime === runtime).length >= MAX_UPLOADS) throw Error('Upload: at most ' + MAX_UPLOADS + ' uploads at once');
    const id = newId('up'), part = join(uploadsDir(runtime), id + '.part');
    await mkdir(uploadsDir(runtime), { recursive: true }); await writeFile(part, Buffer.alloc(0), { flag: 'wx' });
    uploads.set(id, { runtime, sha256: sha, bytes, received: 0, hash: createHash('sha256'), part, busy: false });
    return { uploadId: id, chunkBytes: SOURCE_CHUNK_BYTES };
  }
  const id = String(x.uploadId || ''), u = uploads.get(id);
  if (!u || u.runtime !== runtime) throw Error('Upload: unknown or expired upload; start again');
  if (x.action === 'abort') { uploads.delete(id); await rm(u.part, { force: true }); return { aborted: true }; }
  if (u.busy) throw Error('Upload: one chunk at a time');
  u.busy = true;
  try {
    if (x.action === 'chunk') {
      const data = String(x.data ?? '');
      if (Number(x.offset) !== u.received) throw Error('Upload: chunk at byte ' + x.offset + ', expected ' + u.received);
      if (data.length > Math.ceil(SOURCE_CHUNK_BYTES / 3) * 4 || !BASE64.test(data)) throw Error('Upload: a chunk is base64, at most ' + SOURCE_CHUNK_BYTES / 1048576 + ' MiB');
      const buf = Buffer.from(data, 'base64');
      if (!buf.length || buf.length > SOURCE_CHUNK_BYTES || u.received + buf.length > u.bytes) throw Error('Upload: chunk size does not fit the declared file size');
      if (sha256(buf) !== x.sha256) throw Error('Upload: the chunk at byte ' + u.received + ' does not match its SHA-256; send it again');
      const fh = await open(u.part, 'r+'); // never re-created: a swept or deleted upload fails here
      try { await fh.write(buf, 0, buf.length, u.received); } finally { await fh.close(); }
      u.hash.update(buf); u.received += buf.length;
      return { received: u.received };
    }
    if (x.action === 'finish') {
      uploads.delete(id);
      const st = await stat(u.part).catch(() => null), whole = u.hash.digest('hex');
      if (u.received !== u.bytes || !st || st.size !== u.bytes || whole !== u.sha256) {
        await rm(u.part, { force: true });
        throw Error('Upload: the file received (' + u.received + ' bytes) does not match its declared size and SHA-256; nothing was kept');
      }
      await rename(u.part, join(uploadsDir(runtime), u.sha256 + '.ready'));
      return { ready: true, sha256: u.sha256, bytes: u.bytes };
    }
    throw Error('Upload: unknown step');
  } finally { u.busy = false; }
}
/** The uploaded (or already archived) original named by a save: { path, archived }. */
async function uploadedSource(runtime, source) {
  const sha = String(source.sha256 || ''), bytes = Number(source.bytes);
  if (!SHA256.test(sha) || !Number.isInteger(bytes)) throw Error('Journal: the original file text is missing');
  for (const [path, archived] of [[join(importsDir(runtime), sha + '.csv'), true], [join(uploadsDir(runtime), sha + '.ready'), false]]) {
    const st = await stat(path).catch(() => null); if (st && st.size === bytes) return { path, archived };
  }
  throw Error('Journal: the original file was not uploaded (or the upload expired); nothing was saved');
}
/**
 * Read each fill's original row from an uploaded file by its line number, with the same rules as the panel's
 * parseCsvRecords (UTF-8, a byte-order mark dropped, lines split at \n or \r\n, a quoted field may continue on the next
 * line; the row's text is its lines joined by \n, first 2000 characters). Streams the file: memory is one read buffer
 * plus the rows asked for. A fill sent with its row must match it; one sent without gets it; a line not found refuses.
 */
async function rowsFromFile(path, clean) {
  const want = new Set(clean.filter(e => e.src).map(e => e.src.line)), found = new Map();
  const decoder = new TextDecoder('utf-8');
  let carry = '', n = 0, quoted = false, start = 0, parts = null, size = 0;
  const line = l => {
    if (!quoted) { start = n + 1; parts = want.has(start) ? [] : null; size = 0; }
    n++;
    if (parts && size <= 2000) { parts.push(l); size += l.length + 1; }
    if (quoted || l.includes('"')) for (let i = 0; i < l.length; i++) { const c = l[i]; if (quoted) { if (c === '"') { if (l[i + 1] === '"') i++; else quoted = false; } } else if (c === '"') quoted = true; }
    if (!quoted && parts) { found.set(start, parts.join('\n').slice(0, 2000)); parts = null; }
  };
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {
    const pieces = (carry + decoder.decode(chunk, { stream: true })).split('\n'); carry = pieces.pop();
    for (const p of pieces) line(p.endsWith('\r') ? p.slice(0, -1) : p);
  }
  const last = carry + decoder.decode(); if (last) line(last.endsWith('\r') ? last.slice(0, -1) : last);
  for (const e of clean) {
    if (!e.src) continue;
    const raw = found.get(e.src.line);
    if (raw == null) throw Error('Fill from line ' + e.src.line + ' is not a row of the uploaded file; nothing was saved');
    if (typeof e.src.raw === 'string' && e.src.raw !== raw) throw Error('Fill from line ' + e.src.line + ' does not match the imported file; nothing was saved');
    e.src.raw = raw;
  }
}
/** Move an uploaded original into the archive under its SHA-256, write-once (an existing archive is the same bytes). */
async function archiveUploaded(runtime, path, sha) {
  const target = join(importsDir(runtime), sha + '.csv');
  try { await link(path, target); } catch (e) { if (e.code !== 'EEXIST') await copyFile(path, target, fsConstants.COPYFILE_EXCL).catch(e2 => { if (e2.code !== 'EEXIST') throw e2; }); }
  await rm(path, { force: true });
}

/**
 * Merge (default) or replace the saved journal with `executions`. Resolves to
 * { count, added, duplicates } only after the new file is in place.
 */
export function saveJournal(runtime, { executions, file = '', mode = 'merge', source = null, meta = {} }) {
  const path = journalPath(runtime);
  const run = async () => {
    const clean = executions.map(cleanExecution).filter(e => Number.isFinite(e.time) && e.qty > 0 && Number.isFinite(e.price));
    // The original comes as text (≤ 8 MB, one message) or as an upload named by its SHA-256 and size (uploadSource).
    const uploaded = source != null && typeof source.text !== 'string' ? await uploadedSource(runtime, source) : null;
    if (uploaded) await rowsFromFile(uploaded.path, clean);
    else if (source) checkProvenance(clean, source.text);
    await mkdir(join(runtime, 'desk'), { recursive: true });
    const saved = await readJournal(runtime) ?? { executions: [], imports: [] }; // throws → nothing written
    const replace = mode === 'replace', name = String(file || '').slice(0, 200), now = Date.now(), importId = newId('im');
    for (const e of clean) if (e.src) e.src.importId = importId;
    const result = mergeFills(replace ? [] : saved.executions, clean, () => newId('x'), now);
    let archive = null;
    if (uploaded) {
      const sha = String(source.sha256), bytes = Number(source.bytes);
      if (!uploaded.archived) { await mkdir(importsDir(runtime), { recursive: true }); await archiveUploaded(runtime, uploaded.path, sha); }
      archive = { sha256: sha, bytes, archived: true, chunked: true };
    } else if (source) archive = await archiveSource(runtime, source.text);
    const m = meta && typeof meta === 'object' ? meta : {}, count = v => Number.isFinite(Number(v)) ? Number(v) : null;
    const entry = { id: importId, file: name, importedAt: now, mode: replace ? 'replace' : 'merge', rows: clean.length, added: result.added, duplicates: result.duplicates, corrected: result.corrected,
      preset: m.preset ? String(m.preset).slice(0, 20) : null, zone: m.zone ? String(m.zone).slice(0, 60) : null, dateOrder: m.dateOrder === 'DMY' ? 'DMY' : m.dateOrder === 'MDY' ? 'MDY' : null,
      mapping: m.mapping && typeof m.mapping === 'object' ? Object.fromEntries(Object.entries(m.mapping).filter(([, v]) => Number.isInteger(v)).slice(0, 30)) : null,
      header: Array.isArray(m.header) ? m.header.slice(0, 80).map(x => String(x).slice(0, 80)) : null, dataRows: count(m.dataRows), notFilled: count(m.notFilled), issues: count(m.issues),
      ...(archive || { sha256: null, bytes: null, archived: false }) };
    const previous = (saved.imports || []).map(x => replace && !x.replacedAt ? { ...x, replacedAt: now } : x);
    const imports = [...previous, entry].slice(-500);
    const temp = path + '.' + process.pid + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({ ...saved, version: 3, file: name, importedAt: now, imports, executions: result.executions, analysis: saved.analysis || [] }));
      await rename(temp, path);
    } catch (e) { await rm(temp, { force: true }).catch(() => {}); throw e; }
    return { count: result.executions.filter(e => e.status !== 'superseded').length, added: result.added, duplicates: result.duplicates, corrected: result.corrected, importId, sha256: entry.sha256, archived: entry.archived };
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
/** Built-in source ids; an adapter source counts when `isSource` says it is registered (DEFINITIONS B5). */
const BUILTIN = ['rithmic', 'sim', 'schwab'];
export function cleanAnalysis(r, now = Date.now(), { isSource = id => BUILTIN.includes(id) } = {}) {
  if (!r || typeof r !== 'object') throw Error('Analysis record: missing');
  if (!Array.isArray(r.hits) || r.hits.length > MAX_ANALYSIS_HITS) throw Error('Analysis record: 0–' + MAX_ANALYSIS_HITS + ' hits');
  const text = (v, n) => String(v ?? '').slice(0, n);
  const mm = /^([a-z][a-z0-9-]{1,31})\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/.exec(String(r.market));
  if (!mm || !(/^replay-\d+$/.test(mm[1]) || isSource(mm[1]))) throw Error('Analysis record: unknown market');
  return {
    id: 'an' + randomUUID().replace(/-/g, '').slice(0, 16), kind: 'analysis', label: 'analysis — no fills', createdAt: now,
    rule: { id: r.rule?.id ? text(r.rule.id, 40) : null, name: text(r.rule?.name, 80) || 'Unsaved rule', revision: r.rule?.revision == null ? null : finite(r.rule.revision, 'rule.revision'), reads: text(r.rule?.reads, 2000) },
    market: String(r.market), symbol: text(r.symbol, 32), bars: text(r.bars, 16), direction: r.direction < 0 ? -1 : 1, horizon: finite(r.horizon, 'horizon'),
    splitUs: r.splitUs == null ? null : finite(r.splitUs, 'splitUs'), tickSize: finite(r.tickSize, 'tickSize'), pointValue: r.pointValue == null ? null : finite(r.pointValue, 'pointValue'), currency: r.currency ? text(r.currency, 8) : null,
    results: { all: summary(r.results?.all, 'all'), inSample: summary(r.results?.inSample, 'inSample'), outOfSample: summary(r.results?.outOfSample, 'outOfSample') },
    flags: (Array.isArray(r.flags) ? r.flags : []).slice(0, 20).map(f => text(f, 400)),
    replayPosition: r.replayPosition == null ? null : { lines: finite(r.replayPosition.lines, 'replayPosition.lines'), clockUs: finite(r.replayPosition.clockUs, 'replayPosition.clockUs') }, // replay runs: where the inputs were read
    hits: r.hits.map((h, i) => ({ time: finite(h.time, 'hits[' + i + '].time'), entryTick: finite(h.entryTick, 'hits[' + i + '].entryTick'), exitTick: finite(h.exitTick, 'hits[' + i + '].exitTick'), ticks: finite(h.ticks, 'hits[' + i + '].ticks'), sample: ['all', 'in', 'out'].includes(h.sample) ? h.sample : 'all',
      ...(h.costed != null ? { costed: cleanCostedHit(h.costed, 'hits[' + i + '].costed') } : {}) })),
    // Step 9b (docs/JOURNAL.md#backtest-import): the cost settings and costed summary sent with the record (hypothetical).
    // Hub2 (F15.05): also the tick value and, per hit, the costed part (status, fills, fill prices, fees, value).
    hypothetical: true, costs: cleanCosts(r.costs), costedResults: cleanCosted(r.costedResults), tickValue: optNum(r.tickValue),
  };
}
const optNum = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
function cleanCosts(c) {
  if (c == null || typeof c !== 'object') return null;
  return { version: optNum(c.version), quantity: optNum(c.quantity), feePerUnit: optNum(c.feePerUnit), feeBasis: 'per side', slippageTicks: optNum(c.slippageTicks), slippageBasis: 'per fill', fill: c.fill === 'through' ? 'through' : 'touch', delayBars: optNum(c.delayBars) };
}
function cleanCosted(c) {
  if (c == null || typeof c !== 'object') return null;
  const sum = x => x == null || typeof x !== 'object' ? null : { hits: optNum(x.hits), winRate: optNum(x.winRate), avgTicks: optNum(x.avgTicks), medianTicks: optNum(x.medianTicks), totalTicks: optNum(x.totalTicks),
    avgMfeTicks: optNum(x.avgMfeTicks), avgMaeTicks: optNum(x.avgMaeTicks), profitFactor: x.profitFactor === 'Infinity' ? 'Infinity' : optNum(x.profitFactor), units: optNum(x.units), totalValue: optNum(x.totalValue), totalFees: optNum(x.totalFees) };
  const k = c.counts || {}, ho = c.heldOut && typeof c.heldOut === 'object' ? c.heldOut : null;
  return { all: sum(c.all), inSample: sum(c.inSample), outOfSample: sum(c.outOfSample), counts: Object.fromEntries(['filled', 'partial', 'unfilled', 'unknown', 'notReached', 'delayPastExit', 'sessionEnded'].map(n => [n, optNum(k[n]) ?? 0])),
    units: optNum(c.units), totalValue: optNum(c.totalValue), totalFees: optNum(c.totalFees), flags: (Array.isArray(c.flags) ? c.flags : []).slice(0, 20).map(f => String(f).slice(0, 400)),
    heldOut: ho ? { inSample: sum(ho.inSample), heldOut: sum(ho.heldOut) } : null };
}
const COST_STATUS = ['filled', 'partial', 'unfilled', 'unknown'], COST_REASON = ['not-reached', 'delay-past-exit', 'session-ended', 'volume-unknown'];
/** One hit's costed part (hypothetical; docs/BACKTEST.md): refused when its status and filled quantity disagree. */
function cleanCostedHit(c, name) {
  if (typeof c !== 'object') throw Error('Analysis record: ' + name + ' must be an object');
  const status = COST_STATUS.includes(c.status) ? c.status : null; if (!status) throw Error('Analysis record: ' + name + '.status is not a cost status');
  const quantity = finite(c.quantity, name + '.quantity'), filled = finite(c.filled, name + '.filled');
  const ok = status === 'filled' ? filled === quantity : status === 'partial' ? filled > 0 && filled < quantity : filled === 0;
  if (!ok || quantity <= 0) throw Error('Analysis record: ' + name + ' says ' + status + ' with ' + filled + ' of ' + quantity + ' filled');
  const fills = (Array.isArray(c.fills) ? c.fills : []).slice(0, 1000).map(f => [optNum(f?.[0]), finite(f?.[1], name + '.fills')]);
  if (fills.reduce((a, f) => a + f[1], 0) !== filled) throw Error('Analysis record: ' + name + '.fills do not add up to the filled quantity');
  return { status, reason: COST_REASON.includes(c.reason) ? c.reason : null, quantity, filled, fills, entryFillTick: optNum(c.entryFillTick), exitFillTick: optNum(c.exitFillTick), grossTicks: optNum(c.grossTicks),
    netTicks: optNum(c.netTicks), fees: optNum(c.fees), value: optNum(c.value), mfeTicks: optNum(c.mfeTicks), maeTicks: optNum(c.maeTicks) };
}
/** Add an analysis record to the journal (kept apart from executions). Resolves to the saved record. */
export function saveAnalysis(runtime, record, opts = {}) {
  const clean = cleanAnalysis(record, Date.now(), opts);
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

// ---- step 9a: reviews, screenshots, settings, deletion, routes -------------------------------------------------------
const TRADE_ID = /^[A-Za-z0-9:_.-]{1,80}$/;
export const MAX_SCREENSHOT_BYTES = 6 * 1024 * 1024, MAX_SCREENSHOTS_PER_TRADE = 20;
const IMAGE_TYPES = { 'image/png': ['png', b => b.length > 8 && b.readUInt32BE(0) === 0x89504e47], 'image/jpeg': ['jpg', b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], 'image/webp': ['webp', b => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'] };
/** Same rules as the panel's parseTags: trimmed, case-insensitive duplicates removed, ≤ 20 tags of ≤ 40 characters. */
export function cleanTags(tags) {
  const out = [], seen = new Set();
  for (const t of Array.isArray(tags) ? tags : []) { const x = String(t).trim().replace(/\s+/g, ' ').slice(0, 40); if (x && !seen.has(x.toLowerCase())) { seen.add(x.toLowerCase()); out.push(x); } }
  return out.slice(0, 20);
}
function change(runtime, fn) {
  return queued(journalPath(runtime), async () => {
    const saved = await readJournal(runtime) ?? { version: 3, file: '', importedAt: null, imports: [], executions: [] }; // throws → nothing written
    const result = await fn(saved);
    await writeJournalFile(runtime, { ...saved, version: 3 });
    return result;
  });
}
const tradeId = id => { const s = String(id ?? ''); if (!TRADE_ID.test(s)) throw Error('Journal: unknown trade id'); return s; };
const blankReview = () => ({ tags: [], note: '', screenshots: [], updatedAt: 0 });
/** Tags and note of one trade (round trip id). An empty review is removed. */
export async function saveReview(runtime, { tradeId: id, tags, note }) {
  const key = tradeId(id), clean = { tags: cleanTags(tags), note: String(note ?? '').slice(0, 20000) };
  return change(runtime, saved => {
    const reviews = saved.reviews = { ...(saved.reviews || {}) }, r = { ...blankReview(), ...(reviews[key] || {}), ...clean, updatedAt: Date.now() };
    if (!r.tags.length && !r.note && !r.screenshots.length) delete reviews[key]; else reviews[key] = r;
    return reviews[key] || null;
  });
}
/** Store one screenshot (PNG/JPEG/WebP data URL, ≤ 6 MB) for a trade under runtime/desk/journal-media/. */
export async function saveScreenshot(runtime, { tradeId: id, name, dataUrl }) {
  const key = tradeId(id), m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw Error('Screenshot: PNG, JPEG or WebP image only');
  const bytes = Buffer.from(m[2], 'base64'), [ext, isType] = IMAGE_TYPES[m[1]];
  if (bytes.length > MAX_SCREENSHOT_BYTES) throw Error('Screenshot: larger than 6 MB');
  if (!isType(bytes)) throw Error('Screenshot: the file is not a ' + ext.toUpperCase() + ' image');
  const shot = { id: newId('ss'), name: String(name || 'screenshot').slice(0, 120), type: m[1], bytes: bytes.length, sha256: sha256(bytes), addedAt: Date.now() };
  return change(runtime, async saved => {
    const reviews = saved.reviews = { ...(saved.reviews || {}) }, r = { ...blankReview(), ...(reviews[key] || {}) };
    if (r.screenshots.length >= MAX_SCREENSHOTS_PER_TRADE) throw Error('At most ' + MAX_SCREENSHOTS_PER_TRADE + ' screenshots per trade');
    await mkdir(mediaDir(runtime), { recursive: true });
    await writeFile(join(mediaDir(runtime), shot.id + '.' + ext), bytes, { flag: 'wx' });
    reviews[key] = { ...r, screenshots: [...r.screenshots, shot], updatedAt: Date.now() };
    return shot;
  });
}
function findShot(saved, id) {
  for (const [trade, r] of Object.entries(saved?.reviews || {})) { const s = (r.screenshots || []).find(x => x.id === id); if (s) return { trade, shot: s }; }
  return null;
}
/** One screenshot as a data URL. */
export async function readScreenshot(runtime, id) {
  const hit = findShot(await readJournal(runtime), String(id)); if (!hit) throw Error('Unknown screenshot');
  const bytes = await readFile(join(mediaDir(runtime), hit.shot.id + '.' + IMAGE_TYPES[hit.shot.type][0]));
  return { ...hit.shot, dataUrl: 'data:' + hit.shot.type + ';base64,' + bytes.toString('base64') };
}
const CURRENCY = /^[A-Z]{3}$/;
/** Matching method, instrument table, FX table and entered marks; anything invalid is refused with its reason. */
export function cleanSettings(s = {}) {
  const out = { method: s.method === 'average' ? 'average' : 'fifo', instruments: {}, fx: [], marks: {} };
  const inst = Object.entries(s.instruments || {}); if (inst.length > 500) throw Error('Settings: at most 500 instruments');
  for (const [k, v] of inst) {
    const key = String(k).trim().toUpperCase().slice(0, 48), pv = Number(v?.pointValue), cur = String(v?.currency || '').toUpperCase();
    if (!key || !(pv > 0) || !Number.isFinite(pv) || !CURRENCY.test(cur)) throw Error('Settings: instrument "' + k + '" needs a positive multiplier and a 3-letter currency');
    out.instruments[key] = { pointValue: pv, currency: cur };
  }
  const fx = Array.isArray(s.fx) ? s.fx : []; if (fx.length > 5000) throw Error('Settings: at most 5000 FX rates');
  fx.forEach((r, i) => {
    const cur = String(r?.currency || '').toUpperCase(), date = String(r?.date || ''), v = Number(r?.usdPer);
    if (!CURRENCY.test(cur) || cur === 'USD' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || !(v > 0) || !Number.isFinite(v)) throw Error('Settings: FX row ' + (i + 1) + ' needs a currency (not USD), a YYYY-MM-DD date and a positive USD rate');
    out.fx.push({ currency: cur, date, usdPer: v, ...(r.note ? { note: String(r.note).slice(0, 200) } : {}) });
  });
  const marks = Object.entries(s.marks || {}); if (marks.length > 500) throw Error('Settings: at most 500 marks');
  for (const [k, v] of marks) { const p = Number(v?.price), t = Number(v?.time); if (!(Number.isFinite(p))) throw Error('Settings: mark for "' + k + '" needs a price'); out.marks[String(k).slice(0, 48)] = { price: p, time: Number.isFinite(t) ? t : null, source: 'entered' }; }
  return out;
}
export async function saveSettings(runtime, settings) { const clean = cleanSettings(settings); return change(runtime, saved => { saved.settings = clean; return clean; }); }

/**
 * User-confirmed deletion (docs/JOURNAL.md#retention-and-privacy). confirm must be the word DELETE.
 *  all        — the journal file, every archived original file and every screenshot;
 *  import     — that import's fills (a fill it superseded becomes active again) and its archived file if no other import has it;
 *  review     — one trade's tags, note and screenshots;
 *  screenshot — one screenshot.
 */
export async function deleteJournalData(runtime, { scope, id, confirm }) {
  if (confirm !== 'DELETE') throw Error('Deletion needs confirmation');
  if (scope === 'all') {
    return queued(journalPath(runtime), async () => {
      for (const [k, u] of uploads) if (u.runtime === runtime) uploads.delete(k); // their files go with journal-imports/
      await rm(journalPath(runtime), { force: true }); await rm(importsDir(runtime), { recursive: true, force: true }); await rm(mediaDir(runtime), { recursive: true, force: true });
      return { deleted: 'all' };
    });
  }
  const removeShotFile = s => rm(join(mediaDir(runtime), s.id + '.' + IMAGE_TYPES[s.type][0]), { force: true });
  if (scope === 'import') {
    return change(runtime, async saved => {
      const entry = (saved.imports || []).find(x => x.id === id); if (!entry) throw Error('Unknown import');
      const gone = new Set(saved.executions.filter(e => e.src?.importId === id).map(e => e.id));
      saved.executions = saved.executions.filter(e => !gone.has(e.id)).map(e => {
        if (!gone.has(e.supersededBy)) return e;
        const { status, supersededBy, supersededAt, ...rest } = e; return rest; // the correction is gone: the earlier row is active again
      });
      saved.imports = saved.imports.filter(x => x.id !== id);
      // The journal's latest-import fields follow the newest import still kept (none left: cleared).
      const latest = saved.imports.at(-1); saved.file = latest ? latest.file : ''; saved.importedAt = latest ? latest.importedAt : null;
      if (entry.sha256 && !saved.imports.some(x => x.sha256 === entry.sha256)) await rm(join(importsDir(runtime), entry.sha256 + '.csv'), { force: true });
      return { deleted: 'import', fills: gone.size };
    });
  }
  if (scope === 'review') {
    const key = tradeId(id);
    return change(runtime, async saved => {
      const r = saved.reviews?.[key]; if (!r) throw Error('No review for this trade');
      for (const s of r.screenshots || []) await removeShotFile(s);
      saved.reviews = { ...saved.reviews }; delete saved.reviews[key];
      return { deleted: 'review' };
    });
  }
  if (scope === 'screenshot') {
    return change(runtime, async saved => {
      const hit = findShot(saved, String(id)); if (!hit) throw Error('Unknown screenshot');
      await removeShotFile(hit.shot);
      const r = saved.reviews[hit.trade];
      saved.reviews = { ...saved.reviews, [hit.trade]: { ...r, screenshots: r.screenshots.filter(x => x.id !== hit.shot.id), updatedAt: Date.now() } };
      return { deleted: 'screenshot' };
    });
  }
  if (scope === 'backtest' || scope === 'scenario') {
    const list = scope === 'backtest' ? 'backtests' : 'scenarios';
    return change(runtime, async saved => {
      const before = saved[list] || []; if (!before.some(x => x.id === id)) throw Error(scope === 'backtest' ? 'Unknown backtest book' : 'Unknown scenario');
      saved[list] = before.filter(x => x.id !== id);
      return { deleted: scope };
    });
  }
  throw Error('Unknown deletion scope');
}

// ---- step 9b: hypothetical scenarios and the backtest book (docs/JOURNAL.md#hypothetical) --------------------------------
// Kept under `scenarios` and `backtests`, never in `executions`: nothing here changes a fill or a real result.
export const MAX_BACKTESTS = 100, MAX_SCENARIOS = 500, MAX_BACKTEST_BYTES = 16 * 1024 * 1024;
/** Import a Pattern Builder export report as a hypothetical book. Refuses unknown/newer formats and duplicates (nothing saved). */
export async function importBacktest(runtime, { text, file }) {
  if (typeof text !== 'string' || !text) throw Error('Backtest import: the report text is missing');
  if (Buffer.byteLength(text, 'utf8') > MAX_BACKTEST_BYTES) throw Error('Backtest import: the report is larger than 16 MB');
  const r = readBacktestExport(text);
  if (r.error) throw Error('Backtest import refused: ' + r.error + '; nothing was saved');
  const fileSha = sha256(Buffer.from(text, 'utf8')), contentSha = sha256(Buffer.from(r.contentKey, 'utf8'));
  return change(runtime, async saved => {
    const books = saved.backtests || [];
    const dup = books.find(b => b.contentSha256 === contentSha || b.sha256 === fileSha);
    if (dup) throw Error('Backtest import refused: this run is already in the journal (imported ' + new Date(dup.importedAt).toISOString() + ' from ' + dup.file + '); nothing was saved');
    if (books.length >= MAX_BACKTESTS) throw Error('At most ' + MAX_BACKTESTS + ' backtest books: delete some first');
    const book = { id: newId('bt'), ...r.book, file: String(file || '').slice(0, 200), sha256: fileSha, contentSha256: contentSha, importedAt: Date.now(), problems: r.problems.slice(0, 5000) };
    saved.backtests = [...books, book];
    return book;
  });
}
/** Validate a scenario from a client (inputs only; results are recomputed on display). Throws with the reason. */
export function cleanScenario(x) {
  if (!x || typeof x !== 'object') throw Error('Scenario: missing');
  const n = (v, name) => { const k = Number(v); if (v == null || v === '' || !Number.isFinite(k)) throw Error('Scenario: ' + name + ' must be a number'); return k; };
  const opt = v => v == null || v === '' ? null : Number(v);
  const out = { id: newId('sc'), kind: 'scenario', label: 'hypothetical', hypothetical: true, createdAt: Date.now(), name: String(x.name ?? '').slice(0, 80) || 'Scenario',
    source: ['drawing', 'trade', 'manual'].includes(x.source) ? x.source : 'manual', symbol: String(x.symbol ?? '').toUpperCase().slice(0, 48), tradeId: x.tradeId ? String(x.tradeId).slice(0, 80) : null,
    entry: n(x.entry, 'entry'), stop: n(x.stop, 'stop'), target: n(x.target, 'target'), qty: x.qty == null ? 1 : n(x.qty, 'quantity'), feePerSide: opt(x.feePerSide),
    pointValue: opt(x.pointValue), currency: /^[A-Z]{3}$/.test(String(x.currency || '')) ? String(x.currency) : null, tickSize: opt(x.tickSize), note: String(x.note ?? '').slice(0, 2000) };
  if (out.pointValue != null && !(out.pointValue > 0)) throw Error('Scenario: the multiplier must be positive');
  if (out.tickSize != null && !(out.tickSize > 0)) throw Error('Scenario: the tick size must be positive');
  const r = scenarioResult(out); if (r.error) throw Error('Scenario: ' + r.error);
  return out;
}
export async function saveScenario(runtime, scenario) {
  const clean = cleanScenario(scenario);
  return change(runtime, async saved => {
    const list = saved.scenarios || []; if (list.length >= MAX_SCENARIOS) throw Error('At most ' + MAX_SCENARIOS + ' scenarios: delete some first');
    saved.scenarios = [...list, clean]; return clean;
  });
}

/** Where the journal keeps its data and what it never does (shown in the panel; docs/JOURNAL.md#retention-and-privacy). */
export const PRIVACY = { storage: ['runtime/desk/journal.json', 'runtime/desk/journal-imports/', 'runtime/desk/journal-media/'], uploads: false, automaticDeletion: false,
  text: 'Kept only on this PC under runtime/desk. Nothing is uploaded or sent anywhere; exports are files you save yourself. Nothing is deleted automatically; you delete with confirmation.' };

/** The journal's desk routes (service.mjs hands every journal-* op here). Resolves to the reply fields. */
export async function journalRequest(runtime, m, opts = {}) {
  switch (m.op) {
    case 'journal-get': {
      const saved = await readJournal(runtime); // missing → empty journal; damaged → error (never replaced silently)
      return { analysis: [], reviews: {}, settings: cleanSettings({}), scenarios: [], backtests: [], ...(saved || { executions: [], file: null, importedAt: null, imports: [] }), privacy: PRIVACY };
    }
    case 'journal-save': {
      // Chunked upload of an original over 8 MB travels on this route (service.mjs routes a fixed list of journal ops).
      if (m.upload) return { upload: await uploadSource(runtime, m.upload) };
      const list = Array.isArray(m.executions) ? m.executions : null;
      if (!list || list.length > 200000) throw Error('Journal: 0–200000 executions');
      return saveJournal(runtime, { executions: list, file: m.file, mode: m.mode === 'replace' ? 'replace' : 'merge', source: m.source ?? null, meta: m.meta });
    }
    // Step 9b: hypothetical records travel on the analysis route (service.mjs routes a fixed list of journal ops).
    case 'journal-analysis-save':
      if (m.backtest) return { backtest: await importBacktest(runtime, m.backtest) };
      if (m.scenario) return { scenario: await saveScenario(runtime, m.scenario) };
      return { record: await saveAnalysis(runtime, m.record, opts) };
    case 'journal-analysis-delete': await removeAnalysis(runtime, String(m.id)); return {};
    case 'journal-review-save': return { review: await saveReview(runtime, m) };
    case 'journal-screenshot-save': return { screenshot: await saveScreenshot(runtime, m) };
    case 'journal-screenshot-get': return { screenshot: await readScreenshot(runtime, m.id) };
    case 'journal-settings-save': return { settings: await saveSettings(runtime, m.settings) };
    case 'journal-delete': return deleteJournalData(runtime, m);
    default: throw Error('Unknown journal request');
  }
}

// Recording provenance (row Preserved history and provenance; docs/DEFINITIONS.md#recording-provenance, P2).
//
// - Writer log: one line per segment file the recorder creates (desk/provenance/writers/<UTC day>.jsonl): which desk run
//   (run id, pid, git commit, recorder format) wrote it.
// - Day manifest: every segment of a UTC recording day with its bytes, SHA-256, the recording's own index figures (records,
//   first/last receive time, GAP messages, quiet stretches, damage) and its writer; per instrument the hours present and
//   missing. Manifests are versioned, never overwritten (desk/provenance/manifests/<day>.v<n>.json); the lineage
//   (<day>.lineage.json) records what changed between versions. Only reads recordings: nothing is written in live-store.

import { readdir, readFile, writeFile, rename, mkdir, stat, appendFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { orderSegments, hourIndex, INDEX_VERSION, recordingKey } from './recorder.mjs';

export const PROVENANCE_FORMAT = 1;
export const RECORDER_FORMAT = 'segments ndjson.gz, index v' + INDEX_VERSION;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const provDir = runtime => join(runtime, 'desk', 'provenance');
const manifestsDir = runtime => join(provDir(runtime), 'manifests');
const posix = p => p.split(sep).join('/');

/** The desk's git commit from the repository's .git (no git program needed); 'unknown' when there is none. */
export async function deskCommit(repo = REPO) {
  try {
    let git = join(repo, '.git');
    const st = await stat(git);
    if (st.isFile()) { const m = /gitdir:\s*(.+)/.exec(await readFile(git, 'utf8')); if (!m) return 'unknown'; git = resolve(repo, m[1].trim()); }
    const head = (await readFile(join(git, 'HEAD'), 'utf8')).trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = /^ref:\s*(.+)$/.exec(head)?.[1]; if (!ref) return 'unknown';
    for (const base of [git, await readFile(join(git, 'commondir'), 'utf8').then(t => resolve(git, t.trim()), () => null)].filter(Boolean)) {
      const loose = await readFile(join(base, ref), 'utf8').then(t => t.trim(), () => null); if (loose && /^[0-9a-f]{40}$/.test(loose)) return loose;
      const packed = await readFile(join(base, 'packed-refs'), 'utf8').catch(() => '');
      for (const line of packed.split('\n')) { const [sha, name] = line.trim().split(' '); if (name === ref && /^[0-9a-f]{40}$/.test(sha)) return sha; }
    }
  } catch { /* no repository */ }
  return 'unknown';
}

/**
 * The recorder's onSegment hook: appends the writer of each new segment to the day's writer log. Lines are written one
 * after another (never interleaved); a failure is counted in `failures` and the last error kept, never thrown at the recorder.
 */
export function writerLog(runtime, { runId = randomUUID(), pid = process.pid, commit = deskCommit() } = {}) {
  let chain = Promise.resolve();
  const log = seg => {
    chain = chain.then(async () => {
      const line = { file: seg.file, day: seg.day, source: seg.source, key: seg.key, hour: seg.hour, part: seg.part, createdAt: new Date(seg.createdAt ?? Date.now()).toISOString(),
        runId, pid, commit: await commit, recorder: RECORDER_FORMAT };
      const dir = join(provDir(runtime), 'writers'); await mkdir(dir, { recursive: true });
      await appendFile(join(dir, seg.day + '.jsonl'), JSON.stringify(line) + '\n');
    }).catch(e => { log.failures++; log.lastError = String(e?.message || e); });
    return chain;
  };
  log.failures = 0; log.lastError = null; log.flush = () => chain;
  return log;
}

async function writersOf(runtime, day) {
  const out = new Map();
  const text = await readFile(join(provDir(runtime), 'writers', day + '.jsonl'), 'utf8').catch(() => '');
  for (const l of text.split('\n')) { try { const w = JSON.parse(l); if (w.file) out.set(w.file, w); } catch { /* partial line */ } }
  return out;
}
async function sha256File(file) {
  const h = createHash('sha256'); let bytes = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) { h.update(chunk); bytes += chunk.length; }
  return { sha256: h.digest('hex'), bytes };
}
async function readJson(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } }
async function writeJson(path, value) { const temp = path + '.' + randomUUID() + '.tmp'; await mkdir(dirname(path), { recursive: true }); await writeFile(temp, JSON.stringify(value, null, 1)); await rename(temp, path); }
export const lineagePath = (runtime, day) => join(manifestsDir(runtime), day + '.lineage.json');
export const manifestPath = (runtime, day, v) => join(manifestsDir(runtime), day + '.v' + v + '.json');
/** SHA-256 of the canonical file list (path, bytes, sha256 in recorded order). */
export function manifestHash(files) { return createHash('sha256').update(JSON.stringify(files.map(f => [f.path, f.bytes, f.sha256]))).digest('hex'); }

/**
 * Build one UTC day's manifest from the recording (runtime/live-store/<day>); a new version is written only when its file
 * list differs from the latest version's. `turn` (async) is awaited before each file (the hub: idle turns). Returns
 * { day, version, written, manifest, change }.
 */
export async function buildDayManifest(runtime, day, { now = Date.now(), rehash = false, turn = null } = {}) {
  if (!DAY.test(day)) throw Error('day must be YYYY-MM-DD');
  const store = join(runtime, 'live-store'), dayDir = join(store, day);
  const lineage = (await readJson(lineagePath(runtime, day))) || { format: PROVENANCE_FORMAT, day, versions: [] };
  const latestV = lineage.versions.at(-1)?.version || 0, prev = latestV ? await readJson(manifestPath(runtime, day, latestV)) : null;
  const prevFiles = new Map((prev?.files || []).map(f => [f.path, f]));
  const writers = await writersOf(runtime, day), files = [], instruments = [];
  const exists = await stat(dayDir).then(s => s.isDirectory(), () => false);
  for (const source of exists ? (await readdir(dayDir)).sort() : []) {
    const srcDir = join(dayDir, source); if (!(await stat(srcDir).then(s => s.isDirectory(), () => false))) continue;
    for (const inst of (await readdir(srcDir)).sort()) {
      const instDir = join(srcDir, inst); if (!(await stat(instDir).then(s => s.isDirectory(), () => false))) continue;
      const segs = orderSegments(await readdir(instDir)), mine = [];
      for (const x of segs) {
        if (turn) await turn();
        const file = join(instDir, x.name), path = posix(relative(store, file)), st = await stat(file).catch(() => null); if (!st) continue;
        const was = prevFiles.get(path);
        let hash, hashFrom = 'file';
        if (!rehash && was && was.bytes === st.size && was.mtimeMs === st.mtimeMs) { hash = { sha256: was.sha256, bytes: was.bytes }; hashFrom = 'previous'; }
        else hash = await sha256File(file);
        let idx = null, indexError = null; try { idx = await hourIndex(file, { write: false }); } catch (e) { indexError = String(e?.message || e); }
        const w = writers.get(path);
        const entry = { path, source, instrument: recordingKey(inst), name: x.name, hour: x.hour, part: x.part, bytes: hash.bytes, mtimeMs: st.mtimeMs, sha256: hash.sha256, hashFrom,
          records: idx?.lines ?? null, firstUs: idx?.firstUs ?? null, lastUs: idx?.lastUs ?? null, gaps: idx?.gaps?.length ?? 0, gapTimesUs: (idx?.gaps || []).slice(0, 50), quiet: idx?.quiet || [],
          damaged: Boolean(idx?.damaged), ...(idx?.damaged || idx?.unparsable ? { recovery: { truncated: Boolean(idx.truncated), torn: idx.torn || 0, unparsable: idx.unparsable || 0, holes: (idx.holes || []).length, unreadBytes: idx.unreadBytes || 0, droppedRecords: idx.droppedRecords || 0 } } : {}),
          ...(indexError ? { indexError } : {}),
          writer: w ? { runId: w.runId, pid: w.pid, commit: w.commit, recorder: w.recorder, createdAt: w.createdAt } : 'unknown (recorded before the writer log)' };
        files.push(entry); mine.push(entry);
      }
      if (!mine.length) continue;
      const hours = [...new Set(mine.map(f => f.hour))].sort((a, b) => a - b), missing = [];
      for (let hh = hours[0]; hh <= hours.at(-1); hh++) if (!hours.includes(hh)) missing.push(hh);
      instruments.push({ source, instrument: recordingKey(inst), segments: mine.length, bytes: mine.reduce((a, f) => a + f.bytes, 0), records: mine.reduce((a, f) => a + (f.records || 0), 0),
        hours, missingHours: missing, gaps: mine.reduce((a, f) => a + f.gaps, 0), quiet: mine.flatMap(f => f.quiet), damaged: mine.filter(f => f.damaged).map(f => f.name) });
    }
  }
  const provisional = day === new Date(now).toISOString().slice(0, 10);
  const manifest = { format: PROVENANCE_FORMAT, day, builtAt: new Date(now).toISOString(), provisional, recorded: exists, sources: [...new Set(files.map(f => f.source))],
    totals: { files: files.length, bytes: files.reduce((a, f) => a + f.bytes, 0), records: files.reduce((a, f) => a + (f.records || 0), 0), instruments: instruments.length,
      gaps: instruments.reduce((a, i) => a + i.gaps, 0), missingHours: instruments.reduce((a, i) => a + i.missingHours.length, 0), damaged: files.filter(f => f.damaged).length, unknownWriter: files.filter(f => typeof f.writer === 'string').length },
    instruments, files, manifestSha256: manifestHash(files) };
  if (prev && prev.manifestSha256 === manifest.manifestSha256) {
    lineage.versions.at(-1).checkedAt = manifest.builtAt; await writeJson(lineagePath(runtime, day), lineage);
    return { day, version: latestV, written: false, manifest: { ...prev, checkedAt: manifest.builtAt }, change: null };
  }
  const change = diffManifests(prev, manifest);
  const version = latestV + 1; manifest.version = version;
  // A version file is created new, never replaced: two builds of one day at once cannot overwrite each other.
  await mkdir(manifestsDir(runtime), { recursive: true });
  try { await writeFile(manifestPath(runtime, day, version), JSON.stringify(manifest, null, 1), { flag: 'wx' }); }
  catch (e) { if (e.code === 'EEXIST') throw Error('another build wrote ' + day + ' v' + version + ' at the same time; build again'); throw e; }
  lineage.versions.push({ version, builtAt: manifest.builtAt, provisional, manifestSha256: manifest.manifestSha256, files: files.length, bytes: manifest.totals.bytes, change });
  await writeJson(lineagePath(runtime, day), lineage);
  return { day, version, written: true, manifest, change };
}

/** What changed from one manifest version to the next (P2 lineage): added, removed, changed (flagged altered after closure). */
export function diffManifests(prev, next) {
  if (!prev) return { kind: 'first', added: next.files.map(f => f.path), removed: [], changed: [] };
  const a = new Map(prev.files.map(f => [f.path, f])), b = new Map(next.files.map(f => [f.path, f]));
  const lastPart = new Map(); for (const f of prev.files) { const k = f.source + '|' + f.instrument, cur = lastPart.get(k); if (!cur || f.hour > cur.hour || (f.hour === cur.hour && f.part > cur.part)) lastPart.set(k, f); }
  const changed = [];
  for (const [p, f] of b) {
    const was = a.get(p); if (!was || was.sha256 === f.sha256) continue;
    const growing = prev.provisional && lastPart.get(was.source + '|' + was.instrument)?.path === p;
    changed.push({ path: p, fromSha256: was.sha256, toSha256: f.sha256, fromBytes: was.bytes, toBytes: f.bytes, alteredAfterClosure: !growing });
  }
  const removed = [...a.keys()].filter(p => !b.has(p));
  return { kind: next.recorded ? 'changed' : 'day removed', added: [...b.keys()].filter(p => !a.has(p)), removed, changed };
}

/** Days with a recording or a manifest: [{ day, recorded, versions (lineage), latest (manifest summary) }], newest first. */
export async function provenanceDays(runtime) {
  const days = new Set((await readdir(join(runtime, 'live-store')).catch(() => [])).filter(d => DAY.test(d)));
  for (const f of await readdir(manifestsDir(runtime)).catch(() => [])) { const m = /^(\d{4}-\d{2}-\d{2})\.lineage\.json$/.exec(f); if (m) days.add(m[1]); }
  const out = [];
  for (const day of [...days].sort().reverse()) {
    const lineage = await readJson(lineagePath(runtime, day)), v = lineage?.versions?.at(-1)?.version;
    const m = v ? await readJson(manifestPath(runtime, day, v)) : null;
    out.push({ day, recorded: await stat(join(runtime, 'live-store', day)).then(() => true, () => false), versions: lineage?.versions || [],
      latest: m ? { version: m.version, builtAt: m.builtAt, provisional: m.provisional, totals: m.totals, sources: m.sources, manifestSha256: m.manifestSha256,
        instruments: m.instruments.map(i => ({ source: i.source, instrument: i.instrument, segments: i.segments, bytes: i.bytes, records: i.records, hours: i.hours, missingHours: i.missingHours, gaps: i.gaps, quiet: i.quiet.length, damaged: i.damaged })) } : null });
  }
  return out;
}

/** Plain-text lineage view (CLI). */
export function provenanceText(days) {
  const mb = b => (b / 1048576).toFixed(1) + ' MB', lines = [];
  if (!days.length) return 'No recordings and no manifests.';
  for (const d of days) {
    const l = d.latest;
    lines.push(d.day + (d.recorded ? '' : ' (recording removed)') + ': ' + (l ? 'manifest v' + l.version + (l.provisional ? ' (provisional)' : '') + ', ' + l.totals.files + ' files, ' + mb(l.totals.bytes) + ', ' + l.totals.records + ' records, sources ' + (l.sources.join(', ') || 'none') + ', sha256 ' + l.manifestSha256.slice(0, 16) + '…' : 'no manifest yet (TradeDesk.cmd provenance ' + d.day + ')'));
    for (const i of l?.instruments || []) lines.push('   ' + i.source + ' ' + i.instrument + ': hours ' + i.hours.join(',') + (i.missingHours.length ? ' · MISSING ' + i.missingHours.join(',') : '') + (i.gaps ? ' · ' + i.gaps + ' GAP' : '') + (i.quiet ? ' · ' + i.quiet + ' quiet ≥ 2 min' : '') + (i.damaged.length ? ' · damaged ' + i.damaged.join(', ') : ''));
    for (const v of d.versions) {
      const c = v.change, parts = [];
      if (c?.added?.length) parts.push(c.added.length + ' added'); if (c?.removed?.length) parts.push(c.removed.length + ' removed');
      const alt = (c?.changed || []).filter(x => x.alteredAfterClosure).length; if (c?.changed?.length) parts.push(c.changed.length + ' changed' + (alt ? ' (' + alt + ' ALTERED AFTER CLOSURE)' : ''));
      lines.push('   v' + v.version + ' ' + v.builtAt + (v.provisional ? ' provisional' : '') + ': ' + (c?.kind === 'first' ? 'first manifest' : c?.kind === 'day removed' ? 'day removed' : parts.join(', ') || 'no change') + (v.checkedAt ? ' · last checked ' + v.checkedAt : ''));
    }
  }
  return lines.join('\n');
}

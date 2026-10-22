// The verified-read cache kept across desk restarts (perf/reopen-desk).
//
// verifyReadIdentity (recorder.mjs) checks that the recording still holds exactly the bytes a checkpoint or keyframe was
// built from: every read prefix is hashed again unless the cache says that file, at that prefix length, was already found
// (or read and hashed) with that SHA-256 while it had the size and modification time it still has. The desk filled the
// cache during a run (DeskService.rememberReads, perf/seek-under-load), but it started empty after every restart, so the
// first exact reopen of a desk start re-hashed the whole day it depends on (≈ 0.6–0.9 GB for a 12-instrument day) on the
// threadpool — 9.4 s on Kevin's desk 45 s after a start, while start-up work held the threadpool.
//
// The entries are the same either way: file|prefix bytes → { size, mtimeMs, sha256 } of a file that cannot have changed
// since (closed hours; rememberReads' rules), used only while the file's size and modification time are still those. A
// change to a recording file changes its size or modification time (the recorder never rewrites a segment: it only
// creates new ones), so a cached entry for a changed file never matches. Saved as JSON beside the desk's other state
// (<runtime>/desk/verified-reads.json), file paths relative to the recording root, written atomically (temporary file +
// rename); a missing, unreadable or foreign file is an empty cache — the check then hashes, as before.
import { readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises';
import { dirname, join, relative, isAbsolute, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

export const VERIFIED_READS_VERSION = 1;
/** Most entries kept (newest last); one per segment file and prefix length a replay read. */
export const VERIFIED_READS_MAX = 100_000;

/** Entries of a saved cache for recording root `store` as [key, value] pairs for the identity cache Map (empty when none). */
export async function loadVerifiedReads(path, store) {
  let saved;
  try { saved = JSON.parse(await readFile(path, 'utf8')); } catch { return []; }
  if (saved?.version !== VERIFIED_READS_VERSION || !Array.isArray(saved.entries)) return [];
  const out = [];
  for (const e of saved.entries) {
    if (!Array.isArray(e) || e.length !== 5) continue;
    const [rel, bytes, size, mtimeMs, sha256] = e;
    if (typeof rel !== 'string' || !rel || isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) continue;
    if (!Number.isInteger(bytes) || !Number.isFinite(size) || !Number.isFinite(mtimeMs) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) continue;
    out.push([join(store, ...rel.split('/')) + '|' + bytes, { size, mtimeMs, sha256 }]);
  }
  return out.slice(-VERIFIED_READS_MAX);
}
/** Save the identity cache (`cache`: Map of file|bytes → { size, mtimeMs, sha256 }) for recording root `store`. */
export async function saveVerifiedReads(path, store, cache) {
  const entries = [];
  for (const [k, v] of cache) {
    const bar = k.lastIndexOf('|'); if (bar < 0) continue;
    const file = k.slice(0, bar), bytes = Number(k.slice(bar + 1)), rel = relative(store, file);
    if (!rel || isAbsolute(rel) || rel.startsWith('..')) continue; // not a file of this recording root
    if (!Number.isInteger(bytes) || !v || !Number.isFinite(v.size) || !Number.isFinite(v.mtimeMs) || typeof v.sha256 !== 'string') continue;
    entries.push([rel.split(sep).join('/'), bytes, v.size, v.mtimeMs, v.sha256]);
  }
  const body = JSON.stringify({ version: VERIFIED_READS_VERSION, entries: entries.slice(-VERIFIED_READS_MAX) });
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, body); await rename(temp, path); } catch (e) { await unlink(temp).catch(() => {}); throw e; }
  return entries.length;
}

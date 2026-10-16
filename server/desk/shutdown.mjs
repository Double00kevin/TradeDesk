// Desk shutdown outcome, handed from the hub to the launcher (GPT FIX7 review). The hub's process going away
// proves nothing about the recorder or the Rithmic bridge, so stop() records what DeskService.stop() actually
// reported in runtime/desk/shutdown-result.json:
//   { version: 1, requestId, pid, startedAt, state: 'stopping' }            written before the desk stops
//   { ..., state: 'stopped', ok, errors: [...], report, finishedAt }         written after it stopped (or failed)
// The launcher sends a fresh request id with its shutdown request and accepts only a result carrying that id and
// the pid of the desk it asked (an older result is stale). Both writes are atomic (temporary file + rename). If a
// write fails the launcher finds no current result and reports the outcome as unknown.
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const SHUTDOWN_RESULT = 'shutdown-result.json';
/** A launcher's shutdown request id: 8–64 letters, digits or dashes (a GUID). */
export const validRequestId = id => typeof id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(id);

async function put(dir, value) {
  const path = join(dir, SHUTDOWN_RESULT), temp = path + '.' + randomUUID() + '.tmp';
  try { await mkdir(dir, { recursive: true }); await writeFile(temp, JSON.stringify(value, null, 2)); await rename(temp, path); }
  catch (e) { await unlink(temp).catch(() => {}); throw e; }
}

/**
 * Stop the desk and record the outcome in `dir` (runtime/desk). Never rejects: returns the result, with
 * `recorded: false` when it could not be written (the error is logged).
 */
export async function stopDeskRecorded({ desk, dir, requestId, pid = process.pid, now = () => new Date().toISOString(), log = m => console.error(m) }) {
  const base = { version: 1, requestId, pid, startedAt: now() };
  let recorded = true;
  try { await put(dir, { ...base, state: 'stopping' }); } catch (e) { recorded = false; log('[desk] shutdown result not recorded (' + (e.code || e.message) + ')'); }
  let outcome;
  try { outcome = { ok: true, errors: [], report: (await desk.stop()) ?? null }; }
  catch (e) { outcome = { ok: false, errors: Array.isArray(e?.failures) && e.failures.length ? e.failures : [String(e?.message || e)], report: e?.report ?? null }; }
  const result = { ...base, state: 'stopped', ...outcome, finishedAt: now() };
  try { await put(dir, result); } catch (e) { recorded = false; log('[desk] shutdown result not recorded (' + (e.code || e.message) + ')'); }
  return { ...result, recorded };
}

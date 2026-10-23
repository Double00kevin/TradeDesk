// Desk-state backup and restore (row Backup and recovery; docs/DEFINITIONS.md#desk-backup, P1).
//
//   node scripts/desk/backup.mjs backup  <folder> [--include-recordings] [--runtime <dir>] [--no-verify]
//   node scripts/desk/backup.mjs verify  <backup folder>
//   node scripts/desk/backup.mjs restore <backup folder> [--exact] [--runtime <dir>] [--port <n>]
//
// (TradeDesk.cmd backup | backup-verify | restore.) No default folder: the folder is always given and must exist. A backup
// is a new subfolder TradeDesk-backup-<UTC stamp> with files/<runtime path> and manifest.json (SHA-256 of every file copied),
// verified by restoring it into an empty scratch runtime and comparing hashes. A restore is refused while the desk runs and
// first backs up (and verifies) every desk-state file it could replace into runtime/backups/pre-restore-<UTC stamp>.
// Credentials, logs, process files and rebuilt caches are never included; recordings only when asked.

import { readdir, readFile, writeFile, rename, mkdir, stat, rm, mkdtemp } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, dirname, resolve, relative, sep, isAbsolute } from 'node:path';
import { tmpdir, hostname } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deskCommit } from '../../server/desk/provenance.mjs';

export const BACKUP_FORMAT = 1;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Top-level desk/ files that are desk state (P1). */
const DESK_FILE = /^(?:(?:settings|replays|journal|alerts|patterns|browser-state|em-calibration)(?:\.[A-Za-z0-9_-]+)*\.json|alerts-log\.ndjson)$/;
/** Folders kept whole (P1); recordings only with includeRecordings. */
export const STATE_DIRS = ['desk/workspaces', 'desk/journal-imports', 'desk/journal-media', 'desk/provenance', 'tools', 'tool-store', 'tool-backups'];
export const RECORDING_DIRS = ['live-store', 'options-chains'];
const TRANSIENT = /(\.tmp|\.part)$/i;
const posix = p => p.split(sep).join('/');

/** True when a runtime-relative posix path is desk state under these rules (also guards paths read from a manifest). */
export function isDeskStatePath(path, { includeRecordings = false } = {}) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\\') || path.split('/').some(p => !p || p === '.' || p === '..')) return false;
  if (TRANSIENT.test(path) || path.includes('/.uploads/') || /(^|\/)control\.token$/.test(path) || path.startsWith('desk/bin/')) return false;
  const parts = path.split('/');
  if (parts[0] === 'desk' && parts.length === 2) return DESK_FILE.test(parts[1]);
  const dirs = includeRecordings ? [...STATE_DIRS, ...RECORDING_DIRS] : STATE_DIRS;
  return dirs.some(d => path.startsWith(d + '/'));
}

async function walk(root, rel, out) {
  let entries; try { entries = await readdir(join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) await walk(root, r, out); else if (e.isFile()) out.push(r);
  }
}
/** Desk-state files of a runtime (runtime-relative posix paths, sorted). */
export async function deskStateFiles(runtime, { includeRecordings = false } = {}) {
  const out = [];
  for (const e of await readdir(join(runtime, 'desk'), { withFileTypes: true }).catch(() => [])) if (e.isFile() && isDeskStatePath('desk/' + e.name)) out.push('desk/' + e.name);
  for (const d of includeRecordings ? [...STATE_DIRS, ...RECORDING_DIRS] : STATE_DIRS) await walk(runtime, d, out);
  return [...new Set(out.filter(p => isDeskStatePath(p, { includeRecordings })))].sort();
}

export async function sha256File(file) {
  const h = createHash('sha256'); let bytes = 0;
  for await (const c of createReadStream(file, { highWaterMark: 1 << 20 })) { h.update(c); bytes += c.length; }
  return { sha256: h.digest('hex'), bytes };
}
/** Copy src → dst (new file; via temp and rename), hashing the bytes copied; retried when src changed during the copy. */
async function copyHashed(src, dst, tries = 3) {
  await mkdir(dirname(dst), { recursive: true });
  for (let k = 1; ; k++) {
    const before = await stat(src), temp = dst + '.' + randomUUID() + '.tmp', h = createHash('sha256'); let bytes = 0;
    await new Promise((res, rej) => {
      const r = createReadStream(src, { highWaterMark: 1 << 20 }), w = createWriteStream(temp, { flags: 'wx' });
      r.on('data', c => { h.update(c); bytes += c.length; }); r.on('error', rej); w.on('error', rej); w.on('finish', res); r.pipe(w);
    });
    const after = await stat(src);
    if (after.size === before.size && after.mtimeMs === before.mtimeMs && bytes === after.size) { await rename(temp, dst); return { sha256: h.digest('hex'), bytes, mtimeMs: before.mtimeMs }; }
    await rm(temp, { force: true });
    if (k >= tries) throw Error('changed while being copied (' + tries + ' tries): ' + src);
  }
}
const stamp = (ms = Date.now()) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
async function newDir(parent, base) {
  for (let n = 1; ; n++) { const d = join(parent, n === 1 ? base : base + '-' + n); try { await mkdir(d); return d; } catch (e) { if (e.code !== 'EEXIST') throw e; } }
}
const inside = (child, parent) => { const r = relative(resolve(parent), resolve(child)); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

/**
 * Back up a runtime's desk state into a new subfolder of `folder` (which must exist). Returns { dir, manifest, verify }.
 * `internal`: the restore's own pre-restore backup (inside the runtime's backups/ folder).
 */
export async function backup(runtime, folder, { includeRecordings = false, verify = true, now = Date.now(), internal = false, log = () => {} } = {}) {
  if (!folder) throw Error('Name the backup folder (no default): TradeDesk.cmd backup <folder>');
  const parent = resolve(folder), st = await stat(parent).catch(() => null);
  if (!st?.isDirectory()) throw Error('The backup folder does not exist: ' + parent + ' (create it first; nothing was written)');
  if (!internal && inside(parent, runtime)) throw Error('The backup folder is inside the desk runtime (' + resolve(runtime) + '); choose a folder outside it');
  const paths = await deskStateFiles(runtime, { includeRecordings });
  const dir = await newDir(parent, (internal ? 'pre-restore-' : 'TradeDesk-backup-') + stamp(now)), files = [], problems = [];
  for (const p of paths) {
    try { files.push({ path: p, ...(await copyHashed(join(runtime, ...p.split('/')), join(dir, 'files', ...p.split('/')))) }); }
    catch (e) { if (e.code === 'ENOENT') continue; problems.push({ path: p, error: String(e.message || e) }); } // removed since listed: not desk state any more
  }
  const manifest = { format: BACKUP_FORMAT, createdAt: new Date(now).toISOString(), deskCommit: await deskCommit(REPO), host: hostname(), runtime: resolve(runtime), includeRecordings,
    files, problems, totals: { files: files.length, bytes: files.reduce((a, f) => a + f.bytes, 0) },
    excluded: 'credentials (desk/bin, control.token), logs, process files, caches (verified-reads, replay-checkpoints, live-store-derived), temporary files' + (includeRecordings ? '' : ', recordings and option-chain captures (--include-recordings)') };
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1), { flag: 'wx' });
  log('Backed up ' + files.length + ' files (' + (manifest.totals.bytes / 1048576).toFixed(1) + ' MB) to ' + dir + (problems.length ? '; ' + problems.length + ' not copied' : ''));
  let v = null;
  if (verify) { v = await verifyByScratchRestore(dir); await writeFile(join(dir, 'verify.json'), JSON.stringify(v, null, 1), { flag: 'wx' }); log(v.text); }
  return { dir, manifest, verify: v, ok: !problems.length && (!v || v.ok) };
}

async function readManifest(dir) {
  const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  if (m.format !== BACKUP_FORMAT || !Array.isArray(m.files)) throw Error('Not a TradeDesk backup (format ' + m.format + '): ' + dir);
  for (const f of m.files) if (!isDeskStatePath(f.path, { includeRecordings: m.includeRecordings }) || !/^[0-9a-f]{64}$/.test(f.sha256)) throw Error('The backup manifest names a path outside desk state: ' + f.path);
  return m;
}
/** Compare files under `root` (runtime layout) with a manifest: [{ path, ok, why }]. */
async function compare(root, files) {
  const out = [];
  for (const f of files) {
    const got = await sha256File(join(root, ...f.path.split('/'))).catch(e => ({ error: e.code || String(e.message) }));
    out.push(got.error ? { path: f.path, ok: false, why: 'missing (' + got.error + ')' } : got.sha256 !== f.sha256 || got.bytes !== f.bytes ? { path: f.path, ok: false, why: 'hash or size differs' } : { path: f.path, ok: true });
  }
  return out;
}
/** Re-check a backup's copied files against its manifest (TradeDesk.cmd backup-verify). */
export async function verifyBackup(dir) {
  const m = await readManifest(dir), r = await compare(join(dir, 'files'), m.files), bad = r.filter(x => !x.ok);
  return { ok: !bad.length, checked: r.length, bad, text: bad.length ? 'Backup does NOT verify: ' + bad.length + ' of ' + r.length + ' files differ (' + bad.slice(0, 5).map(b => b.path + ': ' + b.why).join('; ') + ')' : 'Backup verifies: ' + r.length + ' of ' + r.length + ' files match the manifest' };
}
async function writeFiles(dir, runtime, files) {
  for (const f of files) {
    const dst = join(runtime, ...f.path.split('/')), temp = dst + '.' + randomUUID() + '.tmp';
    await mkdir(dirname(dst), { recursive: true });
    await new Promise((res, rej) => { const r = createReadStream(join(dir, 'files', ...f.path.split('/'))), w = createWriteStream(temp, { flags: 'wx' }); r.on('error', rej); w.on('error', rej); w.on('finish', res); r.pipe(w); });
    await rename(temp, dst);
  }
}
/** The verification part of every backup: restore into a new empty scratch runtime and compare every hash. */
export async function verifyByScratchRestore(dir) {
  const m = await readManifest(dir), scratch = await mkdtemp(join(tmpdir(), 'tradedesk-restore-check-'));
  try {
    await writeFiles(dir, scratch, m.files);
    const r = await compare(scratch, m.files), bad = r.filter(x => !x.ok);
    return { ok: !bad.length, checkedAt: new Date().toISOString(), restored: r.length, equal: r.length - bad.length, bad,
      text: bad.length ? 'Backup verification FAILED: ' + bad.length + ' of ' + r.length + ' restored files differ' : 'Backup verified: restored into a scratch runtime, ' + r.length + ' of ' + r.length + ' hashes equal' };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

/** True when a desk answers its health check on 127.0.0.1:port. */
export async function deskRunning(port = Number(process.env.TRADEDESK_PORT) || 8740) {
  try { const r = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(1500) }); const j = await r.json().catch(() => null); return Boolean(j); } catch { return false; }
}
/** The restored browser mirror's marker (hub announces it; docs/DEFINITIONS.md#desk-backup). Not part of the backup set. */
export const restoreMarkerPath = runtime => join(runtime, 'desk', 'browser-restore.json');

/**
 * Restore a backup into a runtime. Refused while a desk answers on `port`, and when the backup does not verify. Every
 * desk-state file there now is first backed up (and verified) to runtime/backups/pre-restore-<stamp>. `exact`: files not
 * in the backup are removed (after that backup); otherwise kept. Returns { ok, preRestore, restored, kept, removed, text }.
 */
export async function restore(dir, runtime, { exact = false, port, now = Date.now(), log = () => {}, running = deskRunning } = {}) {
  dir = resolve(dir);
  const m = await readManifest(dir), v = await verifyBackup(dir);
  if (!v.ok) throw Error(v.text + ' — nothing was restored');
  if (await running(port)) throw Error('The desk is running: stop it first (TradeDesk.cmd stop), then restore. Nothing was restored.');
  await mkdir(runtime, { recursive: true });
  const current = await deskStateFiles(runtime, { includeRecordings: m.includeRecordings }), wanted = new Set(m.files.map(f => f.path));
  let pre = null;
  if (current.length) {
    await mkdir(join(runtime, 'backups'), { recursive: true });
    pre = await backup(runtime, join(runtime, 'backups'), { includeRecordings: m.includeRecordings, internal: true, now, log });
    if (!pre.ok) throw Error('The backup of the current desk state did not verify (' + (pre.verify?.text || pre.manifest.problems.length + ' files not copied') + '); nothing was restored');
  }
  await writeFiles(dir, runtime, m.files);
  const extra = current.filter(p => !wanted.has(p)), removed = [];
  if (exact) for (const p of extra) { await rm(join(runtime, ...p.split('/')), { force: true }); removed.push(p); }
  if (m.files.some(f => f.path === 'desk/browser-state.json')) // the desk windows take the restored browser state on their next connection
    await writeFile(restoreMarkerPath(runtime), JSON.stringify({ id: randomUUID(), at: new Date(now).toISOString(), from: dir, sha256: m.files.find(f => f.path === 'desk/browser-state.json').sha256 }));
  const after = await compare(runtime, m.files), bad = after.filter(x => !x.ok);
  const text = (bad.length ? 'Restore FAILED its check: ' + bad.length + ' of ' + after.length + ' files differ' : 'Restored ' + after.length + ' of ' + after.length + ' files, hashes equal the backup')
    + (pre ? '; the replaced desk state is kept in ' + pre.dir : '; nothing was there to replace')
    + (extra.length ? (exact ? '; ' + removed.length + ' files not in the backup removed (kept in the pre-restore backup)' : '; ' + extra.length + ' files not in the backup kept') : '');
  log(text);
  return { ok: !bad.length, preRestore: pre?.dir || null, restored: after.length, bad, kept: exact ? [] : extra, removed, text };
}

// ---- command line ----------------------------------------------------------------------------------------------------
async function main(argv) {
  const [verb, target, ...rest] = argv, flag = f => rest.includes(f) || argv.includes(f);
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const runtime = resolve(opt('--runtime') || join(REPO, 'runtime')), log = t => console.log(t);
  if (!target || target.startsWith('--')) throw Error('Usage: backup <folder> [--include-recordings] | backup-verify <backup folder> | restore <backup folder> [--exact]');
  if (verb === 'backup') { const r = await backup(runtime, target, { includeRecordings: flag('--include-recordings'), verify: !flag('--no-verify'), log }); if (r.manifest.problems.length) for (const p of r.manifest.problems) console.log('  not copied: ' + p.path + ' (' + p.error + ')'); return r.ok ? 0 : 2; }
  if (verb === 'verify' || verb === 'backup-verify') { const v = await verifyBackup(resolve(target)); log(v.text); if (v.ok) { const s = await verifyByScratchRestore(resolve(target)); log(s.text); return s.ok ? 0 : 2; } return 2; }
  if (verb === 'restore') { const r = await restore(target, runtime, { exact: flag('--exact'), port: Number(opt('--port')) || undefined, log }); return r.ok ? 0 : 2; }
  throw Error('Unknown verb ' + verb + ' (backup | backup-verify | restore)');
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error('TradeDesk backup: ' + (e.message || e)); process.exitCode = 1; });
}

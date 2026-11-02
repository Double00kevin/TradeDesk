// Browser-state writer (server/desk/browser-state.mjs), Monday batch item 4 (docs/handoff/2026-11-02-monday-findings.md):
// the atomic write leaves no temporary file behind when it fails, writes run one at a time with a burst coalesced into
// one file write, and the start-up sweep removes only old browser-state.json.*.tmp files. Every test works in its own
// temporary directory, never the live runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, utimes, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserState, TEMP_SWEEP_AGE_MS } from '../server/desk/browser-state.mjs';

const KEYS = n => ({ 'tradedesk.desk.workspace.v3': JSON.stringify({ charts: [], n }) });
const temps = async dir => (await readdir(dir)).filter(n => /\.tmp$/.test(n));
const fresh = async () => { const base = await mkdtemp(join(tmpdir(), 'td-bstate-w-')); const logged = []; return { base, logged, bs: new BrowserState(base, { log: s => logged.push(s) }) }; };

test('a failed rename leaves no temporary file and is logged once', async () => {
  const { base, logged, bs } = await fresh();
  try {
    // The target name is taken by a directory holding a file: the rename of the temporary file onto it fails on every platform.
    await mkdir(join(base, 'desk', 'browser-state.json'), { recursive: true });
    await writeFile(join(base, 'desk', 'browser-state.json', 'blocker'), 'x');
    await assert.rejects(bs.save(KEYS(1)), e => typeof e.code === 'string', 'the failure reaches the caller (the hub answers the window with an error)');
    assert.deepEqual(await temps(join(base, 'desk')), [], 'no browser-state.json.<uuid>.tmp left behind');
    assert.ok((await stat(join(base, 'desk', 'browser-state.json'))).isDirectory(), 'nothing else touched');
    assert.equal(logged.length, 1); assert.match(logged[0], /^\[desk\] browser state: write of browser-state\.json failed \([A-Z]+\); temporary file removed; the window saves again in 30 s$/);
    // A second failure inside the same minute is counted, not logged again.
    await assert.rejects(bs.save(KEYS(2)));
    assert.equal(logged.length, 1); assert.equal(bs.failures, 2); assert.equal(bs.failSkipped, 1);
    assert.deepEqual(await temps(join(base, 'desk')), []);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('overlapping writes: one at a time, one browser-state.json, no temporary file, the last keys win', async () => {
  const { base, bs } = await fresh();
  try {
    let runs = 0; const writeNow = bs.writeNow.bind(bs); bs.writeNow = (p, v) => { runs++; return writeNow(p, v); };
    // Two saves in flight at once: the second is asked while the first is being written.
    const first = bs.save(KEYS(1)); await new Promise(r => setImmediate(r)); const second = bs.save(KEYS(2));
    await Promise.all([first, second]);
    assert.deepEqual((await readdir(join(base, 'desk'))).sort(), ['browser-state.json'], 'exactly one file, no temp');
    assert.deepEqual(JSON.parse(await readFile(join(base, 'desk', 'browser-state.json'), 'utf8')).keys, KEYS(2));
    assert.equal(runs, 2, 'the second write waited for the first and then ran');
    // A burst asked for in one turn: the waiting write takes the newest value, one file write for the three saves.
    runs = 0;
    await Promise.all([bs.save(KEYS(3)), bs.save(KEYS(4)), bs.save(KEYS(5))]);
    assert.equal(runs, 1, 'one file write for a burst');
    assert.deepEqual(JSON.parse(await readFile(join(base, 'desk', 'browser-state.json'), 'utf8')).keys, KEYS(5));
    assert.deepEqual(await temps(join(base, 'desk')), []);
    // The chain goes on after a failure: a write after one that failed still lands.
    bs.writeNow = () => Promise.reject(Object.assign(Error('disk gone'), { code: 'ENOSPC' }));
    await assert.rejects(bs.save(KEYS(6)));
    bs.writeNow = writeNow;
    // A failure before the temporary file exists (the folder cannot be created) says nothing about a temporary file.
    const blocked = new BrowserState(join(base, 'blocked'), { log: s => logs.push(s) }), logs = [];
    await writeFile(join(base, 'blocked'), 'a file where the runtime folder should be');
    await assert.rejects(blocked.save(KEYS(8)));
    assert.equal(logs.length, 1); assert.match(logs[0], /^\[desk\] browser state: write of browser-state\.json failed \([A-Z]+\); the window saves again in 30 s$/);
    await bs.save(KEYS(7));
    assert.deepEqual(JSON.parse(await readFile(join(base, 'desk', 'browser-state.json'), 'utf8')).keys, KEYS(7));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('start-up sweep removes only browser-state.json.*.tmp files older than an hour', async () => {
  const { base, logged, bs } = await fresh();
  try {
    const dir = join(base, 'desk'); await mkdir(dir, { recursive: true });
    const now = Date.now(), old = new Date(now - 2 * TEMP_SWEEP_AGE_MS), young = new Date(now - TEMP_SWEEP_AGE_MS / 2);
    const put = async (name, at) => { await writeFile(join(dir, name), '{}'); await utimes(join(dir, name), at, at); };
    const oldTemps = ['browser-state.json.5faacf9e-9a80-488d-8290-2297b7963590.tmp', 'browser-state.json.10c4a862-0af4-4ff8-b12e-4b3a24491c46.tmp', 'browser-state.json.x.tmp'];
    for (const n of oldTemps) await put(n, old);
    await put('browser-state.json.9f1e2d3c-0000-4000-8000-000000000001.tmp', young); // could belong to a write in progress
    const keep = ['browser-state.json', 'browser-restore.json', 'browser-state.pre-restore-5faacf9e-9a80-488d-8290-2297b7963590.json', 'settings.json.1234.abcd.tmp', 'other.tmp', 'browser-state.json.bak'];
    for (const n of keep) await put(n, old);
    await mkdir(join(dir, 'browser-state.json.dir.tmp')); await writeFile(join(dir, 'browser-state.json.dir.tmp', 'inside'), 'x'); await utimes(join(dir, 'browser-state.json.dir.tmp'), old, old);
    const r = await bs.sweep({ now });
    assert.deepEqual(r, { removed: 3, kept: 1, failed: 0 }, 'three old temps removed; the young one kept and counted; the directory left alone and not counted');
    const left = (await readdir(dir)).sort();
    assert.deepEqual(left, [...keep, 'browser-state.json.9f1e2d3c-0000-4000-8000-000000000001.tmp', 'browser-state.json.dir.tmp'].sort());
    assert.equal(logged.length, 1); assert.match(logged[0], /^\[desk\] browser state: removed 3 leftover temporary file\(s\) older than 60 min from .* \(1 younger one\(s\) kept\)$/);
    // Nothing old left: a second sweep removes nothing and says nothing.
    assert.deepEqual(await bs.sweep({ now }), { removed: 0, kept: 1, failed: 0 }); assert.equal(logged.length, 1);
    // No desk folder yet (first start): nothing to do, no error.
    assert.deepEqual(await new BrowserState(join(base, 'none')).sweep(), { removed: 0, kept: 0, failed: 0 });
  } finally { await rm(base, { recursive: true, force: true }); }
});

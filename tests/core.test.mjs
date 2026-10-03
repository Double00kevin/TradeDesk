import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { sma, aggregate, findGaps, syntheticDataset, validateDataset } from '../src/math.mjs';
import { catalog, validateManifest } from '../server/catalog.mjs';
test('Independent expected SMA values and invalid periods', () => {
  const bars = [10, 20, 30, 40].map((close, time) => ({ time, close }));
  assert.deepEqual(sma(bars, 3), [{ time: 2, value: 20 }, { time: 3, value: 30 }]);
  assert.deepEqual(sma(bars, 0), []); assert.deepEqual(sma(bars, 5), []);
});
test('Time aggregation has independent OHLCV expectations and does not fill gaps', () => {
  const bars = [{ time: 600, open: 10, high: 14, low: 9, close: 12, volume: 2 }, { time: 660, open: 12, high: 13, low: 8, close: 9, volume: 3 }, { time: 960, open: 8, high: 10, low: 7, close: 10, volume: 4 }];
  assert.deepEqual(aggregate(bars, 300), [{ time: 600, open: 10, high: 14, low: 8, close: 9, volume: 5 }, { time: 900, open: 8, high: 10, low: 7, close: 10, volume: 4 }]);
  assert.deepEqual(findGaps(bars), [{ after: 660, missing: 4 }]);
});
test('Dataset rejects duplicates, invalid OHLC, and non-finite data', () => {
  assert.equal(validateDataset(syntheticDataset()).kind, 'synthetic');
  const duplicate = syntheticDataset(); duplicate.bars[1].time = duplicate.bars[0].time;
  assert.throws(() => validateDataset(duplicate), /unordered/);
  const bad = syntheticDataset(); bad.bars[0].high = 0; assert.throws(() => validateDataset(bad));
  const infinite = syntheticDataset(); infinite.bars[0].volume = Infinity; assert.throws(() => validateDataset(infinite));
});
test('Replay delivers every ordered bar, increments epochs after seek, and cleans up', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tradedesk-replay-'));
  try {
    const source = (await readFile(new URL('../src/replay.ts', import.meta.url), 'utf8')).replace("'./math.mjs'", JSON.stringify(new URL('../src/math.mjs', import.meta.url).href));
    const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    await writeFile(join(root, 'replay.mjs'), output);
    const { Replay } = await import(pathToFileURL(join(root, 'replay.mjs')));
    const replay = new Replay(syntheticDataset()); replay.seek(1); const events = []; const off = replay.subscribeEvents(e => events.push(e));
    replay.step(); replay.step(); replay.step();
    assert.deepEqual(events.map(e => e.sequence), [1, 2, 3]); assert.deepEqual(events.map(e => e.bar.time), syntheticDataset().bars.slice(1, 4).map(b => b.time));
    const epoch = events[0].epoch; replay.seek(10); replay.step(); assert.equal(events.at(-1).sequence, 1); assert.ok(events.at(-1).epoch > epoch);
    off(); replay.dispose(); assert.equal(replay.diagnostics().eventSubscribers, 0); assert.equal(replay.diagnostics().timer, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('Catalog hashes bundles, rejects incompatible versions and invalid paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tradedesk-catalog-'));
  try {
    const good = JSON.parse(await readFile(new URL('../tools/session-summary/manifest.json', import.meta.url)));
    await mkdir(join(root, good.id)); await writeFile(join(root, good.id, 'manifest.json'), JSON.stringify(good)); await writeFile(join(root, good.id, 'bundle.js'), 'export function mount() {}');
    await mkdir(join(root, 'incompatible')); await writeFile(join(root, 'incompatible', 'manifest.json'), JSON.stringify({ ...good, id: 'incompatible', apiVersion: 99 }));
    const result = await catalog(root); assert.equal(result.tools.length, 1); assert.equal(result.tools[0].sha256.length, 64); assert.match(result.rejected[0].reason, /Unsupported/);
    assert.throws(() => validateManifest({ ...good, entry: '../escape.js' })); assert.throws(() => validateManifest({ ...good, id: '../escape' }));
  } finally { await rm(root, { recursive: true, force: true }); }
});

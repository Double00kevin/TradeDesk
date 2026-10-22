// F15.05 / F16.02 hub2 (item 10): (a) the journal keeps the costed part of a Pattern Builder "Send to journal" and the
// panel shows it beside the no-cost part, labelled hypothetical; (b) original import files over 8 MB are archived through
// a chunked, write-once upload with size and SHA-256 checks, byte-identical. Rules: docs/JOURNAL.md#analysis-costed and
// #provenance. Expected values are worked by hand from docs/BACKTEST.md (example "quantity 5, touch, bar 3 with 1 at 100"
// → partial 3) and, for rows, from the panel's own CSV reader (parseCsvRecords), never from the store under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, utimes, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import './helpers/ts.mjs';
import { Tape } from '../src/core/tape.mjs';
import { DEFAULT_COSTS, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { readJournal, deleteJournalData, SOURCE_CHUNK_BYTES, MAX_UPLOAD_BYTES } from '../server/desk/journal-store.mjs';
import { DeskService } from '../server/desk/service.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const B = await import('../src/desk/backtest.ts');
const J = await import('../src/desk/journal.ts');
const sha = b => createHash('sha256').update(b).digest('hex');
const runtimeDir = () => mkdtemp(join(tmpdir(), 'td-journal-hub2-'));
/** The desk's real request path (DeskService.clientMessage → journalRequest); every message's size is recorded. */
function deskCall(runtime, sizes = []) {
  const call = async msg => { const text = JSON.stringify({ rid: 1, ...msg }); sizes.push(text.length); const out = []; await DeskService.prototype.clientMessage.call({ runtime }, { send: r => out.push(r) }, text); return out[0]; };
  const request = async (op, m = {}) => { const r = await call({ op, ...m }); if (!r.ok) throw Error(r.error); return r; };
  return { call, request };
}

// ---- 10a: costed part of an analysis record ---------------------------------------------------------------------------
const M = 60e6, T0 = Date.UTC(2026, 9, 12, 14, 30) * 1000;
// docs/BACKTEST.md example, bar 3 instead 100–104 with 1 traded at 100: quantity 5 on touch fills 2 (bar 2) + 1 (bar 3).
const PARTIAL = [[[99, 1, -1], [100, 1, 1]], [[101, 1, 1], [103, 1, 1], [102, 1, -1]], [[102, 1, 1], [100, 1, -1], [100, 1, 0], [101, 1, 1]], [[100, 1, -1], [104, 2, 1]], [[105, 1, 1]]];
function barsOf(spec) {
  const tape = new Tape();
  spec.forEach((trades, b) => trades.forEach(([tick, size, side], k) => tape.push(T0 + b * M + (k + 1) * 1e6, tick, size, side, 0)));
  const builder = new BarBuilder({ kind: 'time', seconds: 60 }, T0, 'CME'); builder.update(tape);
  return builder.bars;
}
const closeIs = v => ({ version: PATTERN_VERSION, name: 'At 100', trigger: 'every', expr: { k: 'cmp', op: '==', a: { k: 'field', f: 'close' }, b: { k: 'num', v } } });
const inst = { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 };
const record = () => B.snapshotRecord(B.freezeRun({ rule: closeIs(100), resolveRule: () => null, ruleName: 'At 100', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst, spec: '1m',
  opts: { direction: 1, horizon: 3, minGap: 1, costs: { ...DEFAULT_COSTS, quantity: 5, slippageTicks: 1, feePerUnit: 2 }, tickValue: B.tickValueOf(0.25, 50) }, ctx: { sessionOf: () => 1, periodUs: M }, bars: barsOf(PARTIAL), now: 1 }));

test('10a: Send to journal keeps the costed part (settings, partial fills, fill prices, fees, value) and it round-trips', async () => {
  const runtime = await runtimeDir(), { request, call } = deskCall(runtime);
  try {
    const rec = record();
    // Hand-worked: entry fill 100 + 1 = 101, exit fill close 104 − 1 = 103, gross 2 ticks; fees 2 × 2.00 × 3 = 12.00;
    // value 2 × 12.50 × 3 − 12 = 63.00; net ticks per unit 2 − 4 ÷ 12.50 = 1.68. No-cost: 104 − 100 = +4 ticks.
    assert.deepEqual(rec.hits.map(h => [h.ticks, h.costed]), [[4, { status: 'partial', reason: null, quantity: 5, filled: 3, fills: [[T0 + 2 * M, 2], [T0 + 3 * M, 1]], entryFillTick: 101, exitFillTick: 103,
      grossTicks: 2, netTicks: 1.68, fees: 12, value: 63, mfeTicks: 0, maeTicks: 0 }]]);
    const saved = (await request('journal-analysis-save', { record: JSON.parse(JSON.stringify(rec)) })).record;
    const back = (await request('journal-get')).analysis[0];
    assert.deepEqual(back, saved, 'the saved record is what journal-get returns');
    assert.deepEqual([back.hypothetical, back.label, back.tickValue, back.costs], [true, 'analysis — no fills', 12.5, { version: 1, quantity: 5, feePerUnit: 2, feeBasis: 'per side', slippageTicks: 1, slippageBasis: 'per fill', fill: 'touch', delayBars: 0 }]);
    assert.deepEqual(back.hits[0].costed, rec.hits[0].costed, 'per-hit costed part kept exactly');
    assert.deepEqual([back.costedResults.counts.partial, back.costedResults.counts.filled, back.costedResults.all.units, back.costedResults.all.totalValue, back.costedResults.all.totalFees, back.costedResults.all.avgTicks, back.costedResults.all.medianTicks],
      [1, 0, 3, 63, 12, 1.68, 1.68]);
    assert.deepEqual([back.results.all.hits, back.results.all.totalTicks], [1, 4], 'the no-cost part beside it, unchanged');
    // Inconsistent costed parts are refused; nothing is saved.
    const bad = JSON.parse(JSON.stringify(rec)); bad.hits[0].costed.filled = 5;
    assert.match((await call({ op: 'journal-analysis-save', record: bad })).error, /says partial with 5 of 5 filled/);
    const bad2 = JSON.parse(JSON.stringify(rec)); bad2.hits[0].costed.fills = [[null, 1]];
    assert.match((await call({ op: 'journal-analysis-save', record: bad2 })).error, /do not add up/);
    assert.equal((await readJournal(runtime)).analysis.length, 1);
    // A record without costs (sent before step 7a) still saves and shows no costed part.
    const plain = await request('journal-analysis-save', { record: { ...JSON.parse(JSON.stringify(rec)), costs: null, costedResults: null, tickValue: null, hits: rec.hits.map(({ costed, ...h }) => h) } });
    assert.deepEqual([plain.record.costs, plain.record.hits[0].costed, J.analysisCosted(plain.record)], [null, undefined, null]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('10a: the journal panel shows the costed part beside the no-cost one, labelled hypothetical (real panel, fake DOM)', async () => {
  const runtime = await runtimeDir(), { request } = deskCall(runtime);
  const { installFakeDom } = await import('./helpers/fake-dom.mjs');
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { createJournalPanel } = await import('../src/desk/panels/journal-panel.ts');
  try {
    await request('journal-analysis-save', { record: JSON.parse(JSON.stringify(record())) });
    const saved = await request('journal-get');
    const ctx = { conn: { request: op => Promise.resolve(op === 'journal-get' ? structuredClone(saved) : {}) }, stores: { stores: new Map(), status: { markets: [] }, onStatus: () => () => {} }, setMarkers() {}, replayOf: () => null };
    const panel = createJournalPanel(ctx, {}, doc, () => {});
    try {
      for (let k = 0; k < 3; k++) await new Promise(r => setImmediate(r));
      const row = panel.element.querySelector('.journal-analysis-row');
      assert.match(row.textContent, /1 hits, avg 4.00 ticks, total 4 ticks/);
      const c = row.querySelector('.analysis-costed').textContent;
      assert.match(c, /^hypothetical/);
      assert.match(c, /Hypothetical costs: 5 per hit · fee 2 USD per contract\/share per side · slippage 1 tick\(s\) per fill · fill on touch · delay 0 bar\(s\)/);
      assert.match(c, /Costed: 0 filled, 1 partial, 0 not filled, 0 unknown · 1 costed, avg 1.68 net ticks, total 63.00 USD, fees 12.00 USD/);
      assert.match(c, /2026-10-12 14:30:00 · no-cost 4 ticks · partial 3 of 5: 25.25 → 25.75, net 1.68 ticks, fees 12.00 USD, value 63.00 USD/);
    } finally { panel.dispose(); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- 10b: original files over 8 MB ------------------------------------------------------------------------------------
/** A Tradovate-style fills file over 8 MB: byte-order mark, CRLF lines, a quoted field across two lines, a non-UTF-8 byte. */
function bigFile() {
  const parts = [Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Fill ID,Timestamp,Contract,B/S,Quantity,Price,Note\r\n'),
    Buffer.from('F1,2026-10-12T14:00:00Z,ESZ6,Buy,1,6500.25,a\r\n'), Buffer.from('F2,2026-10-12T14:00:01Z,ESZ6,Sell,1,6501.00,"two\r\nlines"\r\n'), Buffer.from('F3,2026-10-12T14:00:02Z,ESZ6,Buy,2,6500.50,\xe9t\xe9\r\n', 'latin1')];
  for (let i = 4; i < 200_000; i++) parts.push(Buffer.from('F' + i + ',2026-10-12T15:00:00Z,ESZ6,' + (i % 2 ? 'Buy' : 'Sell') + ',1,6510.00,padding padding\r\n'));
  parts.push(Buffer.from('F200000,2026-10-12T16:00:00Z,ESZ6,Sell,4,6499.75,last'));
  return Buffer.concat(parts);
}

test('10b: an original over 8 MB is uploaded in chunks, checked, and archived byte-identical; rows are read from it', async () => {
  const runtime = await runtimeDir(), sizes = [], { request, call } = deskCall(runtime, sizes);
  try {
    const buf = bigFile(); assert.ok(buf.length > 9 * 1048576 && buf.length < 16 * 1048576, String(buf.length));
    // The panel reads the file as Blob.text() does (UTF-8, mark dropped) and keeps each row's line and text (parseCsvRecords).
    const text = new TextDecoder().decode(buf), recs = J.parseCsvRecords(text);
    const at = line => recs.find(r => r.line === line);
    assert.deepEqual([at(3).raw, at(5).raw.endsWith(',�t�')], ['F2,2026-10-12T14:00:01Z,ESZ6,Sell,1,6501.00,"two\nlines"', true]);
    const last = recs[recs.length - 1];
    const fills = [[2, 1, 1, 6500.25, 'F1'], [3, -1, 1, 6501, 'F2'], [5, 1, 2, 6500.5, 'F3'], [last.line, -1, 4, 6499.75, 'F200000']]
      .map(([line, side, qty, price, fillId], k) => ({ time: Date.UTC(2026, 9, 12, 14, 0, k), symbol: 'ESZ6', side, qty, price, commission: null, fillId, src: { line } }));
    sizes.length = 0;
    const source = await J.uploadOriginal((op, msg) => request(op, msg), new Blob([buf]));
    assert.deepEqual(source, { sha256: sha(buf), bytes: buf.length });
    const chunks = Math.ceil(buf.length / SOURCE_CHUNK_BYTES);
    assert.equal(sizes.length, chunks + 2, 'begin, ' + chunks + ' chunks, finish');
    assert.ok(Math.max(...sizes) < 6 * 1048576, 'every message far under the 16 MB frame limit (largest ' + Math.max(...sizes) + ')');
    const r = await request('journal-save', { executions: fills, file: 'big.csv', mode: 'merge', source });
    assert.deepEqual([r.added, r.archived, r.sha256], [4, true, sha(buf)]);
    const archived = await readFile(join(runtime, 'desk', 'journal-imports', sha(buf) + '.csv'));
    assert.ok(archived.equals(buf), 'the archive is the original, byte for byte');
    assert.deepEqual(await readdir(join(runtime, 'desk', 'journal-imports', '.uploads')), [], 'nothing left in the upload area');
    const j = await readJournal(runtime), byId = Object.fromEntries(j.executions.map(e => [e.fillId, e.src.raw]));
    assert.deepEqual([byId.F1, byId.F2, byId.F3, byId.F200000], [at(2).raw, at(3).raw, at(5).raw, last.raw], 'each fill keeps its original row, read from the file');
    assert.deepEqual((({ sha256, bytes, archived, chunked }) => ({ sha256, bytes, archived, chunked }))(j.imports[0]), { sha256: sha(buf), bytes: buf.length, archived: true, chunked: true });
    // The same file again: nothing is sent (already archived, write-once), and a row that does not match is refused.
    sizes.length = 0; await J.uploadOriginal((op, msg) => request(op, msg), new Blob([buf])); assert.equal(sizes.length, 1);
    assert.match((await call({ op: 'journal-save', executions: [{ ...fills[0], fillId: 'X', src: { line: 2, raw: 'F1,edited' } }], file: 'big.csv', source })).error, /does not match the imported file/);
    assert.match((await call({ op: 'journal-save', executions: [{ ...fills[0], fillId: 'Y', src: { line: last.line + 5 } }], file: 'big.csv', source })).error, /not a row of the uploaded file/);
    assert.match((await call({ op: 'journal-save', executions: fills, file: 'x.csv', source: { sha256: sha(Buffer.from('other')), bytes: 5 } })).error, /was not uploaded/);
    assert.equal((await readJournal(runtime)).imports.length, 1, 'refused saves changed nothing');
    // Deleting the import removes its archive (no other import has it).
    await deleteJournalData(runtime, { scope: 'import', id: j.imports[0].id, confirm: 'DELETE' });
    assert.equal(await stat(join(runtime, 'desk', 'journal-imports', sha(buf) + '.csv')).catch(() => null), null);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('10b: upload checks — chunk hash, order, size, whole-file hash, cap, abort and idle clean-up; small files keep the text path', async () => {
  const runtime = await runtimeDir(), { request, call } = deskCall(runtime);
  const up = x => call({ op: 'journal-save', upload: x });
  const dir = join(runtime, 'desk', 'journal-imports', '.uploads');
  try {
    const data = Buffer.alloc(SOURCE_CHUNK_BYTES + 10, 'a'), c1 = data.subarray(0, SOURCE_CHUNK_BYTES), c2 = data.subarray(SOURCE_CHUNK_BYTES);
    assert.match((await up({ action: 'begin', sha256: sha(data), bytes: MAX_UPLOAD_BYTES + 1 })).error, /larger than 256 MB/);
    const b = (await up({ action: 'begin', sha256: sha(data), bytes: data.length })).upload;
    assert.equal(b.chunkBytes, 4 * 1024 * 1024);
    assert.match((await up({ action: 'chunk', uploadId: b.uploadId, offset: 0, data: c1.toString('base64'), sha256: sha(c2) })).error, /does not match its SHA-256; send it again/);
    assert.match((await up({ action: 'chunk', uploadId: b.uploadId, offset: 5, data: c1.toString('base64'), sha256: sha(c1) })).error, /expected 0/);
    assert.equal((await up({ action: 'chunk', uploadId: b.uploadId, offset: 0, data: c1.toString('base64'), sha256: sha(c1) })).upload.received, c1.length);
    const tooMuch = Buffer.alloc(11, 'a');
    assert.match((await up({ action: 'chunk', uploadId: b.uploadId, offset: c1.length, data: tooMuch.toString('base64'), sha256: sha(tooMuch) })).error, /does not fit the declared file size/);
    // A different last chunk than declared: the whole-file SHA-256 fails at the end and nothing is kept.
    const wrong = Buffer.alloc(10, 'b');
    await up({ action: 'chunk', uploadId: b.uploadId, offset: c1.length, data: wrong.toString('base64'), sha256: sha(wrong) });
    assert.match((await up({ action: 'finish', uploadId: b.uploadId })).error, /does not match its declared size and SHA-256/);
    assert.deepEqual(await readdir(dir), []);
    assert.match((await up({ action: 'chunk', uploadId: b.uploadId, offset: 0, data: c1.toString('base64'), sha256: sha(c1) })).error, /unknown or expired/);
    // Abort removes the part file.
    const a = (await up({ action: 'begin', sha256: sha(data), bytes: data.length })).upload;
    await up({ action: 'chunk', uploadId: a.uploadId, offset: 0, data: c1.toString('base64'), sha256: sha(c1) });
    assert.equal((await readdir(dir)).length, 1);
    await up({ action: 'abort', uploadId: a.uploadId }); assert.deepEqual(await readdir(dir), []);
    // Idle for more than 10 minutes (or left by a desk that stopped): removed by the next upload's start.
    const idle = (await up({ action: 'begin', sha256: sha(data), bytes: data.length })).upload;
    const old = new Date(Date.now() - 11 * 60 * 1000); await utimes(join(dir, idle.uploadId + '.part'), old, old);
    const fresh = (await up({ action: 'begin', sha256: sha(c1), bytes: c1.length })).upload;
    assert.deepEqual(await readdir(dir), [fresh.uploadId + '.part']);
    assert.match((await up({ action: 'chunk', uploadId: idle.uploadId, offset: 0, data: c1.toString('base64'), sha256: sha(c1) })).error, /unknown or expired/);
    await up({ action: 'abort', uploadId: fresh.uploadId });
    // A file of 8 MB or less still travels as text and is archived as before (existing archives stay readable).
    const small = 'Fill ID,Timestamp,Contract,B/S,Quantity,Price\nS1,2026-10-12T14:00:00Z,ESZ6,Buy,1,6500\n';
    const s = await request('journal-save', { executions: [{ time: 1, symbol: 'ESZ6', side: 1, qty: 1, price: 6500, commission: null, fillId: 'S1', src: { line: 2, raw: 'S1,2026-10-12T14:00:00Z,ESZ6,Buy,1,6500' } }], file: 's.csv', source: { text: small } });
    assert.deepEqual([s.archived, s.sha256], [true, sha(Buffer.from(small))]);
    assert.equal(await readFile(join(runtime, 'desk', 'journal-imports', sha(Buffer.from(small)) + '.csv'), 'utf8'), small);
    // A fill without its row on the text path is refused (the row is only read from an uploaded file).
    assert.match((await call({ op: 'journal-save', executions: [{ time: 1, symbol: 'ESZ6', side: 1, qty: 1, price: 6500, commission: null, fillId: 'S2', src: { line: 2 } }], file: 's.csv', source: { text: small } })).error, /does not match the imported file/);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

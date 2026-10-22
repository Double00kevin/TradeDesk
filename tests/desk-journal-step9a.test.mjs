// Journal step 9a (F16.01, F16.02, F16.03, F16.05): presets with preview/mapping, malformed rows, time zones with DST,
// fill identity (duplicates, corrections), original provenance, FIFO/average-cost ledger, day results, unrealized,
// exposure, drawdown, user FX table, reviews/screenshots, replay links, export and confirmed deletion.
// Expected values are the hand-worked examples in docs/JOURNAL.md#worked-examples (derived from the rules, not the code).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { mergeFills, fillIdentity } from '../src/core/executions.mjs';
import { saveJournal, readJournal, saveReview, saveScreenshot, readScreenshot, saveSettings, deleteJournalData, cleanSettings, saveAnalysis } from '../server/desk/journal-store.mjs';
import { DeskService } from '../server/desk/service.mjs';

const J = await import('../src/desk/journal.ts');
const Z = s => Date.parse(s);
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ': ' + a + ' ≠ ' + b);
const runtimeDir = () => mkdtemp(join(tmpdir(), 'td-journal9a-'));
const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

// ---- presets, preview, mapping ----------------------------------------------------------------------------------------
const NINJA = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection\n' +
  'ES 12-26,Buy,2,6500.00,10/12/2026 9:30:00 AM,ex1,Entry,2 L,o1,Entry,$4.20,1,Sim101,Rithmic\n' +
  'ES 12-26,Sell,2,6502.50,10/12/2026 9:45:00 AM,ex2,Exit,-,o2,Exit,$4.20,1,Sim101,Rithmic\n';

test('preset NinjaTrader: execution ids, "ES 12-26" contracts, AM/PM local times in the chosen zone', () => {
  const p = J.previewImport(NINJA, { preset: 'ninjatrader', zone: 'America/Chicago' });
  assert.deepEqual([p.missing, p.dataRows, p.executions.length, p.issues.length, p.notFilled.length], [[], 2, 2, 0, 0]);
  const [a, b] = p.executions;
  assert.deepEqual([a.symbol, a.side, a.qty, a.price, a.commission, a.fillId, a.orderId, a.account, a.time], ['ESZ6', 1, 2, 6500, 4.2, 'ex1', 'o1', 'Sim101', Z('2026-10-12T14:30:00Z')]);
  assert.deepEqual([b.side, b.time, b.src.line, b.src.raw], [-1, Z('2026-10-12T14:45:00Z'), 3, NINJA.split('\n')[2]]);
  const [t] = J.roundTrips(p.executions);
  assert.deepEqual([t.pnl, t.net, t.id], [250, 250 - 8.4, a.id ?? 'i0']);
});

test('preset Rithmic: order-level rows, status filter, zone taken from the header, commissions', () => {
  const csv = 'Account,Status,Buy/Sell,Symbol,Exchange,Qty Filled,Avg Fill Price,Update Time (CDT),Order Number,Commission\n' +
    'A1,Filled,B,ESZ6,CME,1,6500.25,2026-10-12 09:30:00,1001,2.10\n' +
    'A1,Cancelled,S,ESZ6,CME,0,,2026-10-12 09:31:00,1002,\n' +
    'A1,Filled,S,ESZ6,CME,1,6501.25,2026-10-12 09:35:00,1003,2.10\n';
  const p = J.previewImport(csv, { preset: 'rithmic' });
  assert.equal(p.zone, 'America/Chicago'); assert.equal(p.zoneHint, 'America/Chicago');
  assert.deepEqual(p.notFilled.map(r => [r.line, r.reason]), [[3, 'status "Cancelled"']]);
  assert.deepEqual(p.executions.map(e => [e.orderId, e.orderLevel, e.time, e.account]), [['1001', true, Z('2026-10-12T14:30:00Z'), 'A1'], ['1003', true, Z('2026-10-12T14:35:00Z'), 'A1']]);
  assert.equal(fillIdentity(p.executions[0]), 'order:A1|1001');
});

test('preset Tradovate: fill ids; commission + fees summed; a blank fee cell is "not reported", never 0', () => {
  const csv = 'Fill ID,Order ID,Timestamp,Date,Contract,B/S,Quantity,Price,Commission,Fees,Account\n' +
    'f1,o1,10/12/2026 09:30:00,10/12/2026,NQZ6,Buy,1,24000.25,0.79,1.20,ACC\n' +
    'f2,o2,10/12/2026 09:31:00,10/12/2026,NQZ6,Sell,1,24001.25,0.79,,ACC\n';
  const p = J.previewImport(csv, { preset: 'tradovate', zone: 'UTC' });
  assert.deepEqual(p.executions.map(e => [e.fillId, e.commission, e.time]), [['f1', 0.79 + 1.2, Z('2026-10-12T09:30:00Z')], ['f2', null, Z('2026-10-12T09:31:00Z')]]);
  const [t] = J.roundTrips(p.executions);
  assert.deepEqual([t.pnl, t.commission, t.net], [20, null, null]);
});

test('preset Schwab thinkorswim: the Account Trade History section, signed quantities, spread legs, stock/option multipliers', () => {
  const csv = 'Account Statement for 123 since 10/1/26 through 10/13/26\n\nCash Balance\nDATE,TIME,TYPE,REF #,DESCRIPTION\n10/12/26,09:30:01,TRD,1,BOT +100 SPY\n\n' +
    'Account Trade History\n,Exec Time,Spread,Side,Qty,Pos Effect,Symbol,Exp,Strike,Type,Price,Net Price,Order Type\n' +
    ',10/12/26 09:30:01,STOCK,BUY,+100,TO OPEN,SPY,,,ETF,580.10,580.10,LMT\n' +
    ',10/12/26 10:00:00,VERTICAL,BUY,+1,TO OPEN,SPY,20 NOV 26,590,CALL,5.20,2.10,LMT\n' +
    ',,,SELL,-1,TO OPEN,SPY,20 NOV 26,600,CALL,3.10,CREDIT,\n' +
    ',10/12/26 11:00:00,FUTURE,SELL,-1,TO OPEN,/ESZ26,,,FUTURE,6510.00,6510.00,MKT\n' +
    ',10/12/26 11:05:00,FUTURE,BUY,-1,TO CLOSE,/ESZ26,,,FUTURE,6509.00,6509.00,MKT\n' +
    '\nProfits and Losses\nSymbol,Description,P/L Open\n';
  const p = J.previewImport(csv, { preset: 'schwab', zone: 'America/New_York' });
  assert.equal(p.headerLine, 8); assert.equal(p.dataRows, 5);
  assert.deepEqual(p.executions.map(e => [e.symbol, e.side, e.qty, e.multiplier ?? null, e.currency ?? null, e.commission]), [
    ['SPY', 1, 100, 1, 'USD', null], ['SPY 2026-11-20 590 C', 1, 1, 100, 'USD', null], ['SPY 2026-11-20 600 C', -1, 1, 100, 'USD', null], ['ESZ6', -1, 1, null, null, null]]);
  assert.equal(p.executions[2].time, Z('2026-10-12T14:00:00Z')); // the blank leg time is the first leg's (10:00 New York)
  assert.deepEqual(p.issues.map(r => [r.line, r.reason]), [[13, 'side "BUY" and quantity sign disagree']]);
  assert.ok(p.warnings.some(w => /before commissions/.test(w)));
  assert.deepEqual(J.instrumentFor(p.executions[1]), { pointValue: 100, currency: 'USD', exchange: null, source: 'file' });
  // The user's table wins over the preset.
  assert.equal(J.instrumentFor(p.executions[1], { 'SPY 2026-11-20 590 C': { pointValue: 10, currency: 'USD' } }).pointValue, 10);
});

test('generic: title rows skipped, every malformed row reported with its line and reason, none dropped silently', () => {
  const csv = 'Exported from MyPlatform 2026-10-12\n\nSymbol,Side,Qty,Price,Time,Commission\n' +
    'ESZ6,B,1,6500,2026-10-12 14:00:00,2\n' +
    'ESZ6,X,1,6500,2026-10-12 14:01:00,2\n' +
    'ESZ6,S,abc,6500,2026-10-12 14:02:00,2\n' +
    'ESZ6,S,1,,2026-10-12 14:03:00,2\n' +
    'ESZ6,S,1,6501,yesterday,2\n' +
    ',S,1,6501,2026-10-12 14:05:00,2\n' +
    'ESZ6,S,1,6502,2026-10-12 14:06:00,\n';
  const p = J.previewImport(csv, { zone: 'UTC' });
  assert.equal(p.headerLine, 3);
  assert.deepEqual([p.dataRows, p.executions.length, p.issues.length], [7, 2, 5]);
  assert.deepEqual(p.issues.map(r => r.line), [5, 6, 7, 8, 9]);
  assert.deepEqual(p.issues.map(r => r.reason.split(':')[0]), ['buy/sell unreadable', 'quantity not a positive number', 'price unreadable', 'time unreadable', 'symbol missing']);
  assert.equal(p.issues[3].raw, 'ESZ6,S,1,6501,yesterday,2');
  assert.deepEqual(p.executions.map(e => e.commission), [2, null]);
});

test('column mapping: a file the presets cannot read imports once its columns are mapped by hand', () => {
  const csv = 'When,Ticker,Dir,Amount,Px\n2026-10-12 14:00:00,ESZ6,Buy,1,6500\n2026-10-12 14:05:00,ESZ6,Sell,1,6504\n';
  const auto = J.previewImport(csv, { zone: 'UTC' });
  assert.deepEqual(auto.missing.sort(), ['price', 'qty', 'side', 'time']); // 'Ticker' is a known symbol name assert.equal(auto.executions.length, 0);
  const mapped = J.previewImport(csv, { zone: 'UTC', mapping: { datetime: 0, symbol: 1, side: 2, qty: 3, price: 4 } });
  assert.deepEqual([mapped.missing, mapped.executions.length, J.roundTrips(mapped.executions)[0].pnl], [[], 2, 200]);
});

// ---- time zones and DST -------------------------------------------------------------------------------------------------
test('time zones: DST gap and fall-back hours are found, never guessed (example D)', () => {
  assert.deepEqual(J.parseTimeDetailed('2026-10-12 09:30', 'America/Chicago'), { ms: Z('2026-10-12T14:30:00Z'), kind: 'ok' });
  assert.equal(J.parseTimeDetailed('2026-03-08 02:30', 'America/Chicago').kind, 'gap');
  assert.deepEqual(J.parseTimeDetailed('11/01/2026 01:30:00', 'America/Chicago'), { ms: Z('2026-11-01T06:30:00Z'), kind: 'ambiguous', later: Z('2026-11-01T07:30:00Z') });
  assert.deepEqual(J.parseTimeDetailed('25.10.2026 02:30', 'Europe/Berlin', 'DMY'), { ms: Z('2026-10-25T00:30:00Z'), kind: 'ambiguous', later: Z('2026-10-25T01:30:00Z') });
  assert.equal(J.parseTimeDetailed('2026-10-12T09:30:00-05:00', 'Europe/Berlin').ms, Z('2026-10-12T14:30:00Z')); // an offset in the text wins
  assert.equal(J.parseTimeDetailed('02/30/2026 10:00', 'UTC').kind, 'unreadable');
  const csv = 'Symbol,Side,Qty,Price,Time\nESZ6,B,1,6500,2026-11-01 01:30:00\nESZ6,S,1,6501,2026-03-08 02:15:00\nESZ6,S,1,6501,2026-11-01 03:00:00\n';
  const reject = J.previewImport(csv, { zone: 'America/Chicago' });
  assert.deepEqual(reject.issues.map(r => r.line), [2, 3]); assert.match(reject.issues[0].reason, /occurs twice/); assert.match(reject.issues[1].reason, /does not exist/);
  const later = J.previewImport(csv, { zone: 'America/Chicago', ambiguous: 'later' });
  assert.deepEqual(later.executions.map(e => e.time), [Z('2026-11-01T07:30:00Z'), Z('2026-11-01T09:00:00Z')]);
});

// ---- fill identity ------------------------------------------------------------------------------------------------------
test('identity: re-import adds nothing; a changed row with the same id is a correction that supersedes (never edits)', () => {
  let n = 0; const id = () => 'x' + ++n;
  const a = J.previewImport(NINJA, { preset: 'ninjatrader', zone: 'UTC' }).executions;
  const first = mergeFills([], a, id);
  assert.deepEqual([first.added, first.duplicates, first.corrected], [2, 0, 0]);
  const again = mergeFills(first.executions, a, id);
  assert.deepEqual([again.added, again.duplicates, again.corrected, again.executions.length], [0, 2, 0, 2]);
  const fixed = J.previewImport(NINJA.replace('6502.50', '6503.00'), { preset: 'ninjatrader', zone: 'UTC' }).executions;
  const corr = mergeFills(first.executions, fixed, id);
  assert.deepEqual([corr.added, corr.duplicates, corr.corrected, corr.executions.length], [0, 1, 1, 3]);
  const old = corr.executions.find(e => e.status === 'superseded');
  assert.deepEqual([old.price, old.id, old.supersededBy], [6502.5, 'x2', 'x3']);
  assert.equal(first.executions[1].status, undefined); // the input array is not modified
  assert.deepEqual(J.roundTrips(corr.executions).map(t => t.pnl), [300]); // (6503 − 6500) × 2 × 50
  assert.deepEqual(J.importEffect(first.executions, fixed), { added: 0, duplicates: 1, corrected: 1 });
});

// ---- store: provenance, archive, corrections, deletion ---------------------------------------------------------------
test('store: original rows and file are kept immutable; tampered provenance is refused; a correction can be deleted', async () => {
  const runtime = await runtimeDir();
  try {
    const p = J.previewImport(NINJA, { preset: 'ninjatrader', zone: 'UTC' });
    const meta = { preset: 'ninjatrader', zone: 'UTC', mapping: p.mapping, header: p.header, dataRows: 2, issues: 0, notFilled: 0 };
    const r1 = await saveJournal(runtime, { executions: p.executions, file: 'ninja.csv', source: { text: NINJA }, meta });
    assert.deepEqual([r1.added, r1.duplicates, r1.corrected, r1.sha256, r1.archived], [2, 0, 0, sha(NINJA), true]);
    const archive = join(runtime, 'desk', 'journal-imports', sha(NINJA) + '.csv');
    assert.equal(await readFile(archive, 'utf8'), NINJA);
    let j = await readJournal(runtime);
    assert.deepEqual(j.executions.map(e => [e.src.importId, e.src.line, e.src.raw]), [[r1.importId, 2, NINJA.split('\n')[1]], [r1.importId, 3, NINJA.split('\n')[2]]]);
    assert.deepEqual([j.version, j.imports[0].preset, j.imports[0].sha256, j.imports[0].mapping.fillId], [3, 'ninjatrader', sha(NINJA), 5]);
    // A fill whose row is not in the file is refused and nothing changes.
    const before = await readFile(join(runtime, 'desk', 'journal.json'), 'utf8');
    await assert.rejects(saveJournal(runtime, { executions: [{ ...p.executions[0], price: 1, src: { line: 2, raw: 'ES 12-26,Buy,2,1' + 'x' } }], file: 'x.csv', source: { text: NINJA } }), /does not match/);
    assert.equal(await readFile(join(runtime, 'desk', 'journal.json'), 'utf8'), before);
    // Same file again: nothing added; the archive (write-once) is unchanged.
    const r2 = await saveJournal(runtime, { executions: p.executions, file: 'ninja.csv', source: { text: NINJA }, meta });
    assert.deepEqual([r2.added, r2.duplicates, r2.count], [0, 2, 2]);
    // Corrected export: the earlier row stays, superseded; results use the correction.
    const fixedText = NINJA.replace('6502.50', '6503.00'), fixed = J.previewImport(fixedText, { preset: 'ninjatrader', zone: 'UTC' });
    const r3 = await saveJournal(runtime, { executions: fixed.executions, file: 'ninja-corrected.csv', source: { text: fixedText }, meta });
    assert.deepEqual([r3.added, r3.duplicates, r3.corrected, r3.count], [0, 1, 1, 2]);
    j = await readJournal(runtime);
    const sup = j.executions.find(e => e.status === 'superseded');
    assert.deepEqual([sup.price, sup.src.raw, j.executions.length], [6502.5, NINJA.split('\n')[2], 3]);
    assert.deepEqual(J.roundTrips(j.executions).map(t => t.pnl), [300]);
    // Deleting the correcting import needs confirmation; then the superseded fill is active again and its archive goes.
    await assert.rejects(deleteJournalData(runtime, { scope: 'import', id: r3.importId }), /confirmation/);
    assert.deepEqual(await deleteJournalData(runtime, { scope: 'import', id: r3.importId, confirm: 'DELETE' }), { deleted: 'import', fills: 1 });
    j = await readJournal(runtime);
    assert.deepEqual([j.executions.length, j.executions.filter(e => e.status).length, J.roundTrips(j.executions).map(t => t.pnl)], [2, 0, [250]]);
    assert.deepEqual([j.file, j.importedAt], [j.imports.at(-1).file, j.imports.at(-1).importedAt], 'latest-import fields follow the newest import kept');
    assert.equal(j.file, 'ninja.csv');
    assert.deepEqual((await readdir(join(runtime, 'desk', 'journal-imports'))).sort(), [sha(NINJA) + '.csv']);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('store: an order-level Rithmic export re-exported with more filled corrects the order (partial → complete)', async () => {
  const runtime = await runtimeDir();
  try {
    const head = 'Account,Status,Buy/Sell,Symbol,Exchange,Qty Filled,Avg Fill Price,Update Time,Order Number,Commission\n';
    const one = head + 'A1,Filled,B,ESZ6,CME,2,6500.25,2026-10-12 14:30:00,1001,4.20\nA1,Partially Filled,S,ESZ6,CME,1,6501.25,2026-10-12 14:35:00,1003,2.10\n';
    const two = head + 'A1,Filled,B,ESZ6,CME,2,6500.25,2026-10-12 14:30:00,1001,4.20\nA1,Filled,S,ESZ6,CME,2,6501.00,2026-10-12 14:36:00,1003,4.20\n';
    for (const text of [one, two]) { const p = J.previewImport(text, { preset: 'rithmic', zone: 'UTC' }); await saveJournal(runtime, { executions: p.executions, file: 'r.csv', source: { text } }); }
    const j = await readJournal(runtime), trips = J.roundTrips(j.executions);
    assert.deepEqual(trips.map(t => [t.qty, t.pnl, t.commission]), [[2, 75, 8.4]]); // (6501.00 − 6500.25) × 2 × 50
    assert.deepEqual(j.imports.map(i => [i.added, i.duplicates, i.corrected]), [[2, 0, 0], [0, 1, 1]]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('store: fills saved before step 9a get stable ids on read', async () => {
  const runtime = await runtimeDir();
  try {
    await mkdir(join(runtime, 'desk'), { recursive: true });
    const f = { time: 1, symbol: 'ESZ6', side: 1, qty: 1, price: 6500, commission: null };
    await writeFile(join(runtime, 'desk', 'journal.json'), JSON.stringify({ version: 2, imports: [], executions: [f, { ...f }] }));
    const a = await readJournal(runtime), b = await readJournal(runtime);
    assert.deepEqual(a.executions.map(e => e.id), b.executions.map(e => e.id));
    assert.notEqual(a.executions[0].id, a.executions[1].id);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- ledger -------------------------------------------------------------------------------------------------------------
const fx = (time, side, qty, price, commission, symbol = 'ESZ6', id) => ({ time: Z(time), symbol, side, qty, price, commission, account: 'A1', id });
const exampleA = [fx('2026-10-12T14:00:00Z', 1, 2, 6500, 4.2, 'ESZ6', 'a1'), fx('2026-10-12T14:10:00Z', 1, 1, 6506, 2.1, 'ESZ6', 'a2'), fx('2026-10-12T14:20:00Z', -1, 2, 6510, 4.2, 'ESZ6', 'a3'), fx('2026-10-13T14:00:00Z', -1, 1, 6490, 2.1, 'ESZ6', 'a4')];

test('example A: FIFO and average cost differ at the partial close and in open basis, agree over the trade', () => {
  const fifo = J.ledger(exampleA, 'fifo'), avg = J.ledger(exampleA, 'average');
  assert.deepEqual(fifo.realized.map(r => [r.qty, r.open, r.pnl]), [[2, 6500, 1000], [1, 6506, -800]]);
  assert.deepEqual(avg.realized.map(r => [r.qty, r.open, r.pnl]), [[2, 6502, 800], [1, 6502, -600]]);
  const daysF = J.dailyResults(fifo).rows, daysA = J.dailyResults(avg).rows;
  assert.deepEqual(daysF.map(r => r.day), ['2026-10-12', '2026-10-13']);
  close(daysF[0].net, 989.5, 'FIFO 10-12'); close(daysF[1].net, -802.1, 'FIFO 10-13'); close(daysF[0].commission, 10.5, 'comm');
  close(daysA[0].net, 789.5, 'avg 10-12'); close(daysA[1].net, -602.1, 'avg 10-13');
  close(J.drawdown(daysF.map(r => r.net)).max, 802.1, 'FIFO day dd'); close(J.drawdown(daysA.map(r => r.net)).max, 602.1, 'avg day dd');
  // Unrealized after the 14:20 fill at a mark of 6508.
  const part = exampleA.slice(0, 3), mark = { ESZ6: { price: 6508, time: null, source: 'entered' } };
  assert.deepEqual(J.unrealized(J.ledger(part, 'fifo').open, mark).map(u => [u.qty, u.basis, u.pnl]), [[1, 6506, 100]]);
  assert.deepEqual(J.unrealized(J.ledger(part, 'average').open, mark).map(u => [u.qty, u.basis, u.pnl]), [[1, 6502, 300]]);
  assert.equal(J.unrealized(J.ledger(part, 'fifo').open, {})[0].pnl, null); // no mark → no number
  const [t] = J.roundTrips(exampleA);
  assert.deepEqual([t.id, t.fillIds, t.pnl], ['a1', ['a1', 'a2', 'a3', 'a4'], 200]); close(t.commission, 12.6, 'trip comm'); close(t.net, 187.4, 'trip net');
  close(daysF[0].net + daysF[1].net, t.net, 'days add up to the trade');
});

test('example B: short, partial cover, reversal; exposure and trade drawdown', () => {
  const b = [fx('2026-10-12T15:00:00Z', -1, 3, 24000, 1, 'NQZ6', 'b1'), fx('2026-10-12T15:05:00Z', 1, 1, 23990, 1, 'NQZ6', 'b2'), fx('2026-10-12T15:10:00Z', 1, 4, 24010, 1, 'NQZ6', 'b3'), fx('2026-10-12T15:20:00Z', -1, 2, 24020, 1, 'NQZ6', 'b4')];
  for (const method of ['fifo', 'average']) assert.deepEqual(J.ledger(b, method).realized.map(r => r.pnl), [200, -400, 400], method);
  const trips = J.roundTrips(b);
  assert.deepEqual(trips.map(t => [t.id, t.direction, t.qty, t.pnl]), [['b1', -1, 3, -200], ['b3:1', 1, 2, 400]]);
  close(trips[0].commission, 2.5, 'short comm'); close(trips[1].commission, 1.5, 'long comm');
  close(J.drawdown(trips.map(t => t.net)).max, 202.5, 'trade dd');
  const { exposure } = J.ledger(b);
  assert.deepEqual(exposure.bySymbol.map(x => [x.symbol, x.maxPosition, x.at, x.maxNotional]), [['NQZ6', 3, Z('2026-10-12T15:00:00Z'), 1440000]]);
  assert.deepEqual(exposure.byCurrency, [{ currency: 'USD', maxGrossNotional: 1440000, at: Z('2026-10-12T15:00:00Z') }]);
  // Superseded fills never count.
  const withOld = [...b, { ...b[3], id: 'old', price: 1, status: 'superseded' }];
  assert.deepEqual(J.ledger(withOld).realized.map(r => r.pnl), [200, -400, 400]);
});

test('example C: user FX table — latest rate on or before the day, never a later one; missing days listed', () => {
  const c = [fx('2026-10-12T09:00:00Z', 1, 1, 20000, 2, 'FDAXZ6'), fx('2026-10-13T09:00:00Z', -1, 1, 20040, 2, 'FDAXZ6')];
  const days = J.dailyResults(J.ledger(c)).rows;
  assert.deepEqual(days.map(r => [r.day, r.currency, r.net]), [['2026-10-12', 'EUR', -2], ['2026-10-13', 'EUR', 998]]);
  const { rates, problems } = J.validFx([{ currency: 'eur', date: '2026-10-12', usdPer: 1.1 }, { currency: 'EUR', date: '2026-10-14', usdPer: 1.2 }, { currency: 'USD', date: '2026-10-12', usdPer: 1 }, { currency: 'GBP', date: '12/10/2026', usdPer: 1.3 }]);
  assert.equal(rates.length, 2); assert.equal(problems.length, 2);
  const usd = J.daysInUsd(days, rates);
  assert.deepEqual(usd.days.map(d => [d.day, Math.round(d.usd * 100) / 100, d.parts[0].rateDate]), [['2026-10-12', -2.2, '2026-10-12'], ['2026-10-13', 1097.8, '2026-10-12']]);
  close(usd.total, 1095.6, 'USD total'); assert.deepEqual(usd.missing, []);
  const none = J.daysInUsd(days, rates.filter(r => r.date === '2026-10-14'));
  assert.deepEqual([none.total, none.missing.length], [0, 2]);
  // Mixed currencies are converted only through the table; USD needs no rate.
  const mixed = J.daysInUsd([...days, { day: '2026-10-12', currency: 'USD', realized: 10, commission: 0, net: 10, closes: 1, commissionUnknown: 0 }], rates);
  close(mixed.total, 1105.6, 'mixed');
  const csv = J.daysCsv(days, rates).split('\r\n');
  assert.equal(csv[2], '2026-10-13,EUR,1,1000,2,998,1.1,2026-10-12,1097.8');
});

test('unknown multiplier: listed in points, withheld from money totals and day results', () => {
  const z = [fx('2026-10-12T09:00:00Z', 1, 1, 5, 1, 'ZZZ'), fx('2026-10-12T10:00:00Z', -1, 1, 6, 1, 'ZZZ')];
  const L = J.ledger(z), d = J.dailyResults(L);
  assert.deepEqual([L.realized[0].points, L.realized[0].pnl, d.rows.length, d.withheld, L.exposure.unknown], [1, null, 0, 1, ['ZZZ']]);
  const t = J.ledger(z, 'fifo', { ZZZ: { pointValue: 10, currency: 'USD' } });
  assert.deepEqual(J.dailyResults(t).rows.map(r => [r.realized, r.net]), [[10, 8]]);
});

// ---- review, replay link, export --------------------------------------------------------------------------------------
test('tags, replay links (never a simulated recording) and CSV export with the formula guard', () => {
  assert.deepEqual(J.parseTags(' setup A, late ,Setup a,\n=bad'), ['setup A', 'late', '=bad']);
  const trip = { symbol: 'ESZ6', entryTime: Z('2026-10-12T14:00:00Z'), exitTime: Z('2026-10-12T14:10:00Z') };
  const cat = [{ day: '2026-10-12', source: 'sim', instrument: 'CME:ESZ6' }, { day: '2026-10-12', source: 'rithmic', instrument: 'CME:ESZ6' }];
  assert.deepEqual(J.replayLink(trip, cat), { source: 'rithmic', key: 'CME:ESZ6', fromUs: Z('2026-10-12T13:58:00Z') * 1000, toUs: Z('2026-10-12T14:12:00Z') * 1000, days: ['2026-10-12'], missingDays: [] });
  assert.deepEqual(J.replayLink({ ...trip, exitTime: Z('2026-10-13T00:30:00Z') }, cat).missingDays, ['2026-10-13']);
  assert.equal(J.replayLink(trip, cat.slice(0, 1)), null);
  assert.equal(J.replayLink({ ...trip, symbol: 'NQZ6' }, cat), null);
  assert.equal(J.toCsv([['=SUM(A1)', -5, 'a,b', '+1', null, 'say "hi"']]), "'=SUM(A1),-5,\"a,b\",'+1,,\"say \"\"hi\"\"\"\r\n");
  const [t] = J.roundTrips(exampleA), rows = J.tradesCsv([t], { a1: { tags: ['A', 'B'], note: '@note', screenshots: [], updatedAt: 0 } }).split('\r\n');
  assert.equal(rows[1], "a1,A1,ESZ6,long,3,2026-10-12T14:00:00.000Z,2026-10-13T14:00:00.000Z,6502,6503.333333333333,1.333333333,200,12.6,187.4,USD,4,A; B,'@note");
  const bundle = J.exportBundle({ executions: exampleA, reviews: {}, imports: [] }, { method: 'fifo', trips: [t], days: [], exposure: J.ledger(exampleA).exposure }, 0);
  assert.deepEqual([bundle.schema, bundle.exportedAt, bundle.executions.length, bundle.computed.trades[0].id], ['tradedesk-journal-export/1', '1970-01-01T00:00:00.000Z', 4, 'a1']);
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a1f60000000049454e44ae426082', 'hex');
test('store: reviews and screenshots (type checked), settings validated, deletion only with confirmation', async () => {
  const runtime = await runtimeDir();
  try {
    await saveJournal(runtime, { executions: exampleA, file: 'a.csv' });
    const analysis = await saveAnalysis(runtime, { rule: { name: 'r' }, market: 'sim|CME:ESZ6', symbol: 'ESZ6', bars: '1m', direction: 1, horizon: 1, tickSize: 0.25, results: {}, hits: [] });
    const rv = await saveReview(runtime, { tradeId: 'x1', tags: ['A', 'a', ' b '], note: 'late entry' });
    assert.deepEqual([rv.tags, rv.note], [['A', 'b'], 'late entry']);
    await assert.rejects(saveReview(runtime, { tradeId: '../x', tags: [] }), /unknown trade id/);
    const shot = await saveScreenshot(runtime, { tradeId: 'x1', name: 'entry.png', dataUrl: 'data:image/png;base64,' + PNG.toString('base64') });
    assert.deepEqual([shot.type, shot.bytes, shot.sha256], ['image/png', PNG.length, createHash('sha256').update(PNG).digest('hex')]);
    await assert.rejects(saveScreenshot(runtime, { tradeId: 'x1', dataUrl: 'data:image/jpeg;base64,' + PNG.toString('base64') }), /not a JPG image/);
    await assert.rejects(saveScreenshot(runtime, { tradeId: 'x1', dataUrl: 'data:text/html;base64,PGI+' }), /PNG, JPEG or WebP/);
    assert.equal((await readScreenshot(runtime, shot.id)).dataUrl, 'data:image/png;base64,' + PNG.toString('base64'));
    // Importing more fills keeps reviews and settings.
    await saveSettings(runtime, { method: 'average', instruments: { zzz: { pointValue: 10, currency: 'usd' } }, fx: [{ currency: 'EUR', date: '2026-10-12', usdPer: 1.1 }], marks: { ESZ6: { price: 6508 } } });
    await saveJournal(runtime, { executions: [fx('2026-10-14T14:00:00Z', 1, 1, 6500, 2.1)], file: 'b.csv' });
    let j = await readJournal(runtime);
    assert.deepEqual([j.reviews.x1.screenshots.length, j.settings.method, j.settings.instruments.ZZZ, j.settings.marks.ESZ6], [1, 'average', { pointValue: 10, currency: 'USD' }, { price: 6508, time: null, source: 'entered' }]);
    assert.throws(() => cleanSettings({ fx: [{ currency: 'USD', date: '2026-10-12', usdPer: 1 }] }), /FX row 1/);
    assert.throws(() => cleanSettings({ instruments: { X: { pointValue: 0, currency: 'USD' } } }), /positive multiplier/);
    // Deletion: one screenshot, then everything; nothing without the word DELETE.
    await assert.rejects(deleteJournalData(runtime, { scope: 'screenshot', id: shot.id, confirm: 'yes' }), /confirmation/);
    await deleteJournalData(runtime, { scope: 'screenshot', id: shot.id, confirm: 'DELETE' });
    assert.deepEqual(await readdir(join(runtime, 'desk', 'journal-media')), []);
    j = await readJournal(runtime); assert.deepEqual([j.reviews.x1.screenshots, j.analysis.map(a => a.id)], [[], [analysis.id]]);
    await deleteJournalData(runtime, { scope: 'all', confirm: 'DELETE' });
    assert.equal(await readJournal(runtime), null);
    assert.deepEqual((await readdir(join(runtime, 'desk'))).filter(n => n.startsWith('journal')), []);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('desk routes: every journal request goes through the service; errors are replies, never silent', async () => {
  const runtime = await runtimeDir();
  const call = async (msg) => { const out = []; await DeskService.prototype.clientMessage.call({ runtime }, { send: r => out.push(r) }, JSON.stringify({ rid: 1, ...msg })); return out[0]; };
  try {
    const p = J.previewImport(NINJA, { preset: 'ninjatrader', zone: 'UTC' });
    const s = await call({ op: 'journal-save', executions: p.executions, file: 'n.csv', source: { text: NINJA }, meta: { preset: 'ninjatrader' } });
    assert.deepEqual([s.ok, s.added, s.archived], [true, 2, true]);
    const g = await call({ op: 'journal-get' });
    assert.deepEqual([g.ok, g.executions.length, g.privacy.uploads, g.settings.method], [true, 2, false, 'fifo']);
    const tid = J.roundTrips(g.executions)[0].id;
    assert.equal((await call({ op: 'journal-review-save', tradeId: tid, tags: ['x'], note: '' })).review.tags[0], 'x');
    assert.equal((await call({ op: 'journal-settings-save', settings: { method: 'average' } })).settings.method, 'average');
    const bad = await call({ op: 'journal-delete', scope: 'all' });
    assert.deepEqual([bad.ok, /confirmation/.test(bad.error)], [false, true]);
    assert.equal((await call({ op: 'journal-get' })).executions.length, 2);
    assert.equal((await call({ op: 'journal-delete', scope: 'all', confirm: 'DELETE' })).ok, true);
    assert.deepEqual((await call({ op: 'journal-get' })).executions, []);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// Desk views of the platform batch (src/desk/platform-views.ts): calibration rows say "insufficient sessions" until the
// P3 sufficiency, give coverage beside the normal reference after it; lineage lines name missing hours, GAPs and alterations.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { summarise, calibrationReport } from '../src/core/em-calibration.mjs';

const { calibrationRows, lineageLines } = await import('../src/desk/platform-views.ts');

test('calibration rows: insufficient sessions, then coverage with the normal reference; the shown chain first', () => {
  assert.match(calibrationRows({ rows: [], captureKeys: [] })[0][2], /insufficient sessions: no chain captures stored yet/);
  const obs = (key, n, z) => Array.from({ length: n }, (_, i) => ({ key, horizon: 'day', date: '2026-09-' + String(1 + (i % 28)).padStart(2, '0') + '-' + i, startMs: i, z }));
  const r = calibrationReport([...obs('QQQ', 3, 0.5), ...obs('SPY', 20, 0.5)]);
  const rows = calibrationRows(r, 'SPY');
  assert.equal(rows[0][0], 'SPY'); assert.match(rows[0][2], /within 1σ 100\.0 % .*normal 68\.3 %.*within 2σ 100\.0 % \(normal 95\.5 %\)/); assert.match(rows[0][3], /scale ratio 0\.500/);
  assert.equal(rows[1][0], 'QQQ'); assert.match(rows[1][2], /insufficient sessions \(have 3 of 20 session pairs\)/);
  assert.equal(summarise('X', 'm30', obs('X', 150, 1).map(o => ({ ...o, horizon: 'm30', date: '2026-09-01' }))).status, 'insufficient', '30-minute needs 10 sessions too');
});

test('lineage lines: missing hours, GAPs, damaged, versions and alterations', () => {
  const d = { day: '2026-10-20', recorded: true, latest: { version: 2, provisional: false, totals: { files: 3, bytes: 3 * 1048576, records: 10, unknownWriter: 1 }, sources: ['rithmic'], manifestSha256: 'ab'.repeat(32),
    instruments: [{ source: 'rithmic', instrument: 'CME:ESZ6', segments: 2, bytes: 2 * 1048576, records: 6, hours: [14, 17], missingHours: [15, 16], gaps: 0, quiet: 1, damaged: [] }, { source: 'rithmic', instrument: 'CME:NQZ6', segments: 1, bytes: 1048576, records: 4, hours: [14], missingHours: [], gaps: 2, quiet: 0, damaged: ['14.ndjson.gz'] }] },
    versions: [{ version: 1, builtAt: '2026-10-21T00:00:00.000Z', change: { kind: 'first', added: ['a', 'b'], removed: [], changed: [] } }, { version: 2, builtAt: '2026-10-22T00:00:00.000Z', change: { kind: 'changed', added: [], removed: [], changed: [{ path: 'a', alteredAfterClosure: true }] } }] };
  const v = lineageLines(d);
  assert.match(v.head, /manifest v2: 3 files, 3\.0 MB, 10 records, sources rithmic, SHA-256 abababababab…, 1 files of unknown writer/);
  assert.match(v.instruments[0], /missing hours 15,16 · 1 quiet ≥ 2 min/); assert.match(v.instruments[1], /2 GAP · damaged 14\.ndjson\.gz/);
  assert.deepEqual(v.versions, ['v1 · 2026-10-21 00:00:00 UTC · first manifest', 'v2 · 2026-10-22 00:00:00 UTC · 1 changed (1 altered after closure)']);
  assert.equal(v.altered, 1);
  assert.match(lineageLines({ day: '2026-09-01', recorded: false, latest: null, versions: [] }).head, /recording removed\) — no manifest yet/);
});

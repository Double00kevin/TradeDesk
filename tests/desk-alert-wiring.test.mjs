// The desk passes the gamma service's option series to the server alert engine (pattern step 7b's hook, wired at the
// October 22 merge), so study alerts on option panes are not refused on a running desk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('DeskService wires optionSeries into the alert engine (gamma result series by market id)', async () => {
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const dir = mkdtempSync(join(tmpdir(), 'alertwire-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  const svc = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 } });
  try {
    assert.equal(typeof svc.alerts.optionSeries, 'function');
    assert.equal(svc.alerts.optionSeries('sim|CME:ESZ6'), null, 'no gamma result yet → null');
    const series = { date: '2026-10-22', rows: [] };
    svc.gex.results.set('sim|CME:ESZ6', { status: 'ok', series });
    assert.equal(svc.alerts.optionSeries('sim|CME:ESZ6'), series);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

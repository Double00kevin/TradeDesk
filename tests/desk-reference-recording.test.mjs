// REF recording (Windows checkpoint finding, 2026-10-11): reference data was normalized to
// ['REF', 0, rp, fields] and the recorder, which routes by a key string, dropped every one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { Recorder, messageKey } from '../server/desk/recorder.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { allLines, temp, deskFor, shutdown, H13, recordLines } from './helpers/replay-fixtures.mjs';

const fields = (symbol, pointValue) => ['CME', symbol, 'E-mini S&P 500', 'ES', 'Future', '20261218', '13:30:00', 'USD', pointValue, '', '', 0, 'true', 'CME', symbol, 1, 1, '', '', 0, 0, 0];

test('reference data for a desk market is recorded under its key; lookups of other symbols are not', async () => {
  const runtime = await temp();
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
  desk.recorder = new Recorder(runtime + '/live-store');
  try {
    desk.marketFor('sim|CME:ESZ6');
    desk.handle('sim', ['REF', 7, 0, fields('ESZ6', 50)]);
    desk.handle('sim', ['REF', 8, 0, fields('ESH7', 50)]); // a lookup, no market
    await desk.recorder.close();
    const es = await allLines(runtime + '/live-store', 'CME:ESZ6', 0, Date.now() * 1000 + 3600e6);
    assert.deepEqual(es.map(l => l.slice(1, 4)), [['REF', 'CME:ESZ6', 0]]);
    assert.equal(messageKey(es[0].slice(1)), 'CME:ESZ6');
    assert.deepEqual(await allLines(runtime + '/live-store', 'CME:ESH7', 0, Date.now() * 1000 + 3600e6), []);
    assert.equal(desk.markets.get('sim|CME:ESZ6').inst.pointValue, 50);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('replay applies recorded reference data at its receive time (and ignores a failed one)', async () => {
  const runtime = await temp(), K = 'CME:ESZ6', t0 = H13 + 600e6;
  const T = (ms, price) => ['T', K, 'U', t0 + ms * 1000, price, 1, 'B', '', '', '', t0 + ms * 1000, 0, 0, 0];
  await recordLines(runtime + '/live-store', [[t0, T(0, 6000)], [t0 + 1000, ['REF', K, 5, fields('ESZ6', 999)]], [t0 + 2000, ['REF', K, 0, fields('ESZ6', 51)]], [t0 + 3000, T(3, 6000.25)]]);
  const d = deskFor(runtime);
  try {
    const o = await d.openReplay({ source: 'sim', keys: [K], fromUs: H13, toUs: H13 + 3600e6 }), m = () => d.markets.get(o.ids[0]);
    await d.controlReplay({ id: o.id, action: 'seek', value: t0 + 1500 });
    const before = m().inst.pointValue; assert.notEqual(before, 999); // rp 5: not applied
    await d.controlReplay({ id: o.id, action: 'seek', value: t0 + 2500 });
    assert.equal(m().inst.pointValue, 51); assert.equal(m().inst.source, 'sim'); assert.equal(m().inst.currency, 'USD');
    await d.controlReplay({ id: o.id, action: 'seek', value: t0 + 1500 }); // back before it: not yet known
    assert.equal(m().inst.pointValue, before);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

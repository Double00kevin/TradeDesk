// A restored manual-scale chart (auto scale off) drew at price 0 with its candles off screen (Oct 12 checkpoint).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
const { fitScale, initialManualScale } = await import('../src/desk/chart/scale.ts');

test('auto-scale fit: visible high/low plus margin', () => {
  assert.deepEqual(fitScale(110, 100, 300), { tickPx: 300 / (10 + 2 * 1.8), top: 111.8 });
  assert.deepEqual(fitScale(100, 99, 200), { tickPx: 200 / (4 + 2 * 1.32), top: 101.32 }); // at least 4 ticks of range
});

test('manual scale restored with the layout: a saved view that shows the prices is kept; none, or one of other prices, is fitted once', () => {
  // Saved view top 31,500 at 2 px/tick over a 400 px plot shows 31,300–31,500.
  assert.deepEqual(initialManualScale({ top: 31500, tickPx: 2 }, 31460, 31420, 400), { top: 31500, tickPx: 2, restored: true });
  // Layouts saved before Oct 12 have only autoScale:false (no view): fitted, not price 0.
  const none = initialManualScale(undefined, 31460, 31420, 400);
  assert.equal(none.restored, false); assert.equal(none.top, 31460 + 40 * 0.08 + 1); assert.ok(none.top - 400 / none.tickPx <= 31420);
  // A view of another instrument's prices (chart switched from NQ to ES) does not hide the bars.
  assert.equal(initialManualScale({ top: 124800, tickPx: 3 }, 31460, 31420, 400).restored, false);
  // Partly visible counts as showing the prices; broken values are refitted.
  assert.equal(initialManualScale({ top: 31430, tickPx: 1 }, 31460, 31420, 400).restored, true);
  for (const bad of [{ top: NaN, tickPx: 2 }, { top: 31500, tickPx: 0 }, { top: 31500, tickPx: -1 }]) assert.equal(initialManualScale(bad, 31460, 31420, 400).restored, false);
});

// platform-live expected values (fix/platform-live-expected): the PLL-WATCHLIST / PLL-SCANNER rows the October 25 Globex run
// failed for harness reasons (runtime\acceptance\2026-10-25\platform-live-182641\report.json): prices formatted with a 0.25
// fallback tick for markets without an open chart, a last price compared only at the ± 3 s window's three cut points, and
// a rounded volume compared only at those points.
import test from 'node:test';
import assert from 'node:assert/strict';
import { priceText, lastWithin, volumeWithin, parseVolumeText, volumeText } from '../scripts/acceptance/checks/platform.mjs';

test('prices are formatted at the instrument\'s own tick (the desk\'s precision), not a 0.25 fallback', () => {
  // October 25 rows (shown by the desk → the harness's old expected text with tick 0.25):
  assert.equal(priceText('RTY', 2790.8, 0.1), '2790.8');          // old expected "2790.50"
  assert.equal(priceText('M2K', 2790.9, 0.1), '2790.9');          // old "2790.90"
  assert.equal(priceText('6E', 1.1227, 0.00005), '1.12270');      // old "1.12"
  assert.equal(priceText('6B', 1.3366, 0.0001), '1.3366');        // old "1.34"
  assert.equal(priceText('6J', 0.0063955, 0.0000005), '0.0063955'); // old "0.01"
  assert.equal(priceText('NQ', 29184, 0.25), '29184.00');
});

const win = (minusVol, atVol, plusVol, lastPrices, lastAt = lastPrices.at(-1)) => ({
  minus: { volume: minusVol, lastPrice: lastPrices[0] }, at: { volume: atVol, lastPrice: lastAt }, plus: { volume: plusVol, lastPrice: lastPrices.at(-1) }, lastPrices });

test('a shown last price that traded anywhere inside the ± 3 s window matches; one that never traded there does not', () => {
  const fmt = p => priceText('NQ', p, 0.25);
  // October 25 NQZ6: shown 29184.00, the harness had 29185.25 at its cut point; the tape went through 29184.00 in between.
  const t = win(15718, 15737, 15744, [29185.5, 29184.0, 29184.75, 29185.25], 29185.25);
  assert.equal(lastWithin('29184.00', t, fmt), true);
  assert.equal(lastWithin('29183.75', t, fmt), false);
  // Without lastPrices (an old result) only the three cut points count, as before.
  assert.equal(lastWithin('29185.25', { ...t, lastPrices: undefined }, fmt), true);
  assert.equal(lastWithin('29184.00', { ...t, lastPrices: undefined }, fmt), false);
});

test('a shown rounded volume between the window\'s ends matches (volume only grows); outside it does not', () => {
  assert.equal(parseVolumeText('23.5K'), 23500); assert.equal(parseVolumeText('1.21M'), 1210000); assert.equal(parseVolumeText('1602'), 1602); assert.equal(parseVolumeText('x'), null);
  // October 25 ESZ6 scanner: shown 23.5K, expected-at text 23.6K; the window ran 23,548 → 23,561.
  const t = win(23548, 23553, 23561, [7671.5]);
  assert.equal(volumeText(23548), '23.5K'); assert.equal(volumeText(23561), '23.6K');
  assert.equal(volumeWithin('23.5K', t), true); assert.equal(volumeWithin('23.6K', t), true);
  assert.equal(volumeWithin('23.4K', t), false); assert.equal(volumeWithin('23.7K', t), false);
  assert.equal(volumeWithin('1602', win(1602, 1603, 1604, [2790.8])), true);
  assert.equal(volumeWithin('1601', win(1602, 1603, 1604, [2790.8])), false);
  assert.equal(volumeWithin('1602', { minus: {}, at: {}, plus: {} }), false, 'no recorded volume: no match');
});

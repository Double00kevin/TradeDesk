// Expected-move calibration report from TradeDesk's own chain captures (docs/DEFINITIONS.md#em-calibration, P3;
// TradeDesk.cmd em-calibration). Reads runtime/options-chains only; keeps observations in runtime/desk/em-calibration.json.
//   node scripts/desk/em-calibration.mjs [--json] [--runtime <dir>]
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emCalibration, calibrationText } from '../../server/desk/em-calibration.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2), i = argv.indexOf('--runtime');
try {
  const r = await emCalibration(resolve(i >= 0 ? argv[i + 1] : join(REPO, 'runtime')));
  console.log(argv.includes('--json') ? JSON.stringify(r, null, 1) : calibrationText(r));
} catch (e) { console.error('TradeDesk em-calibration: ' + (e.message || e)); process.exitCode = 1; }

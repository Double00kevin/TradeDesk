// TEST-ONLY preload (node --import) for a scratch hub started by the shutdown-outcome tests: injects one shutdown
// fault, chosen by TRADEDESK_TEST_SHUTDOWN_FAULT. The desk and the launcher never load this file.
//   recorder      a recording write fails while the recorder closes (counted like a real failed write)
//   source        the simulator's stop throws
//   result-write  the shutdown result file cannot be written (its rename is refused)
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { Recorder } from '../../server/desk/recorder.mjs';
import { Simulator } from '../../server/desk/simulator.mjs';

const fault = process.env.TRADEDESK_TEST_SHUTDOWN_FAULT;
if (fault === 'recorder') {
  const close = Recorder.prototype.close;
  Recorder.prototype.close = async function () { await close.call(this); this.fail('write', 'injected-segment.ndjson.gz', Object.assign(Error('simulated finalization failure'), { code: 'EIO' })); };
} else if (fault === 'source') {
  Simulator.prototype.stop = function () { throw Error('simulated source stop failure'); };
} else if (fault === 'result-write') {
  const fsp = createRequire(import.meta.url)('node:fs/promises'), rename = fsp.rename;
  fsp.rename = async (from, to) => { if (String(to).endsWith('shutdown-result.json')) throw Object.assign(Error('simulated refusal'), { code: 'EACCES' }); return rename(from, to); };
  syncBuiltinESMExports();
} else if (fault) throw Error('Unknown TRADEDESK_TEST_SHUTDOWN_FAULT ' + fault);

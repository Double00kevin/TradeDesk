// Recording provenance manifests and lineage view (docs/DEFINITIONS.md#recording-provenance, P2; TradeDesk.cmd provenance).
//
//   node scripts/desk/provenance.mjs [<YYYY-MM-DD> | all] [--rehash] [--runtime <dir>]   build manifests, then show the lineage
//   node scripts/desk/provenance.mjs --view [--runtime <dir>]                           show the lineage only
//
// Reads the recordings only (runtime/live-store); writes manifests and lineage under runtime/desk/provenance/manifests.
import { readdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDayManifest, provenanceDays, provenanceText } from '../../server/desk/provenance.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2), opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const runtime = resolve(opt('--runtime') || join(REPO, 'runtime'));
try {
  if (!argv.includes('--view')) {
    const day = argv.find(a => /^\d{4}-\d{2}-\d{2}$/.test(a));
    const days = day ? [day] : [...new Set([...(await readdir(join(runtime, 'live-store')).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)), ...(await provenanceDays(runtime)).map(d => d.day)])].sort();
    for (const d of days) {
      const r = await buildDayManifest(runtime, d, { rehash: argv.includes('--rehash') });
      const alt = (r.change?.changed || []).filter(x => x.alteredAfterClosure).length;
      console.log(d + ': ' + (r.written ? 'manifest v' + r.version + ' written' : 'unchanged (v' + r.version + ')') + ' · ' + r.manifest.totals.files + ' files' + (alt ? ' · ' + alt + ' ALTERED AFTER CLOSURE' : ''));
    }
  }
  console.log(provenanceText(await provenanceDays(runtime)));
} catch (e) { console.error('TradeDesk provenance: ' + (e.message || e)); process.exitCode = 1; }

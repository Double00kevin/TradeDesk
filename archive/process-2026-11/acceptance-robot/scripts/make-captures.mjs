// Synthetic option-chain captures for running PL-EMCAL OFFLINE (container / CI), never for acceptance itself. Writes
// `<runtime>/options-chains/<KEY>/<New York date>/<ms>.json.gz` in the documented capture format v1 (docs/OPTIONS.md §9:
// { v: 1, underlying, spot, capturedAt, standardMultiplier, fields, rows }): a capture each minute 09:30–16:00 New York on
// `days` weekdays ending `--last`, spot a seeded random walk, a call and a put at 11 strikes, IV 0.18–0.22, two expiries.
//   node scripts/acceptance/make-captures.mjs --runtime <absolute dir> [--key SPY] [--last 2026-10-09] [--days 25] [--every 1]
import { join, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { args } from './lib/browser.mjs';
import { zoneTime } from './lib/expect.mjs';

const FIELDS = ['symbol', 'expiration', 'settlement', 'putCall', 'strike', 'multiplier', 'nonStandard', 'gamma', 'iv', 'openInterest', 'volume'];
const ymd = t => new Date(t).toISOString().slice(0, 10);

export async function makeCaptures({ runtime, key = 'SPY', last = '2026-10-09', days = 25, every = 1, seed = 7 }) {
  let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const dates = []; for (let t = Date.parse(last + 'T12:00:00Z'); dates.length < days; t -= 86400e3) { const w = new Date(t).getUTCDay(); if (w && w !== 6) dates.unshift(ymd(t)); }
  let spot = 600, n = 0;
  for (const date of dates) {
    const [y, m, d] = date.split('-').map(Number), dir = join(runtime, 'options-chains', key, date); await mkdir(dir, { recursive: true });
    const exps = [ymd(Date.parse(date + 'T12:00:00Z') + 2 * 86400e3), ymd(Date.parse(date + 'T12:00:00Z') + 9 * 86400e3)];
    for (let min = 9 * 60 + 30; min <= 16 * 60; min += every) {
      spot = Math.round((spot * (1 + (rnd() - 0.5) * 0.002)) * 100) / 100;
      const at = zoneTime({ y, m, d, h: Math.floor(min / 60), mi: min % 60, s: 20 }, 'America/New_York') / 1000, iv = 0.18 + rnd() * 0.04, rows = [];
      const k0 = Math.round(spot);
      for (const e of exps) for (let k = k0 - 5; k <= k0 + 5; k++) for (const pc of ['CALL', 'PUT']) rows.push([key + e.replace(/-/g, '') + pc[0] + k, e, 'P', pc, k, 100, false, 0.05, iv, 100, 10]);
      await writeFile(join(dir, at + '.json.gz'), gzipSync(JSON.stringify({ v: 1, source: 'schwab', underlying: key, spot, last: spot, capturedAt: at, quoteTime: null, delayed: false, standardMultiplier: 100, underlyingPointValue: 1, gammaFrom: 'synthetic', fields: FIELDS, rows })));
      n++;
    }
  }
  return { key, dates: dates.length, captures: n, note: 'synthetic captures — offline harness check only, never acceptance' };
}

if (process.argv[1]?.endsWith('make-captures.mjs')) {
  const a = args();
  if (!a.runtime) { console.error('usage: make-captures.mjs --runtime <absolute dir> [--key SPY] [--last YYYY-MM-DD] [--days N] [--every minutes]'); process.exit(2); }
  console.log(JSON.stringify(await makeCaptures({ runtime: resolve(a.runtime), key: a.key, last: a.last, days: Number(a.days || 25), every: Number(a.every || 1) }), null, 2));
}

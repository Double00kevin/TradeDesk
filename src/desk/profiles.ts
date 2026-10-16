// Volume-profile layouts on the chart (PROJECT F09.04): the newest session's profile, each recent session's profile at
// its own bars, or one composite of the last N sessions — drawn as total volume, bid (sell-aggressor), ask
// (buy-aggressor), bid/ask stacked or delta. Pure functions over the session profiles levels.ts builds, so every layout
// shares one calculation and one coverage report.
//
// Rules (our implementation; docs/STUDIES.md#profile-layouts):
//  * Sessions come from sessionLevels (levels.ts): the chart's reset segments (ETH session, or overnight / regular /
//    post-close with the RTH split); each trade belongs to the session of its own time (a tape-built bar crossing a
//    boundary is split trade by trade; a history bar crossing one is left out and reported). Volume without price detail
//    is in no price row and is reported. Every profile's POC and value area use the desk's one definition (finishProfile).
//  * Layouts: latest = the newest session; multiple = each of the last N sessions (1–50), drawn at its own bars;
//    composite = the last N sessions combined into one profile (their price rows summed — the same rows the sessions
//    hold, so the composite equals the composite panel's result for the same sessions on one-minute bars), drawn from
//    its first to its last bar. Fewer sessions loaded than N: the ones loaded are used and the shortfall is stated.
//  * Variants (display only; POC and value area always come from the total volume, every side included):
//    volume (sell + buy + unknown side), bid (sell-aggressor volume), ask (buy-aggressor volume), bid/ask (sell, buy and
//    unknown stacked in one bar) and delta (buy − sell). Volume without an aggressor side (history without sides) is in
//    the total and in bid/ask as "unknown", never in bid, ask or delta — stated when present.
//  * Display rows may group n ticks (composite.ts groupRows, the panel's grouping); POC / value area stay at tick level.

import { finishProfile, type Profile } from './studies';
import { groupRows } from './composite';
import type { SessionProfile } from './levels';

export const LAYOUTS_VERSION = 1;
export type ProfileLayout = 'latest' | 'multiple' | 'composite';
export type ProfileVariant = 'volume' | 'bid' | 'ask' | 'bidask' | 'delta';
export type LayoutSettings = { layout: ProfileLayout; sessions: number; variant: ProfileVariant; scale: 'each' | 'common'; width: number; rowTicks: number; vaPercent: number; pocVa: boolean; color: string };
export const defaultLayoutSettings = (): LayoutSettings => ({ layout: 'multiple', sessions: 5, variant: 'volume', scale: 'each', width: 0.6, rowTicks: 1, vaPercent: 70, pocVa: true, color: '' });
const LAYOUTS = ['latest', 'multiple', 'composite'], VARIANTS = ['volume', 'bid', 'ask', 'bidask', 'delta'];
/** Settings from a saved study: anything malformed is reported and replaced by the default (never guessed). */
export function readLayoutSettings(x: any): { settings: LayoutSettings; problems: string[] } {
  const s = defaultLayoutSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  if (x.layout !== undefined) { if (LAYOUTS.includes(x.layout)) s.layout = x.layout; else problems.push('session profiles: unknown layout ' + JSON.stringify(x.layout) + ': ' + s.layout + ' used'); }
  if (x.variant !== undefined) { if (VARIANTS.includes(x.variant)) s.variant = x.variant; else problems.push('session profiles: unknown variant ' + JSON.stringify(x.variant) + ': volume used'); }
  if (x.scale !== undefined) { if (x.scale === 'each' || x.scale === 'common') s.scale = x.scale; else problems.push('session profiles: unknown scale ' + JSON.stringify(x.scale) + ': each used'); }
  const int = (k: 'sessions' | 'rowTicks' | 'vaPercent', lo: number, hi: number, what: string) => { if (x[k] === undefined) return; const n = Number(x[k]); if (Number.isInteger(n) && n >= lo && n <= hi) s[k] = n; else problems.push('session profiles: ' + what + ' must be a whole number ' + lo + '–' + hi + ': ' + s[k] + ' used'); };
  int('sessions', 1, 50, 'sessions'); int('rowTicks', 1, 100, 'row size'); int('vaPercent', 50, 95, 'value area');
  if (x.width !== undefined) { const w = Number(x.width); if (Number.isFinite(w) && w >= 0.1 && w <= 1) s.width = w; else problems.push('session profiles: width must be 0.1–1 of the session: 0.6 used'); }
  if (x.pocVa !== undefined) { if (typeof x.pocVa === 'boolean') s.pocVa = x.pocVa; else problems.push('session profiles: POC / value-area lines must be on or off: on used'); }
  if (x.color !== undefined) { if (typeof x.color === 'string' && (x.color === '' || /^#[0-9a-f]{6}$/i.test(x.color))) s.color = x.color; else problems.push('session profiles: unknown color: theme default used'); }
  return { settings: s, problems };
}

export type LayoutNote = { level: 'info' | 'warn'; text: string };
export type DrawnProfile = {
  /** The sessions it holds (keys), oldest first; its first and last bar index (where it is drawn). */
  keys: number[]; startUs: number; first: number; last: number;
  profile: Profile;
  /** Volume per side over its price rows (unknown = no aggressor side), and volume left out (no price / unsplittable bars). */
  sell: number; buy: number; unknown: number; noPriceVolume: number; unsplit: number;
  /** Still developing (holds the newest session), and whether its oldest session is only partly loaded. */
  developing: boolean; partial: boolean;
  notes: LayoutNote[];
};
const sides = (p: Profile) => { let sell = 0, buy = 0, unknown = 0; for (const r of p.rows.values()) { sell += r[0]; buy += r[1]; unknown += r[2]; } return { sell, buy, unknown }; };

/** The profiles a layout draws (rules in the header), oldest first, with their coverage notes. */
export function profileLayout(sessions: SessionProfile[], s: LayoutSettings, label: (startUs: number) => string = us => String(us)): { profiles: DrawnProfile[]; notes: LayoutNote[] } {
  const notes: LayoutNote[] = [], va = s.vaPercent / 100;
  if (!sessions.length) return { profiles: [], notes };
  const n = s.layout === 'latest' ? 1 : Math.max(1, Math.min(50, s.sessions)), chosen = sessions.slice(-n);
  if (s.layout !== 'latest' && chosen.length < n) notes.push({ level: 'info', text: 'only ' + chosen.length + ' of the ' + n + ' sessions asked for are in the loaded data — load more history days for the rest' });
  const describe = (x: SessionProfile, out: LayoutNote[]) => {
    const name = label(x.startUs);
    if (x.partial) out.push({ level: 'warn', text: name + ': the loaded data starts after this session\'s open — its profile may be missing its start (load more history days)' });
    if (x.noPrice) out.push({ level: 'warn', text: name + ': ' + x.noPrice + ' bar(s) traded ' + x.unlocated + ' contracts without price detail: not placed at any price' });
    if (x.unsplit) out.push({ level: 'warn', text: name + ': ' + x.unsplit + ' bar(s) span a session boundary without trade times to split by and are left out — choose a bar size that aligns with the session open' });
    if (!x.complete) out.push({ level: 'info', text: name + ': still developing' });
  };
  const fromSessions = (list: SessionProfile[]): DrawnProfile => {
    const own: LayoutNote[] = []; list.forEach(x => describe(x, own));
    let p: Profile;
    if (list.length === 1) p = list[0].profile;
    else {
      // The composite: the sessions' own price rows summed (each session's rows already hold its trades, split at boundaries).
      const rows = new Map<number, [number, number, number]>(); let total = 0;
      for (const x of list) for (const [t, r] of x.profile.rows) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
      p = finishProfile(rows, total, va);
    }
    const sd = sides(p);
    if (sd.unknown > 0 && s.variant !== 'volume') own.push({ level: 'info', text: sd.unknown + ' contracts have no aggressor side: in the total' + (s.variant === 'bidask' ? ' and shown as unknown' : '') + ', not in ' + (s.variant === 'bidask' ? 'bid or ask' : s.variant) });
    return { keys: list.map(x => x.key), startUs: list[0].startUs, first: list[0].first, last: list[list.length - 1].last, profile: p, ...sd,
      noPriceVolume: list.reduce((a, x) => a + x.unlocated, 0), unsplit: list.reduce((a, x) => a + x.unsplit, 0),
      developing: list.some(x => !x.complete), partial: list[0].partial, notes: own };
  };
  const profiles = s.layout === 'composite' ? [fromSessions(chosen)] : chosen.map(x => fromSessions([x]));
  if (s.layout === 'composite') notes.push({ level: 'info', text: 'composite of ' + chosen.length + ' session(s): ' + chosen.map(x => label(x.startUs)).join(', ') });
  if (s.rowTicks > 1) notes.push({ level: 'info', text: 'drawn in rows of ' + s.rowTicks + ' ticks; POC and value area are at tick level' });
  return { profiles, notes };
}

export type VariantRow = { lo: number; hi: number; sell: number; buy: number; unknown: number; total: number; delta: number; poc: boolean; inValue: boolean };
/** A profile's display rows (rows of n ticks; composite.ts groupRows), highest first, with what each variant draws. */
export function variantRows(p: Profile, rowTicks = 1): VariantRow[] {
  return groupRows(p, Math.max(1, rowTicks)).map(b => ({ ...b, total: b.sell + b.buy + b.unknown, delta: b.buy - b.sell }));
}
/** The length a variant gives a row (delta: signed). */
export const variantValue = (r: VariantRow, v: ProfileVariant) => v === 'bid' ? r.sell : v === 'ask' ? r.buy : v === 'delta' ? r.delta : r.total;
/** The largest |value| a variant draws over some profiles' rows (the scale). */
export function variantMax(rows: VariantRow[][], v: ProfileVariant): number {
  // Scan rows instead of spreading them into Math.max: many sessions can exceed the engine's argument limit.
  let max = 0;
  for (const profile of rows) for (const row of profile) max = Math.max(max, Math.abs(variantValue(row, v)));
  return max;
}

/** Comparable digest (tests, inspection hook). */
export const layoutDigest = (r: ReturnType<typeof profileLayout>, rowTicks = 1) => ({
  profiles: r.profiles.map(d => ({ keys: d.keys, first: d.first, last: d.last, poc: d.profile.poc, val: d.profile.val, vah: d.profile.vah, total: d.profile.total, sell: d.sell, buy: d.buy, unknown: d.unknown,
    noPriceVolume: d.noPriceVolume, unsplit: d.unsplit, developing: d.developing, partial: d.partial, rows: variantRows(d.profile, rowTicks).map(x => [x.lo, x.hi, x.sell, x.buy, x.unknown]), notes: d.notes.map(n => n.level + ': ' + n.text) })),
  notes: r.notes.map(n => n.level + ': ' + n.text),
});

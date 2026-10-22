// Profile levels (PROJECT F09.05): developing POC / value area, naked (not yet revisited) POC and value-area edges of
// earlier sessions, and volume nodes (peaks / valleys) — the profile's values without drawing its histogram. Pure
// functions over the chart's bars (and, for a bar that crosses a session boundary, the store tape it was built from), so
// they are testable and identical live and in replay.
//
// Rules (our implementation; docs/STUDIES.md#profile-levels):
//  * Sessions are the chart's reset segments (segmentOf: the trading session, or with the chart's RTH split the overnight,
//    regular-hours and post-close segments) — the same resets as the chart's VWAP and CVD.
//  * A bar's volume belongs to the session of each trade's own time: a bar wholly inside one session gives its whole
//    footprint to it; a tape-built bar crossing a session boundary is split trade by trade; a history bar crossing one
//    (no trade times) is left out and reported. Nothing is guessed.
//  * Every profile uses the desk's one POC / value-area definition (studies.ts finishProfile: volume of every side,
//    unknown included; POC ties → lower price; value area grown from the POC two prices at a time). Volume whose source
//    sent no price (a history minute without a profile) is not in any price row: the values come from the located
//    prices, and the session is reported.
//  * Developing POC / VAH / VAL at bar i: the profile of bar i's session from its first trade through bar i (the bars up
//    to and including i, nothing later) — so a developing value never depends on later data.
//  * Naked levels: the POC (and optionally VAH / VAL) of each COMPLETED session (data exists in a later session) stays
//    naked until a later trade is at that price: a later bar's footprint has volume at it (for a bar crossing the
//    boundary, only its trades after the session count). Prices a move skipped without trading there (a gap, or a fast
//    move inside a coarse bar) are not a touch, so the result does not depend on the bar size. A history bar whose source
//    sent no (or only part of its) price detail is judged by its low–high range instead (reported). A history bar crossing
//    the boundary cannot tell before from after: it is not used as a touch and is reported. The
//    newest session is never naked (still developing). The first loaded session is marked partial when the loaded data
//    starts after its open (its POC may differ from the full session's).
//  * Resumable cache (sessionLevels' cache): a session's result is reused only when its exact inputs are identical (every
//    contributing price row's volumes, bar positions, coverage state, value-area share and reset); anything else recomputes.
//  * Volume nodes (volumeNodes): volume per price over every tick from the profile's low to its high (a price without
//    volume counts 0), smoothed by a centred moving average over ±w ticks (fewer at the edges). A peak (high-volume node)
//    is a tick whose smoothed volume is higher than its neighbours' (a flat top: its lower-middle tick); its prominence is
//    its smoothed volume minus the higher of the two side minima — on each side, the lowest point between it and the
//    nearest higher tick, or the profile's edge when there is none (a side with no ticks, at the profile's edge, does not
//    take part). The highest smoothed volume always counts when its prominence is above 0 (so a flat profile has no
//    nodes). Example: 10 1 5 4 → the 5 has side minima 1 and 4 → prominence 5 − 4 = 1. A valley (low-volume node) is the same for minima, with ticks on both sides
//    (never at the profile's edge); its depth is the lower of the highest points between it and the nearest lower tick on
//    each side minus its value. Kept when the prominence / depth is at least the chosen share of the highest smoothed
//    volume.

import type { Bar } from './bars';
import type { Tape } from '../core/tape.mjs';
import { FLAG } from '../core/tape.mjs';
import { finishProfile, type Profile } from './studies';

export const LEVELS_VERSION = 1;
export type LevelNote = { level: 'info' | 'warn'; text: string };
const lastObs = (b: Bar) => b.history ? Math.max(b.start, b.end - 1) : Math.max(b.start, b.end);

export type SessionProfile = {
  /** The session's key (segmentOf of its trades) and its open (µs). */
  key: number; startUs: number;
  /** First and last bar index that contributed to it. */
  first: number; last: number;
  profile: Profile;
  /** A later session has data (so this one is over). */
  complete: boolean;
  /** The loaded data starts after this session's open (only the first loaded session can be partial). */
  partial: boolean;
  /** Bars with traded volume but no located price (in whole or part), and how many contracts have no price. */
  noPrice: number; unlocated: number;
  /** Bars crossing into or out of this session that could not be split (history) and were left out. */
  unsplit: number;
};
export type LevelsInput = {
  /** The chart's reset segment of a time (µs) → its key; key × keyUs = its start in µs (the chart's segmentOf returns ms: keyUs 1000). */
  segmentOf: (us: number) => number; keyUs?: number;
  tape?: Tape | null; valueArea?: number;
  /** Where the loaded data begins (µs; e.g. tpoLoadedFrom); default: the first bar's first observation. */
  loadedFromUs?: number;
};

/** Per bar: which sessions it gives volume to, and how (whole bar, trade by trade, or left out). Internal. */
/** Each bar's volume per reset segment (trade-time split at boundaries; profiles.ts developingKeys reuses it). */
export function contributions(bars: Bar[], o: LevelsInput) {
  const out: { i: number; key: number; rows: Map<number, [number, number, number]>; noPrice: boolean; unlocated: number; unsplit: boolean }[] = [];
  bars.forEach((bar, i) => {
    const ka = o.segmentOf(bar.start), kb = o.segmentOf(lastObs(bar));
    const located = () => { let v = 0; for (const r of bar.fp.values()) v += r[0] + r[1] + r[2]; return v; };
    if (ka === kb) {
      const loc = located(), noPrice = bar.history ? bar.fpMissing || bar.volume > loc : bar.trades > 0 && !bar.fp.size;
      out.push({ i, key: kb, rows: bar.fp, noPrice, unlocated: noPrice ? Math.max(0, bar.volume - loc) : 0, unsplit: false });
    } else if (!bar.history && bar.first >= 0 && o.tape) {
      const t = o.tape, per = new Map<number, Map<number, [number, number, number]>>();
      for (let j = bar.first; j <= bar.last && j < t.length; j++) {
        if (t.flags[j] & FLAG.CANCELLED) continue;
        const k = o.segmentOf(t.time[j]); let m = per.get(k); if (!m) per.set(k, m = new Map());
        let r = m.get(t.tick[j]); if (!r) m.set(t.tick[j], r = [0, 0, 0]);
        const side = t.side[j]; r[side > 0 ? 1 : side < 0 ? 0 : 2] += t.size[j];
      }
      for (const [k, rows] of [...per].sort((x, y) => x[0] - y[0])) out.push({ i, key: k, rows, noPrice: false, unlocated: 0, unsplit: false });
    } else out.push({ i, key: kb, rows: new Map(), noPrice: false, unlocated: 0, unsplit: true }); // cannot be split: left out (reported in the session it ends in)
  });
  return out;
}

/** Resumable state for sessionLevels: a session whose exact inputs are unchanged is not recomputed (chart redraws). */
export type LevelsCache = Map<number, { sig: Float64Array; s: SessionProfile; dev: [number, number | null, number | null, number | null][] }>;
/**
 * A session's exact inputs, as numbers: the value-area share and key scale, then per contribution its bar index, whether
 * the bar ends in this session, left out / no-price state, unlocated volume and every price row's volumes. A cached
 * session is reused only when these are identical — so a price correction, an interior volume change that keeps the bar's
 * metadata, history replaced or prepended, another instrument or another reset all recompute it.
 */
function sessionInputs(list: { i: number; rows: Map<number, [number, number, number]>; noPrice: boolean; unlocated: number; unsplit: boolean }[], key: number, endKey: number[], va: number, keyUs: number, developing = true): Float64Array {
  let size = 4; for (const c of list) size += 6 + 4 * c.rows.size;
  const out = new Float64Array(size); let p = 0;
  out[p++] = va; out[p++] = keyUs; out[p++] = developing ? 1 : 0; out[p++] = list.length;
  for (const c of list) {
    out[p++] = c.i; out[p++] = endKey[c.i] === key ? 1 : 0; out[p++] = c.unsplit ? 1 : 0; out[p++] = c.noPrice ? 1 : 0; out[p++] = c.unlocated; out[p++] = c.rows.size;
    for (const [t, r] of c.rows) { out[p++] = t; out[p++] = r[0]; out[p++] = r[1]; out[p++] = r[2]; }
  }
  return out;
}
const sameInputs = (x: Float64Array, y: Float64Array) => { if (x.length !== y.length) return false; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; };
/**
 * Every session of the chart's bars with its volume profile and coverage (rules in the header), oldest first; plus the
 * developing POC / VAH / VAL at each bar (of the session the bar ends in, through that bar).
 */
export function sessionLevels(bars: Bar[], o: LevelsInput & { cache?: LevelsCache; /** false: session profiles only, no per-bar developing values (they stay null). */ developing?: boolean }) {
  const keyUs = o.keyUs ?? 1, va = o.valueArea ?? 0.7, parts = contributions(bars, o), developing = o.developing !== false;
  const dev = { poc: bars.map(() => null as number | null), vah: bars.map(() => null as number | null), val: bars.map(() => null as number | null), key: bars.map(() => null as number | null) };
  const loadedFrom = o.loadedFromUs ?? (bars.length ? (bars[0].history ? bars[0].sourceStart ?? lastObs(bars[0]) : bars[0].start) : 0);
  const endKey = bars.map(b => o.segmentOf(lastObs(b)));
  const byKey = new Map<number, typeof parts>(); for (const c of parts) { let l = byKey.get(c.key); if (!l) byKey.set(c.key, l = []); l.push(c); }
  const sessions: SessionProfile[] = [], seen = new Set<number>();
  for (const key of [...byKey.keys()].sort((x, y) => x - y)) {
    const list = byKey.get(key)!; seen.add(key);
    const sig = sessionInputs(list, key, endKey, va, keyUs, developing);
    let hit = o.cache?.get(key);
    if (!hit || !sameInputs(hit.sig, sig)) {
      const s: SessionProfile = { key, startUs: key * keyUs, first: list[0].i, last: list[list.length - 1].i, profile: finishProfile(new Map(), 0, va), complete: false, partial: false, noPrice: 0, unlocated: 0, unsplit: 0 };
      const rows = new Map<number, [number, number, number]>(), devs: [number, number | null, number | null, number | null][] = [];
      let total = 0;
      for (let j = 0; j < list.length; j++) {
        const c = list[j];
        if (c.unsplit) s.unsplit++;
        else {
          if (c.noPrice) { s.noPrice++; s.unlocated += c.unlocated; }
          for (const [t, r] of c.rows) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
        }
        // Developing values at a bar that ends in this session, once all of that bar's volume for this session is in.
        if (developing && (j + 1 === list.length || list[j + 1].i !== c.i) && endKey[c.i] === key) {
          if (total > 0) { const f = finishProfile(rows, total, va); devs.push([c.i, f.poc, f.vah, f.val]); } else devs.push([c.i, null, null, null]);
        }
      }
      s.profile = finishProfile(new Map([...rows].map(([t, r]) => [t, [r[0], r[1], r[2]] as [number, number, number]])), total, va);
      hit = { sig, s, dev: devs }; o.cache?.set(key, hit);
    }
    // A copy: complete / partial depend on the other sessions.
    const s = { ...hit.s }; sessions.push(s);
    for (const [i, poc, vah, val] of hit.dev) { dev.poc[i] = poc; dev.vah[i] = vah; dev.val[i] = val; dev.key[i] = key; }
  }
  if (o.cache) for (const k of [...o.cache.keys()]) if (!seen.has(k)) o.cache.delete(k);
  sessions.forEach((s, j) => { s.complete = j < sessions.length - 1; s.partial = j === 0 && loadedFrom > s.startUs; });
  return { sessions, developing: dev };
}

/**
 * Where a bar lies relative to a level's end: wholly before it (or at it), wholly after it, or crossing it. For a crossing
 * bar, tradeAfter(us) says whether a trade at time us is after the end.
 */
export type TouchBoundary = { side: (b: Bar, i: number) => 'before' | 'after' | 'cross'; tradeAfter: (us: number) => boolean };
/** A boundary at a time: a trade at or after endUs is after it (typed ranges, TPO windows). */
export const timeBoundary = (endUs: number): TouchBoundary => ({ tradeAfter: us => us >= endUs,
  side: b => b.start >= endUs ? 'after' : lastObs(b) < endUs ? 'before' : 'cross' });
/** A boundary after a session key: a trade in a later reset segment is after it (the profile levels' rule). */
export const sessionBoundary = (key: number, segmentOf: (us: number) => number): TouchBoundary => ({ tradeAfter: us => segmentOf(us) > key,
  side: b => segmentOf(lastObs(b)) <= key ? 'before' : segmentOf(b.start) > key ? 'after' : 'cross' });
/** A boundary after a bar index: later bars are wholly after it (whole-bar scopes: visible bars, swing legs). */
export const barBoundary = (last: number): TouchBoundary => ({ tradeAfter: () => false, side: (_b, i) => i > last ? 'after' : 'before' });
/**
 * The first bar from fromIndex on that trades at `tick` after the boundary (rules in the header, "Naked levels"): a bar
 * after it touches when its footprint has volume at the price — or, for a history bar without (full) price detail, when
 * the price is inside its low–high range (byRange); a tape-built bar crossing it touches with a trade after it at the
 * price; a history bar crossing it cannot tell before from after and is not counted (unknown += 1 per such bar checked).
 */
export function firstTouch(bars: Bar[], tick: number, fromIndex: number, boundary: TouchBoundary, tape?: Tape | null): { at: number | null; byRange: boolean; unknown: number } {
  let unknown = 0;
  for (let i = Math.max(0, fromIndex); i < bars.length; i++) {
    const b = bars[i]; if (!(b.volume > 0 || b.trades > 0) || !Number.isFinite(b.low)) continue;
    const side = boundary.side(b, i);
    if (side === 'before') continue;
    if (side === 'after') {
      const r = b.fp.get(tick);
      if (r && r[0] + r[1] + r[2] > 0) return { at: i, byRange: false, unknown };
      if (b.history && b.fpMissing && b.low <= tick && tick <= b.high) return { at: i, byRange: true, unknown }; // no price detail: judged by the range
      continue;
    }
    // Crosses the boundary: only its trades after it count.
    if (!b.history && b.first >= 0 && tape) { for (let j = b.first; j <= b.last && j < tape.length; j++) if (!(tape.flags[j] & FLAG.CANCELLED) && tape.tick[j] === tick && boundary.tradeAfter(tape.time[j])) return { at: i, byRange: false, unknown }; }
    else unknown++;
  }
  return { at: null, byRange: false, unknown };
}

export type NakedKind = 'poc' | 'vah' | 'val';
export type NakedLevel = { kind: NakedKind; tick: number; key: number; startUs: number;
  /** The session's last bar (the line starts there) and the first later bar that traded at the level (null: still naked). */
  fromIndex: number; touchedAt: number | null; partial: boolean; noPrice: boolean };
/**
 * Naked POC (and VAH / VAL) of the newest `max` completed sessions (rules in the header), newest session first, each with
 * the first later bar that traded at it (null while still naked).
 */
export function nakedLevels(bars: Bar[], sessions: SessionProfile[], o: { kinds?: NakedKind[]; max?: number; tape?: Tape | null; segmentOf: (us: number) => number }) {
  const kinds = o.kinds ?? ['poc'], max = Math.max(1, Math.min(50, o.max ?? 5)), out: NakedLevel[] = [], notes: LevelNote[] = [];
  const done = sessions.filter(s => s.complete && s.profile.poc !== null).slice(-max).reverse();
  let unknown = 0, byRange = 0;
  for (const s of done) for (const kind of kinds) {
    const tick = s.profile[kind]; if (tick === null) continue;
    // A later trade at the price (wholly later bars by footprint; a bar crossing out of the session by its trades after it).
    const t = firstTouch(bars, tick, s.last, sessionBoundary(s.key, o.segmentOf), o.tape);
    unknown += t.unknown; if (t.byRange) byRange++;
    out.push({ kind, tick, key: s.key, startUs: s.startUs, fromIndex: s.last, touchedAt: t.at, partial: s.partial, noPrice: s.noPrice > 0 });
  }
  if (unknown) notes.push({ level: 'info', text: unknown + ' check(s) against a history bar spanning a session boundary could not tell before from after: such a bar is not counted as revisiting a level' });
  if (byRange) notes.push({ level: 'info', text: byRange + ' level(s) counted as traded again by a history bar\'s low–high range (its source sent no price detail for all of its volume): the exact price may not have traded' });
  if (out.some(l => l.partial)) notes.push({ level: 'warn', text: 'the oldest session shown is partly loaded (the data starts after its open): its levels may differ from the full session\'s — load more history days' });
  if (out.some(l => l.noPrice)) notes.push({ level: 'warn', text: 'some sessions had traded volume without price detail: their levels come from the located prices only' });
  return { levels: out, notes };
}

export type VolumeNode = { kind: 'hvn' | 'lvn'; tick: number; volume: number; smoothed: number; prominence: number };
/** Peaks (high-volume nodes) and valleys (low-volume nodes) of a profile (rules in the header). */
export function volumeNodes(p: Profile, o: { smooth?: number; minPct?: number } = {}): { nodes: VolumeNode[]; smoothed: [number, number][] } {
  if (!p.rows.size) return { nodes: [], smoothed: [] };
  const w = Math.max(0, Math.min(20, Math.round(o.smooth ?? 2))), minPct = Math.max(0, Math.min(100, o.minPct ?? 10));
  const ticks = [...p.rows.keys()], lo = Math.min(...ticks), hi = Math.max(...ticks), n = hi - lo + 1;
  const vol = Array.from({ length: n }, (_, j) => { const r = p.rows.get(lo + j); return r ? r[0] + r[1] + r[2] : 0; });
  const s = vol.map((_, j) => { let sum = 0, c = 0; for (let k = Math.max(0, j - w); k <= Math.min(n - 1, j + w); k++) { sum += vol[k]; c++; } return sum / c; });
  const top = Math.max(...s), need = top * minPct / 100, nodes: VolumeNode[] = [];
  // Flat runs of equal smoothed values are one candidate (their lower-middle tick).
  for (let a = 0; a < n;) {
    let b = a; while (b + 1 < n && s[b + 1] === s[a]) b++;
    const left = a > 0 ? s[a - 1] : null, right = b < n - 1 ? s[b + 1] : null, mid = a + Math.floor((b - a) / 2);
    const isPeak = (left === null || left < s[a]) && (right === null || right < s[a]) && n > 1;
    const isValley = left !== null && right !== null && left > s[a] && right > s[a];
    if (isPeak) {
      // Each side: the lowest point from the run outward up to (not including) the nearest higher tick, or to the
      // profile's edge when there is none. A side with no ticks (the run is at the profile's edge) has no minimum.
      let mL = Infinity, k = a - 1; for (; k >= 0 && s[k] <= s[a]; k--) mL = Math.min(mL, s[k]); const higherL = k >= 0;
      let mR = Infinity, j = b + 1; for (; j < n && s[j] <= s[a]; j++) mR = Math.min(mR, s[j]); const higherR = j < n;
      // The documented two-sided rule: the higher of the two side minima (both sides always take part).
      const sides = [mL, mR].filter(Number.isFinite), prom = sides.length ? s[a] - Math.max(...sides) : 0;
      // Kept at the chosen prominence; the profile's highest smoothed volume always counts (unless the profile is flat).
      if (prom > 0 && (prom >= need || (!higherL && !higherR))) nodes.push({ kind: 'hvn', tick: lo + mid, volume: vol[mid], smoothed: s[a], prominence: prom });
    } else if (isValley) {
      let mL = s[a]; for (let k = a - 1; k >= 0 && s[k] >= s[a]; k--) mL = Math.max(mL, s[k]);
      let mR = s[a]; for (let k = b + 1; k < n && s[k] >= s[a]; k++) mR = Math.max(mR, s[k]);
      const depth = Math.min(mL, mR) - s[a];
      if (depth >= need && depth > 0) nodes.push({ kind: 'lvn', tick: lo + mid, volume: vol[mid], smoothed: s[a], prominence: depth });
    }
    a = b + 1;
  }
  return { nodes, smoothed: s.map((v, j) => [lo + j, v]) };
}

/** Comparable digest (tests, inspection hook). */
export const levelsDigest = (r: ReturnType<typeof sessionLevels>, naked?: ReturnType<typeof nakedLevels>, nodes?: VolumeNode[]) => ({
  sessions: r.sessions.map(s => [s.key, s.first, s.last, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total, s.complete, s.partial, s.noPrice, s.unlocated, s.unsplit]),
  developing: r.developing.poc.map((x, i) => [x, r.developing.val[i], r.developing.vah[i]]),
  naked: naked?.levels.map(l => [l.kind, l.tick, l.key, l.fromIndex, l.touchedAt, l.partial, l.noPrice]), nakedNotes: naked?.notes.map(n => n.level + ': ' + n.text),
  nodes: nodes?.map(x => [x.kind, x.tick, x.volume, Math.round(x.smoothed * 1000) / 1000, Math.round(x.prominence * 1000) / 1000]),
});

export type LevelSettings = { developing: boolean; developingVa: boolean; naked: boolean; nakedVa: boolean; nakedMax: number; touched: boolean; nodes: boolean; smooth: number; minPct: number; vaPercent: number; color: string };
export const defaultLevelSettings = (): LevelSettings => ({ developing: true, developingVa: false, naked: true, nakedVa: false, nakedMax: 5, touched: false, nodes: false, smooth: 2, minPct: 10, vaPercent: 70, color: '' });
/** Settings from a saved study: anything malformed is reported and replaced by the default (never guessed). */
export function readLevelSettings(x: any): { settings: LevelSettings; problems: string[] } {
  const s = defaultLevelSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  for (const k of ['developing', 'developingVa', 'naked', 'nakedVa', 'touched', 'nodes'] as const) if (x[k] !== undefined) { if (typeof x[k] === 'boolean') s[k] = x[k]; else problems.push('profile levels: ' + k + ' must be on or off: ' + (s[k] ? 'on' : 'off') + ' used'); }
  const num = (k: 'nakedMax' | 'smooth' | 'minPct' | 'vaPercent', lo: number, hi: number, what: string) => { if (x[k] === undefined) return; const n = Number(x[k]); if (Number.isInteger(n) && n >= lo && n <= hi) s[k] = n; else problems.push('profile levels: ' + what + ' must be a whole number ' + lo + '–' + hi + ': ' + s[k] + ' used'); };
  num('nakedMax', 1, 50, 'sessions checked'); num('smooth', 0, 20, 'node smoothing'); num('minPct', 1, 100, 'node prominence'); num('vaPercent', 50, 95, 'value area');
  if (x.color !== undefined) { if (typeof x.color === 'string' && (x.color === '' || /^#[0-9a-f]{6}$/i.test(x.color))) s.color = x.color; else problems.push('profile levels: unknown color: theme default used'); }
  return { settings: s, problems };
}

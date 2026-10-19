// The chart's session reset for overlays (PROJECT F09.08): ETH sessions, the RTH split, or a custom daily window. Rules
// (our implementation; docs/STUDIES.md#session-reset): the custom window is the TPO column's (tpo.ts tpoCustomWindowFor —
// one definition), clipped to the ETH session of its trading date, so every session is split into [open, window open),
// [window open, window close) and [window close, next open) exactly like the RTH split; a reset segment never spans two
// ETH sessions.

import { sessionStart, tradingDate, segmentStart } from '../core/session.mjs';
import { tpoCustomWindowFor, parseClock } from './tpo';

export type ResetMode = 'eth' | 'rth' | 'custom';
export type ResetWindow = { from: string; to: string };
export const defaultResetWindow = (): ResetWindow => ({ from: '08:30', to: '11:30' });

/** Start (UTC ms) of the custom-window reset segment containing ms (rules in the header). from / to: minutes after midnight. */
export function customSegmentStart(exchange: string, ms: number, fromMin: number, toMin: number): number {
  const start = sessionStart(exchange, ms), w = tpoCustomWindowFor(exchange, tradingDate(exchange, ms), fromMin, toMin);
  const open = Math.max(w.startUs / 1000, start), close = w.endUs / 1000;
  if (close <= open) return start; // the window lies wholly before this session: the session is not split
  return ms < open ? start : ms < close ? open : close;
}
/** The reset segment start (UTC ms) of ms for a mode; custom needs a valid window (readReset). */
export function resetSegmentStart(exchange: string, ms: number, mode: ResetMode, window?: ResetWindow): number {
  if (mode !== 'custom') return segmentStart(exchange, ms, mode);
  const f = parseClock(window?.from ?? ''), t = parseClock(window?.to ?? '');
  return f === null || t === null || f === t ? segmentStart(exchange, ms, 'eth') : customSegmentStart(exchange, ms, f, t);
}
/** Saved reset settings: an unknown mode or an unusable custom window is reported and ETH used. */
export function readReset(mode: any, window: any): { mode: ResetMode; window: ResetWindow; problems: string[] } {
  const problems: string[] = [], w = { ...defaultResetWindow() };
  if (window && typeof window === 'object') for (const k of ['from', 'to'] as const) if (window[k] !== undefined) { const v = String(window[k]).trim(); if (parseClock(v) !== null) w[k] = v; else problems.push('session reset: custom window ' + (k === 'from' ? 'start' : 'end') + ' ' + JSON.stringify(window[k]) + ' is not a time of day (HH:MM): ' + w[k] + ' used'); }
  let m: ResetMode = mode === 'rth' || mode === 'custom' ? mode : 'eth';
  if (mode !== undefined && mode !== 'eth' && mode !== 'rth' && mode !== 'custom') problems.push('session reset: unknown mode ' + JSON.stringify(mode) + ': ETH used');
  if (m === 'custom' && parseClock(w.from) === parseClock(w.to)) { problems.push('session reset: custom window ' + w.from + '–' + w.to + ' is empty (start = end): ETH used'); m = 'eth'; }
  return { mode: m, window: w, problems };
}
/** How the overlays reset, for their notes. */
export function resetText(mode: ResetMode, window?: ResetWindow): string {
  if (mode === 'rth') return 'the chart\'s RTH split (overnight, regular hours and post-close are separate sessions)';
  if (mode === 'custom') return 'the chart\'s custom window ' + (window?.from ?? '') + '–' + (window?.to ?? '') + ' exchange time (before, inside and after the window are separate sessions, each inside its trading session)';
  return 'each trading session';
}

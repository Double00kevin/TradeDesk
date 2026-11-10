// Row helpers of the watchlist: days to expiry, the market's gamma levels and the level confluence nearest the last price
// (docs/DEFINITIONS.md#watchlist-confluence). Pure except gammaOf, which reads the desk's held gamma levels.
import { confluenceClusters } from '../core/ownstudies.mjs';
import { toTick } from '../core/instrument.mjs';
import type { DeskContext } from './context';

export function daysToExpiry(exp: string | null | undefined, now = Date.now()) {
  const d = String(exp || '').replace(/[^0-9]/g, '').slice(0, 8); if (d.length !== 8) return null;
  return Math.ceil((Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) - now) / 86400e3);
}
/** A gamma level for a row's confluence (the chart's mapping: call wall, put wall, zero γ; prices in ticks). */
export type GammaLevel = { type: string; name: string; tick: number };
export type RowConfluence = { price: number; distance: number; score: number; confirmed: boolean; members: string[]; text: string };
/**
 * Watchlist confluence (TradeDesk's own; docs/DEFINITIONS.md#watchlist-confluence): the Confluence Identifier's
 * cluster rule (tolerance 4 ticks, ≥ 3 distinct source types) over the row's own levels — prior settlement, session open,
 * high, low, VWAP — and the market's gamma levels when the desk holds them. The cluster nearest the last price; null: none.
 */
export function rowConfluence(m: any, gamma: GammaLevel[] | null = null, tolerance = 4, minTypes = 3): RowConfluence | null {
  if (m?.last == null) return null;
  const lv: { price: number; type: string; name: string; final: boolean }[] = [];
  const add = (price: any, type: string, name: string, final: boolean) => { if (typeof price === 'number' && Number.isFinite(price)) lv.push({ price, type, name, final }); };
  add(m.settle, 'settle', 'prior settle', true); add(m.open, 'open', 'open', true); add(m.high, 'high', 'session high', false); add(m.low, 'low', 'session low', false); add(m.vwap, 'vwap', 'VWAP', false);
  for (const g of gamma || []) add(g.tick, g.type, g.name, true);
  const cl = confluenceClusters(lv, tolerance, minTypes); if (!cl.length) return null;
  const best = cl.slice().sort((a: any, b: any) => Math.abs(a.price - m.last) - Math.abs(b.price - m.last) || b.score - a.score)[0];
  const distance = best.price - m.last;
  return { price: best.price, distance, score: best.score, confirmed: best.confirmed, members: best.members.map((x: any) => x.name), text: (best.confirmed ? '' : '~') + (distance > 0 ? '+' : distance < 0 ? '−' : '') + Math.abs(distance) + 't ×' + best.score };
}
/** The market's gamma levels for its row confluence (the chart's mapping; DEFINITIONS #watchlist-confluence), or null. */
export function gammaOf(ctx: DeskContext, m: any): GammaLevel[] | null {
  const g: any = (ctx.stores as any).gex?.get?.(m.id); if (!g || g.status === 'unavailable' || !g.levels?.length || !(m.tickSize > 0)) return null;
  const map: [RegExp, string, string][] = [[/call_wall/, 'callWall', 'call wall'], [/put_wall/, 'putWall', 'put wall'], [/flip|zero/, 'zeroGamma', 'zero γ']];
  const out: GammaLevel[] = []; for (const l of g.levels) { if (l.zeroDte) continue; const k = map.find(([re]) => re.test(l.kind)); if (k && Number.isFinite(l.price)) out.push({ type: k[1], name: k[2], tick: toTick({ tickSize: m.tickSize } as any, l.price) }); }
  return out.length ? out : null;
}

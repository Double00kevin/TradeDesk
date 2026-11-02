// Shared plumbing for panels bound to one market via a link group: header with symbol
// button, source badge and link chip, plus watch/release handling.

import { h, menu } from '../ui';
import { LINK_COLORS, type DeskContext } from '../context';
import type { MarketStore } from '../store';
import { fmtReplayTime, replayTz } from '../replay-time';
import { holdWhileShown } from '../hidden-release';

/** "REPLAY 15:07:00 ▶" — the shared replay clock of the replay a market belongs to. */
export function replayBadgeText(ctx: DeskContext, marketId: string) {
  const r = ctx.replayOf(marketId);
  return r ? 'REPLAY ' + fmtReplayTime(r.clockUs, replayTz(), false).slice(0, 8) + (r.state === 'playing' ? ' ▶' : r.state === 'ended' ? ' (end)' : ' ❚❚') : 'REPLAY';
}

// onStore(store, keepView): keepView is true for a same-instrument replay retarget (a reopened replay, workspace.rebindReplays):
// the panel keeps its own view (e.g. the DOM's scrolled/centred price and follow choice); false for every other change.
export function marketBinding(ctx: DeskContext, state: any, doc: Document, header: HTMLElement, onStore: (store: MarketStore | null, keepView?: boolean) => void, title: (t: string) => void, label: string) {
  let marketId: string | null = state.marketId || null, linkGroup: string = state.link || 'green';
  let watch: { store: MarketStore; release: () => void; setExempt?: (b: boolean) => void } | null = null;
  let toolExempt = true; // runtime tool panels: exempt until the tool's manifest says otherwise (setHiddenExempt; docs/TOOLS.md#api)
  const symbolBtn = h('button', { class: 'tb-symbol', doc }, 'Select instrument');
  const badge = h('span', { class: 'source-badge', doc });
  const chip = h('button', { class: 'link-chip', title: 'Symbol link group', doc });
  header.prepend(symbolBtn, badge); header.append(chip);
  const update = () => {
    const [source, key] = (marketId || '|').split('|');
    symbolBtn.textContent = key ? key.split(':')[1] + ' · ' + key.split(':')[0] : 'Select instrument';
    badge.textContent = !marketId ? '' : source === 'rithmic' ? 'LIVE' : source === 'sim' ? 'SIMULATED' : source === 'schwab' ? 'LIVE L1 · SCHWAB' : source === 'alpaca' ? 'LIVE · ALPACA · SIDE INFERRED' : replayBadgeText(ctx, marketId);
    badge.className = 'source-badge ' + (source === 'rithmic' || source === 'schwab' || source === 'alpaca' ? 'live' : source === 'sim' ? 'sim' : 'replay');
    chip.style.background = LINK_COLORS[linkGroup];
    title((key ? key.split(':')[1] + ' · ' : '') + label);
  };
  const key = (id: string | null) => id ? id.split('|')[1] || '' : '';
  const set = (id: string | null, broadcast: boolean, keepView = false) => {
    if (id === marketId && watch) return;
    const keep = keepView && !!id && key(id) === key(marketId);
    watch?.release(); watch = null; marketId = id; state.marketId = id;
    // Hidden-panel policy (docs/WORKSPACE.md#hidden-panels): the watch is released after 30 s hidden and taken again when
    // shown (the store object stays the panel's; the server's snapshot rebuilds it). Runtime tool panels are exempt.
    if (id) {
      let store: MarketStore | null = null;
      const hold = holdWhileShown(header, () => { const w = ctx.stores.watch(id); store = w.store; return w.release; }, { exempt: label === 'Tool' && toolExempt, label: label + ' ' + id });
      watch = { store: store!, release: hold.dispose, setExempt: hold.setExempt };
    }
    onStore(watch?.store || null, keep); update();
    if (broadcast && id) ctx.setLinked(linkGroup, id, onLink);
  };
  const onLink = (id: string) => set(id, false);
  let unlink = ctx.joinLink(linkGroup, onLink);
  chip.addEventListener('click', () => menu(chip, Object.keys(LINK_COLORS).map(g => ({ label: g, checked: g === linkGroup, action: () => { unlink(); linkGroup = g; state.link = g; unlink = ctx.joinLink(g, onLink); update(); } }))));
  symbolBtn.addEventListener('click', async () => { const id = await ctx.pickInstrument(doc, marketId || undefined, { linked: linkGroup }); if (id) set(id, true); });
  update();
  if (marketId) set(marketId, false); else if (ctx.lastByGroup.get(linkGroup)) set(ctx.lastByGroup.get(linkGroup)!, false);
  const offStatus = ctx.stores.onStatus(() => { if (marketId?.startsWith('replay-')) badge.textContent = replayBadgeText(ctx, marketId); });
  return {
    get id() { return marketId; }, get link() { return linkGroup; },
    setMarket: (id: string) => set(id, true),
    retarget: (id: string) => set(id, false, true),
    /** Runtime tool panels: whether the hidden-panel release applies (API 2 tools without `background`; docs/TOOLS.md#api). */
    setHiddenExempt: (b: boolean) => { toolExempt = b; if (label === 'Tool') watch?.setExempt?.(b); },
    dispose: () => { unlink(); watch?.release(); offStatus(); },
  };
}

export { frameLoop } from '../frame'; // follows its panel between windows (see frame.ts)

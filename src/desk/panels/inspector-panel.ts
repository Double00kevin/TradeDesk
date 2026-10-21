// Inspector panel (detached inspection readout, F07.04 / F07.05; docs/CHART.md#inspection): the bar under the pointer of the
// charts in its link group — values, source, as-of, quality, study values and execution detail.
import { h, menu } from '../ui';
import { LINK_COLORS, type DeskContext } from '../context';
import { inspectionHtml, type BarInspection } from '../chart/inspect';
import { exchangeClock } from '../../core/session.mjs';
import type { Panel } from './panel';

const pad = (n: number) => String(n).padStart(2, '0');
/** A µs time in the market's exchange time (HH:MM:SS.mmm MM-DD). */
export function exchangeTimeText(market: string, us: number) {
  const ex = (market.split(':')[0] || 'CME'), p = exchangeClock(ex, us / 1000);
  return pad(p.hour) + ':' + pad(p.minute) + ':' + pad(p.second) + '.' + String(Math.floor(us / 1000) % 1000).padStart(3, '0') + ' ' + pad(p.month) + '-' + pad(p.day);
}

export function createInspectorPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  // Bound to one chart (an unlinked chart's own Inspector: state.chart is that chart's inspection id) or to a link group.
  let chartId: string | null = typeof state.chart === 'string' && state.chart ? state.chart : null;
  let group: string = state.link && state.link !== 'none' ? state.link : 'green', off = () => {};
  const chip = h('button', { class: 'link-chip', title: 'Link group', doc });
  const hint = () => chartId ? 'Hover the chart ' + (state.chartLabel || '') + ' (unlinked): the bar under the pointer is shown here.' : 'Hover a chart in this link group: the bar under the pointer is shown here (Bar details on hover is not needed).';
  const body = h('div', { class: 'inspector-body', doc }, h('div', { class: 'dim', doc }, hint()));
  const root = h('div', { class: 'panel inspector-panel', doc }, h('div', { class: 'chart-toolbar', doc }, h('span', { doc }, 'Inspector'), h('span', { class: 'tb-spacer', doc }), chip), body);
  const show = (info: BarInspection | null) => {
    if (!info) return; // keep the last bar when the pointer leaves
    body.innerHTML = inspectionHtml(info, us => exchangeTimeText(info.market, us)); body.dataset.market = info.market; body.dataset.start = String(info.start);
  };
  const join = () => {
    off(); off = ctx.joinInspect(chartId ? 'chart:' + chartId : group, show);
    chip.style.background = LINK_COLORS[chartId ? 'none' : group]; chip.title = chartId ? 'Bound to one unlinked chart' : 'Link group: ' + group;
    body.dataset.channel = chartId ? 'chart:' + chartId : group;
    title('Inspector · ' + (chartId ? (state.chartLabel || 'unlinked chart') : group));
  };
  chip.addEventListener('click', () => menu(chip, [
    ...(state.chart ? [{ label: 'The unlinked chart ' + (state.chartLabel || ''), checked: chartId !== null, action: () => { chartId = state.chart; join(); } }] : []),
    ...Object.keys(LINK_COLORS).filter(g => g !== 'none').map(g => ({ label: g, checked: !chartId && g === group, action: () => { chartId = null; group = g; join(); } }))]));
  join();
  return { element: root, kind: 'inspector', state: () => { const { chart: _c, ...rest } = state; return chartId ? { ...rest, link: 'none', chart: chartId } : { ...rest, link: group }; }, dispose: () => off() };
}

// Desk views of the platform batch (docs/DEFINITIONS.md#platform-final): the expected-move calibration report (P3; gamma
// panel) and the recording provenance lineage (P2; replay panel). Text builders are pure (tests/desk-platform-views.test.mjs).

import { h, dialog, toast } from './ui';

const pct = (x: number) => (x * 100).toFixed(1) + ' %';
const mb = (b: number) => (b / 1048576).toFixed(1) + ' MB';

/** Rows [capture key, horizon, result, detail] of a calibration report; `prefer` (a capture key) is listed first. */
export function calibrationRows(report: any, prefer: string | null = null): [string, string, string, string][] {
  const rows: [string, string, string, string][] = [];
  const list = [...(report?.rows || [])].sort((a: any, b: any) => Number(b.key === prefer) - Number(a.key === prefer));
  for (const x of list) {
    if (x.status !== 'ok') { rows.push([x.key, x.label, x.text, Object.keys(x.skipped || {}).length ? 'skipped ' + Object.entries(x.skipped).map(([k, v]) => v + ' ' + k).join(', ') : '']); continue; }
    const [c1, c2] = x.coverage;
    rows.push([x.key, x.label, `within 1σ ${pct(c1.share)} (95 % ${pct(c1.interval.low)}–${pct(c1.interval.high)}; normal ${pct(c1.normal)}) · within 2σ ${pct(c2.share)} (normal ${pct(c2.normal)})`,
      `${x.text} · scale ratio ${x.scaleRatio.toFixed(3)} · median z ${x.medianZ.toFixed(3)}`]);
  }
  if (!rows.length) rows.push(['—', '—', 'insufficient sessions: ' + (report?.captureKeys?.length ? 'no observation yet' : 'no chain captures stored yet'), '']);
  return rows;
}

/** Lines of the lineage view for one day (newest version first in the list of versions as built). */
export function lineageLines(d: any): { head: string; instruments: string[]; versions: string[]; altered: number } {
  const l = d.latest, versions: string[] = []; let altered = 0;
  for (const v of d.versions || []) {
    const c = v.change || {}, parts: string[] = [], alt = (c.changed || []).filter((x: any) => x.alteredAfterClosure).length; altered += alt;
    if (c.added?.length) parts.push(c.added.length + ' added'); if (c.removed?.length) parts.push(c.removed.length + ' removed');
    if (c.changed?.length) parts.push(c.changed.length + ' changed' + (alt ? ' (' + alt + ' altered after closure)' : ''));
    versions.push('v' + v.version + ' · ' + String(v.builtAt).slice(0, 19).replace('T', ' ') + ' UTC' + (v.provisional ? ' · provisional' : '') + ' · ' + (c.kind === 'first' ? 'first manifest' : c.kind === 'day removed' ? 'day removed' : parts.join(', ') || 'no change'));
  }
  const head = d.day + (d.recorded ? '' : ' (recording removed)') + ' — ' + (l ? 'manifest v' + l.version + (l.provisional ? ' (provisional)' : '') + ': ' + l.totals.files + ' files, ' + mb(l.totals.bytes) + ', ' + l.totals.records + ' records, sources ' + (l.sources.join(', ') || 'none') + ', SHA-256 ' + String(l.manifestSha256).slice(0, 12) + '…' + (l.totals.unknownWriter ? ', ' + l.totals.unknownWriter + ' files of unknown writer' : '') : 'no manifest yet');
  const instruments = (l?.instruments || []).map((i: any) => i.source + ' ' + i.instrument + ': ' + i.segments + ' files, ' + mb(i.bytes) + ', hours ' + i.hours.join(',') + (i.missingHours.length ? ' · missing hours ' + i.missingHours.join(',') : '') + (i.gaps ? ' · ' + i.gaps + ' GAP' : '') + (i.quiet ? ' · ' + i.quiet + ' quiet ≥ 2 min' : '') + (i.damaged.length ? ' · damaged ' + i.damaged.join(', ') : ''));
  return { head, instruments, versions, altered };
}

/** E26 calibration dialog (gamma panel). */
export async function showCalibration(request: (op: string, a?: any, ms?: number) => Promise<any>, prefer: string | null, doc: Document) {
  const body = h('div', { class: 'study-list', doc }, h('p', { class: 'dim', doc }, 'Reading TradeDesk\'s own chain captures…'));
  const shown = dialog('Expected-move calibration (own captures)', body, [{ id: 'close', label: 'Close' }], doc);
  try {
    const r = (await request('em-calibration', {}, 120000)).report;
    const table = h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Capture', 'Horizon', 'Result', 'Detail'].map(x => h('th', { doc }, x))),
      ...calibrationRows(r, prefer).map(row => h('tr', { doc }, ...row.map((c, i) => h('td', { class: i === 3 ? 'dim' : '', doc }, c)))));
    body.replaceChildren(table, h('p', { class: 'form-hint', doc }, r.note + '. Daily: close to close (last capture 15:45–16:00 New York), needs 20 session pairs; 30-minute: windows from 09:30, needs 10 sessions and 100 windows. Ledger: ' + r.ledger + '.'));
  } catch (e) { body.replaceChildren(h('p', { class: 'warn', doc }, 'Calibration unavailable: ' + (e as Error).message)); }
  return shown;
}

/** P2 lineage dialog (replay panel): every day with a recording or manifest; "Build manifest" builds that day's now. */
export async function showProvenance(request: (op: string, a?: any, ms?: number) => Promise<any>, doc: Document) {
  const body = h('div', { class: 'study-list', doc });
  const render = async () => {
    body.replaceChildren(h('p', { class: 'dim', doc }, 'Reading manifests…'));
    let days: any[] = []; try { days = (await request('provenance')).days || []; } catch (e) { body.replaceChildren(h('p', { class: 'warn', doc }, (e as Error).message)); return; }
    if (!days.length) { body.replaceChildren(h('p', { class: 'dim', doc }, 'No recordings and no manifests yet.')); return; }
    body.replaceChildren(...days.map(d => {
      const v = lineageLines(d), build = h('button', { class: 'btn small outline', doc, onclick: async () => {
        build.setAttribute('disabled', ''); build.textContent = 'Building…';
        try { const r = await request('provenance-build', { day: d.day }, 30 * 60e3); toast(d.day + ': ' + (r.written ? 'manifest v' + r.version + ' written' : 'unchanged (v' + r.version + ')'), 'info', doc); }
        catch (e) { toast(d.day + ': ' + (e as Error).message, 'error', doc); }
        await render();
      } }, d.recorded ? (d.latest ? 'Check again' : 'Build manifest') : 'Record removal');
      return h('div', { class: 'provenance-day', doc, style: { padding: '6px 0', borderBottom: '1px solid var(--border, #333)' } },
        h('div', { doc }, h('b', { doc }, v.head), ' ', build),
        ...v.instruments.map(t => h('div', { class: t.includes('missing') || t.includes('GAP') || t.includes('damaged') ? 'warn' : 'dim', doc }, t)),
        ...v.versions.map(t => h('div', { class: t.includes('altered') ? 'warn' : 'dim', doc }, '· ' + t)));
    }), h('p', { class: 'form-hint', doc }, 'Manifests: SHA-256 of every recording file, its writer (desk run, git commit), records, GAP messages, quiet stretches and missing hours; versions are never overwritten (docs/DEFINITIONS.md#recording-provenance). TradeDesk.cmd provenance builds them for every day.'));
  };
  const shown = dialog('Recording provenance', body, [{ id: 'close', label: 'Close' }], doc);
  await render();
  return shown;
}

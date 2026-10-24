// Replay panel: open a recorded time range for one or more instruments on ONE shared clock,
// control it (play/pause/speed/step/seek), send each instrument to a link group, open an
// unlinked chart for independent inspection, see what the recording is missing, and reopen
// replays saved when the desk stopped.

import { h, icon, toast } from '../ui';
import { LINK_COLORS, type DeskContext } from '../context';
import type { Panel } from './panel';
import { fmtReplayTime, fromInputValue, replayTz, setReplayTz, toInputValue, tzLabel, type ReplayTz } from '../replay-time';
import { replacementMap } from '../replay-rebind';
import { showProvenance } from '../platform-views';

type Range = { fromUs: number; toUs: number };
type Coverage = { present: number[]; missing: Range[]; absent: boolean; firstUs: number | null; lastUs: number | null; before: Range | null; after: Range | null; quiet: Range[]; gaps: number[]; damaged: Damaged[]; recovery?: Recovered[]; uncertain?: { hourUs: number; part: number; fromUs: number; toUs: number; lostFromUs: number | null; resumedUs: number | null; startsBeforeRange: boolean; endsAfterRange: boolean; inside?: boolean }[] };
/** A segment that is not intact, with its recovery figures (server/desk/recovery.mjs) when it was read by the recovery rules. */
type Damaged = { hourUs: number; part?: number; unreadableLines: number; truncated: boolean };
type Recovered = { hourUs: number; part: number; lines: number; torn: number; cuts: number; holes: number; unreadBytes: number; zeroBytes: number; droppedRecords: number; recoveredLines: number; altered: boolean };
type Active = { group: string; ids: string[]; keys: string[]; source: string; fromUs: number; toUs: number; firstUs: number; clockUs: number; state: string; speed: number; coverage: Record<string, Coverage>; books?: Record<string, { note?: string | null }>; links: string[] };

const GROUPS = ['green', 'blue', 'red', 'yellow', 'purple', 'orange'];
const STEPS: [string, any, string][] = [
  ['+1 event', { events: 1 }, 'Apply the next recorded message'], ['+10 events', { events: 10 }, 'Apply the next 10 recorded messages'],
  ['+1 s', { seconds: 1 }, 'Advance one second of replay time'], ['+10 s', { seconds: 10 }, 'Advance ten seconds'], ['+1 min', { seconds: 60 }, 'Advance one minute'],
  ['Next 1-min bar', { barSeconds: 60 }, 'Advance to the next one-minute boundary'], ['Next 5-min bar', { barSeconds: 300 }, 'Advance to the next five-minute boundary'],
];
const dur = (us: number) => { const s = Math.round(us / 1e6), one = (x: number) => x.toFixed(1).replace(/\.0$/, ''); return s >= 3600 ? one(s / 3600) + ' h' : s >= 60 ? (s < 600 ? one(s / 60) : String(Math.round(s / 60))) + ' min' : s + ' s'; };

type Timed = { kind: string; ms: number; budgetMs: number | null; over: boolean };
const BUDGET_KIND: Record<string, string> = { keyframe: 'from a keyframe', checkpoint: 'from a kept checkpoint', cold: 'rebuilt from the range start', forward: 'forward through the messages',
  'reopen-checkpoint': 'reopened from its checkpoint', 'reopen-keyframe': 'reopened from a keyframe', 'reopen-replay': 'reopened by replaying', open: 'opened' };
/** The last open/seek time against its budget (docs/DEFINITIONS.md#budgets), e.g. "Last seek 1.3 s (from a keyframe; budget 2 s)". */
export function budgetText(b: { lastOpen: Timed | null; lastSeek: Timed | null; misses: number } | null | undefined): { text: string; over: boolean } | null {
  const x = b?.lastSeek || b?.lastOpen; if (!x) return null;
  const s = (ms: number) => (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  return { text: (b!.lastSeek ? 'Last seek ' : 'Opened in ') + s(x.ms) + ' (' + (BUDGET_KIND[x.kind] || x.kind) + (x.budgetMs != null ? '; budget ' + s(x.budgetMs) : '') + ')' + (x.over ? ' — over budget' : '') + (b!.misses ? ' · ' + b!.misses + ' over budget in this replay' : ''), over: x.over };
}

/** One damaged segment in plain language: where, what was read, what was dropped or could not be read. */
export function damagedNote(d: Damaged, t: (us: number) => string, x?: Recovered): string {
  const where = 'Damaged recording in the hour starting ' + t(d.hourUs) + (d.part ? ' (segment ' + (d.part + 1) + ' of that hour)' : '');
  if (!x) return where + (d.truncated ? ' (file cut off)' : '') + (d.unreadableLines ? ' (' + d.unreadableLines + ' unreadable lines)' : '') + '.';
  const parts = [x.lines + ' records read'];
  if (d.truncated) parts.push('file cut off' + (x.torn ? ', the torn last record dropped' : ''));
  if (x.cuts) parts.push(x.cuts + ' cut-off part' + (x.cuts === 1 ? '' : 's') + ' read past');
  if (x.holes) parts.push(x.holes + ' damaged region' + (x.holes === 1 ? '' : 's') + ' not readable (' + x.unreadBytes + ' bytes' + (x.zeroBytes ? ', ' + x.zeroBytes + ' zero bytes from a power loss' : '') + ')');
  if (x.droppedRecords) parts.push(x.droppedRecords + ' records in damaged pieces dropped');
  if (x.recoveredLines) parts.push(x.recoveredLines + ' records recovered after the damage');
  if (x.altered) parts.push('checksum mismatch: some values may be wrong');
  const other = d.unreadableLines - x.torn; if (other > 0) parts.push(other + ' unreadable lines dropped');
  return where + ': ' + parts.join('; ') + '.';
}

/** Plain-language lines describing what a recording holds for one instrument (for warnings). */
export function coverageNotes(c: Coverage, tz: ReplayTz): string[] {
  const t = (us: number) => fmtReplayTime(us, tz, true).slice(0, 19);
  if (c.absent) return ['Nothing recorded in this range.'];
  const out: string[] = [];
  if (c.before) out.push('Recording starts at ' + t(c.before.toUs) + ' (nothing before it in the range).');
  if (c.after) out.push('Recording ends at ' + t(c.after.fromUs) + ' (nothing after it in the range).');
  for (const m of c.missing) out.push('Not recorded ' + t(m.fromUs) + ' – ' + t(m.toUs) + ' (desk was not recording).');
  for (const q of c.quiet) out.push('No messages ' + t(q.fromUs) + ' – ' + t(q.toUs) + ' (' + dur(q.toUs - q.fromUs) + ': feed or recorder gap, or no activity).');
  if (c.gaps.length) out.push('Data source reported lost data ' + c.gaps.length + '× (first at ' + t(c.gaps[0]) + ').');
  for (const d of c.damaged) out.push(damagedNote(d, t, (c.recovery || []).find(x => x.hourUs === d.hourUs && x.part === (d.part ?? 0))));
  // After a cut-off segment, what arrived before the recorder stopped but was not written is unknown. The interval
  // is the recording's own (last message before the cut → first after it), shown clipped to this range.
  for (const u of c.uncertain || []) out.push((u.inside ? 'Recording damaged' : 'Recording cut off') + ': messages received between ' + t(u.fromUs) + ' and ' + t(u.toUs) + ' may be missing'
    + (u.startsBeforeRange ? (u.lostFromUs != null ? ' (cut off after ' + t(u.lostFromUs) + ', before this range)' : ' (cut off before this range; no earlier message found)') : '')
    + (u.endsAfterRange ? (u.resumedUs != null ? ' (recording resumed at ' + t(u.resumedUs) + ', after this range)' : ' (no later recording found)') : ' (recording resumed at ' + t(u.resumedUs!) + ')') + '.');
  return out;
}

export function createReplayPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Replay');
  let tz: ReplayTz = replayTz();
  let catalog: any[] = [], saved: any[] = [], active: Active | null = null, disposed = false;
  const root = h('div', { class: 'panel replay-panel', doc });
  const openBox = h('div', { class: 'replay-open', doc }), activeBox = h('div', { class: 'replay-active', doc }), savedBox = h('div', { class: 'replay-saved', doc });
  const tzSel = h('select', { doc, class: 'replay-tz', title: 'Time zone for replay times' }, h('option', { value: 'local', doc }, 'Times: this computer (' + tzLabel('local') + ')'), h('option', { value: 'utc', doc }, 'Times: UTC'));
  tzSel.value = tz;
  tzSel.addEventListener('change', () => { tz = tzSel.value as ReplayTz; setReplayTz(tz); renderOpen(); renderActive(); renderSaved(); });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small outline', doc, onclick: () => void load() }, 'Refresh recordings'),
    h('button', { class: 'btn small outline', doc, title: 'Recording manifests and lineage: files, sizes, SHA-256, writers, gaps (docs/DEFINITIONS.md#recording-provenance)', onclick: () => void showProvenance((op, a, ms) => ctx.conn.request(op, a, ms), doc) }, 'Provenance'), h('span', { class: 'tb-spacer', doc }), tzSel), activeBox, openBox, savedBox);

  // ---- open ------------------------------------------------------------------------------------
  const sourceSel = h('select', { doc, class: 'replay-source' }, h('option', { value: 'rithmic', doc }, 'Rithmic recordings'), h('option', { value: 'sim', doc }, 'Simulated recordings'), h('option', { value: 'schwab', doc }, 'Schwab recordings'));
  sourceSel.value = state.source || 'rithmic';
  /** Recordings of every source the catalog holds (adapter sources by their label; DEFINITIONS B5). */
  function syncSources() {
    const have = new Set([...sourceSel.options].map(o => o.value)), statusSources: Record<string, any> = (ctx.stores as any).status?.sources || {};
    const ids = new Set<string>([...catalog.map((c: any) => String(c.source)), ...Object.keys(statusSources).filter(k => statusSources[k]?.adapter)]);
    for (const id of ids) if (id && !have.has(id)) sourceSel.append(h('option', { value: id, doc }, (statusSources[id]?.adapter?.label || id) + ' recordings'));
    if (state.source && sourceSel.value !== state.source && [...sourceSel.options].some(o => o.value === state.source)) sourceSel.value = state.source;
  }
  const fromIn = h('input', { type: 'datetime-local', step: 1, class: 'replay-from', doc }), toIn = h('input', { type: 'datetime-local', step: 1, class: 'replay-to', doc });
  const speedSel = h('select', { doc, class: 'replay-open-speed' }, ...[0.5, 1, 2, 5, 10, 25, 60, 120, 300, 1000].map(s => h('option', { value: String(s), doc }, s + '×'))); speedSel.value = '1';
  const chosen = new Set<string>(state.keys || []);
  let range: Range | null = state.range || null;
  sourceSel.addEventListener('change', () => { state.source = sourceSel.value; chosen.clear(); renderOpen(); });

  function instrumentsFor(source: string) {
    const by = new Map<string, Set<string>>();
    for (const c of catalog) if (c.source === source) { if (!by.has(c.instrument)) by.set(c.instrument, new Set()); by.get(c.instrument)!.add(c.day); }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }
  function renderOpen() {
    const list = instrumentsFor(sourceSel.value);
    if (range) { fromIn.value = toInputValue(range.fromUs, tz); toIn.value = toInputValue(range.toUs, tz); }
    const days = [...new Set(list.filter(([k]) => !chosen.size || chosen.has(k)).flatMap(([, d]) => [...d]))].sort().reverse();
    openBox.replaceChildren(
      h('div', { class: 'replay-section-head', doc }, 'Open a replay'),
      h('div', { class: 'replay-row', doc }, sourceSel, speedSel),
      h('div', { class: 'replay-label', doc }, 'Instruments (one shared clock; up to 12)'),
      list.length ? h('div', { class: 'replay-instruments', doc }, ...list.map(([k, d]) => {
        const box = h('input', { type: 'checkbox', doc, checked: chosen.has(k), 'data-key': k });
        box.addEventListener('change', () => { if (box.checked) chosen.add(k); else chosen.delete(k); state.keys = [...chosen]; renderOpen(); });
        return h('label', { class: 'replay-inst', doc }, box, ' ', h('b', { doc }, k), h('span', { class: 'dim', doc }, ' ' + d.size + ' day' + (d.size === 1 ? '' : 's')));
      })) : h('p', { class: 'dim', doc }, 'No recordings for this source yet. Every subscribed instrument is recorded automatically while the desk runs.'),
      h('div', { class: 'replay-label', doc }, 'Range (' + tzLabel(tz) + ')'),
      h('div', { class: 'replay-row', doc }, h('span', { doc }, 'From '), fromIn, h('span', { doc }, ' to '), toIn),
      ...(days.length ? [h('div', { class: 'replay-days', doc }, h('span', { class: 'dim', doc }, 'Whole recorded day (UTC): '), ...days.slice(0, 14).map(day => h('button', { class: 'chip', doc, 'data-day': day, onclick: () => { const f = Date.parse(day + 'T00:00:00Z') * 1000; range = { fromUs: f, toUs: f + 86400e6 - 1e6 }; state.range = range; renderOpen(); } }, day)))] : []),
      h('div', { class: 'replay-row', doc }, h('button', { class: 'btn small primary replay-open-btn', doc, onclick: () => void open() }, 'Open replay')));
  }
  async function open() {
    const fromUs = fromInputValue(fromIn.value, tz), toUs = fromInputValue(toIn.value, tz);
    if (!chosen.size) return toast('Choose at least one instrument.', 'warn', doc);
    if (fromUs == null || toUs == null || toUs <= fromUs) return toast('Choose a valid range (the end after the start).', 'warn', doc);
    range = { fromUs, toUs }; state.range = range;
    try {
      const r: any = await ctx.conn.request('replay-open', { source: sourceSel.value, keys: [...chosen], fromUs, toUs: toUs + 999999, speed: Number(speedSel.value) }, 600000);
      activate(r, sourceSel.value, Number(speedSel.value));
      if (r.saveError) toast('Replay opened, but its position cannot be saved: ' + r.saveError, 'warn', doc);
    } catch (e) { toast('Replay failed: ' + (e as Error).message, 'error', doc); }
  }

  // ---- active replay -----------------------------------------------------------------------------
  // broadcast: a NEW replay is shown in the link groups (its instruments cycle through the six colours). A REOPENED replay is
  // not: the panels of the layout follow it by themselves (workspace.rebindReplays), and a broadcast would move linked
  // panels of other sessions or live markets. A panel closed or replaced (workspace loaded) meanwhile does nothing.
  function activate(r: any, source: string, speed: number, broadcast = true) {
    if (disposed) return;
    const keys = r.ids.map((id: string) => id.split('|')[1]);
    active = { group: r.group, ids: r.ids, keys, source, fromUs: r.fromUs, toUs: r.toUs, firstUs: r.firstUs, clockUs: r.clockUs, state: 'paused', speed: Number(r.speed ?? speed) || 1, coverage: r.coverage || {}, books: r.books || {}, links: keys.map((_: string, i: number) => GROUPS[i % GROUPS.length]) };
    state.group = r.group; state.speed = speed;
    if (broadcast) active.ids.forEach((id, i) => ctx.setLinked(active!.links[i], id));
    renderActive(); void loadSaved();
  }
  const clockEl = h('div', { class: 'replay-clock', doc }), stateEl = h('span', { class: 'replay-state', doc }), bar = h('div', { class: 'replay-progress', doc }), fill = h('div', { class: 'replay-progress-fill', doc });
  bar.append(fill);
  bar.addEventListener('click', e => { if (!active) return; const rect = bar.getBoundingClientRect(), f = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)); void send('seek', Math.round(active.fromUs + f * (active.toUs - active.fromUs))); });
  function paintClock() {
    if (!active) return;
    clockEl.textContent = fmtReplayTime(active.clockUs, tz) + ' ' + tzLabel(tz);
    stateEl.textContent = active.state; stateEl.className = 'replay-state ' + active.state;
    fill.style.width = (100 * Math.min(1, Math.max(0, (active.clockUs - active.fromUs) / (active.toUs - active.fromUs)))).toFixed(2) + '%';
  }
  async function send(action: string, value?: any) {
    if (!active) return;
    try {
      const r: any = await ctx.conn.request('replay', { id: active.ids[0], action, value }, 600000);
      if (action === 'close') { active = null; state.group = null; renderActive(); void loadSaved(); return; }
      if (active) { active.clockUs = r.clockUs ?? active.clockUs; active.state = r.state || active.state; paintClock(); }
      if (r.saveError) toast('Replay position not saved: ' + r.saveError, 'warn', doc);
      if (r.cancelled) toast('That seek was replaced by a newer one.', 'info', doc);
    } catch (e) { toast((e as Error).message, 'error', doc); }
  }
  // The speed shown is the SESSION's speed (status.replays[].speed), like its clock and state: every control of a session
  // shows the same value, and a control opened, adopted or reloaded later shows the speed the session actually runs at
  // (Oct 13 checkpoint: two controls showed 1× while their replay ran at 5×). A change made here is kept on screen until
  // the status reports it (or 3 s pass), so a status sent just before the change does not flip the control back.
  let speedEl: HTMLSelectElement | null = null, pendingSpeed: { v: number; at: number } | null = null;
  function showSpeed(v: number) {
    if (!speedEl) return;
    const value = String(v);
    if (![...speedEl.options].some(o => o.value === value)) speedEl.append(h('option', { value, doc }, value + '×'));
    speedEl.value = value;
  }
  const budgetEl = h('div', { class: 'dim replay-budget', doc });
  function paintBudget(b: any) { const x = budgetText(b); budgetEl.textContent = x ? x.text : ''; budgetEl.className = (x?.over ? 'warn' : 'dim') + ' replay-budget'; }
  function renderActive() {
    if (!active) { speedEl = null; activeBox.replaceChildren(); return; }
    const a = active;
    const speed = h('select', { doc, class: 'replay-speed', title: 'Speed (× real time)' }, ...[0.5, 1, 2, 5, 10, 25, 60, 120, 300, 1000].map(s => h('option', { value: String(s), doc }, s + '×')));
    speedEl = speed; showSpeed(a.speed);
    speed.addEventListener('change', () => { const v = Number(speed.value); a.speed = v; state.speed = v; pendingSpeed = { v, at: Date.now() }; void send('speed', v); });
    const seekIn = h('input', { type: 'datetime-local', step: 1, class: 'replay-seek', doc, value: toInputValue(a.clockUs, tz) });
    const notes = a.keys.flatMap(k => a.coverage[k] ? coverageNotes(a.coverage[k], tz).map(n => h('div', { class: 'warn replay-note', doc }, h('b', { doc }, k + ': '), n)) : [])
      // A book the recording has that could not be warmed up at the range start (server book-warmup.mjs: no image, no day-keyframe chain).
      .concat(a.keys.flatMap(k => a.books?.[k]?.note ? [h('div', { class: 'warn replay-note replay-book-note', doc }, h('b', { doc }, k + ': '), a.books[k].note as string)] : []));
    activeBox.replaceChildren(
      h('div', { class: 'replay-section-head', doc }, 'Replay ', h('b', { doc }, a.keys.join(', ')), h('span', { class: 'dim', doc }, ' · ' + a.source + ' · ' + a.group)),
      h('div', { class: 'replay-row', doc }, clockEl, stateEl), bar, budgetEl,
      h('div', { class: 'replay-row replay-controls', doc },
        h('button', { class: 'icon-button replay-play', title: 'Play', doc, onclick: () => { a.state = 'playing'; void send('play'); } }, icon('play', '', doc)),
        h('button', { class: 'icon-button replay-pause', title: 'Pause', doc, onclick: () => void send('pause') }, icon('pause', '', doc)), speed,
        ...STEPS.map(([label, v, tip]) => h('button', { class: 'btn small outline replay-step', title: tip, 'data-step': label, doc, onclick: () => void send('step', v) }, label))),
      h('div', { class: 'replay-row', doc }, h('span', { doc }, 'Go to '), seekIn, h('button', { class: 'btn small outline replay-go', doc, onclick: () => { const t = fromInputValue(seekIn.value, tz); if (t == null) toast('Enter a valid time.', 'warn', doc); else void send('seek', t); } }, 'Go'),
        h('span', { class: 'tb-spacer', doc }), h('button', { class: 'btn small warn replay-close', doc, onclick: () => void send('close') }, 'Close replay')),
      h('div', { class: 'replay-label', doc }, 'Instruments — every panel showing them follows this one clock'),
      ...a.ids.map((id, i) => {
        const sel = h('select', { doc, class: 'replay-link', 'data-id': id }, ...['none', ...GROUPS].map(g => h('option', { value: g, doc }, g === 'none' ? 'Not shown' : 'Show in ' + g + ' group')));
        sel.value = a.links[i]; sel.style.borderColor = LINK_COLORS[a.links[i]];
        sel.addEventListener('change', () => { a.links[i] = sel.value; sel.style.borderColor = LINK_COLORS[sel.value]; ctx.setLinked(sel.value, id); });
        return h('div', { class: 'replay-row replay-inst-row', doc }, h('b', { doc }, a.keys[i]), sel,
          h('button', { class: 'btn small outline replay-inspect', title: 'A chart of this replay instrument outside every link group: pan and inspect without moving the linked panels', doc, onclick: () => ctx.openPanel ? ctx.openPanel('chart', { marketId: id, link: 'none' }) : toast('Open a chart and choose this instrument.', 'info', doc) }, 'Unlinked chart'));
      }),
      ...(notes.length ? [h('div', { class: 'replay-label', doc }, 'What the recording holds'), ...notes] : [h('div', { class: 'dim replay-note', doc }, 'Recording complete for this range.')]));
    paintClock();
  }
  // A replay this panel shows (or showed) that has since been reopened — here, in another Replay panel or window, or after
  // the desk restarted with this panel kept open — is replaced by a replay with a new group. The panel then shows and
  // controls the replay that replaced exactly its own session (status.replays[].replaced; replay-rebind.ts): clock,
  // Play/Pause/Seek/steps/speed/close and the instrument rows target the new ids. No link broadcast (the layout's panels
  // follow by themselves). Other sessions, even of the same instruments, are never adopted; a disposed panel does nothing.
  function adopt(x: any) {
    if (disposed) return;
    const prev = active, links = x.keys.map((k: string, i: number) => { const j = prev ? prev.keys.indexOf(k) : -1; return j >= 0 ? prev!.links[j] : GROUPS[i % GROUPS.length]; });
    state.group = x.group;
    active = { group: x.group, ids: x.ids, keys: x.keys, source: x.source, fromUs: x.fromUs, toUs: x.toUs, firstUs: x.firstUs, clockUs: x.clockUs, state: x.state, speed: Number(x.speed) || 1, coverage: prev && prev.fromUs === x.fromUs && prev.toUs === x.toUs ? prev.coverage : {}, books: prev && prev.fromUs === x.fromUs && prev.toUs === x.toUs ? prev.books : {}, links };
    state.speed = active.speed;
    renderActive(); void loadSaved();
  }
  const offStatus = ctx.stores.onStatus(s => {
    if (disposed) return;
    const replays = s?.replays || [];
    const group = active ? active.group : state.group;
    const r = group ? replays.find((x: any) => x.group === group) : null;
    if (active && r) {
      active.clockUs = r.clockUs; active.state = r.state; paintClock(); paintBudget(r.budgets);
      const sp = Number(r.speed);
      if (sp > 0) {
        if (pendingSpeed && sp === pendingSpeed.v) pendingSpeed = null;
        if (sp !== active.speed && !(pendingSpeed && Date.now() - pendingSpeed.at < 3000)) { pendingSpeed = null; active.speed = sp; state.speed = sp; showSpeed(sp); }
      }
      return;
    }
    // Not active yet but its replay is open: the status arrived after load() looked (a reload whose first status came late, or a
    // panel created before the desk's hello). Pick it up here — before, it stayed on "Open a replay" until the next manual
    // refresh (the late-status pickup defect; reproduced Oct 14 in production and candidate).
    if (r && !active) { void pickUp(r); return; }
    if (r || !group) return;
    const by = replacementMap(replays).get(group);
    if (by) adopt(by);
  });

  // ---- saved replays (reopen) --------------------------------------------------------------------
  function renderSaved() {
    const open = new Set((ctx.stores.status?.replays || []).map((r: any) => r.group));
    const rows = saved.filter(x => !open.has(x.group));
    savedBox.replaceChildren(...(rows.length ? [h('div', { class: 'replay-section-head', doc }, 'Saved replays (reopen where they stopped)'),
      ...rows.map(x => h('div', { class: 'replay-row replay-saved-row', doc, 'data-group': x.group },
        h('b', { doc }, x.keys.join(', ')), h('span', { class: 'dim', doc }, ' ' + x.source + ' · at ' + fmtReplayTime(x.clockUs, tz) + (x.legacy ? ' (approximate)' : '')),
        h('span', { class: 'tb-spacer', doc }),
        h('button', { class: 'btn small primary replay-reopen', doc, disabled: reopening.has(x.group), onclick: () => void reopen(x) }, reopening.has(x.group) ? 'Reopening…' : 'Reopen')))] : []));
  }
  // One Reopen per saved replay at a time from this control (a second click while it runs does nothing); the desk also
  // answers repeated or concurrent requests for the same saved replay with the one replay that replaced it (service.mjs).
  const reopening = new Set<string>();
  async function reopen(x: any) {
    if (reopening.has(x.group)) return;
    reopening.add(x.group); renderSaved();
    try {
      const r: any = await ctx.conn.request('replay-reopen', { group: x.group }, 600000);
      activate(r, x.source, x.speed, false);
      if (r.approximate) toast('Reopened at its saved time (' + r.approximate + ').', 'info', doc);
      if (r.saveError) toast('Reopened, but its position cannot be saved: ' + r.saveError, 'warn', doc);
    } catch (e) { toast('Reopen failed: ' + (e as Error).message, 'error', doc); }
    finally { reopening.delete(x.group); if (!disposed) renderSaved(); }
  }
  async function loadSaved() {
    try { saved = (await ctx.conn.request('replay-saved') as any).saved || []; } catch (e) { saved = []; savedBox.replaceChildren(h('p', { class: 'warn', doc }, 'Saved replays unavailable: ' + (e as Error).message)); return; }
    renderSaved();
  }
  async function load() {
    const savedLoad = loadSaved(); // the saved replays (Reopen) do not wait for the recording catalog, which can take seconds
    try { catalog = (await ctx.conn.request('replay-catalog') as any).catalog || []; }
    catch (e) { catalog = []; openBox.replaceChildren(h('p', { class: 'warn', doc }, 'Recordings unavailable: ' + (e as Error).message)); }
    syncSources();
    if (catalog.length) renderOpen();
    await savedLoad;
    // A replay this panel was showing (e.g. after a page reload) is picked up again if it is still open.
    const r = state.group && (ctx.stores.status?.replays || []).find((x: any) => x.group === state.group);
    if (r && !active) await pickUp(r);
  }
  // One pick-up at a time per group; the session's latest status (clock, state, speed) is applied when its coverage arrives.
  let picking: string | null = null;
  async function pickUp(r: any) {
    if (disposed || active || picking === r.group) return;
    picking = r.group;
    let coverage = {}, books = {}; try { const info = await ctx.conn.request('replay-info', { group: r.group }) as any; coverage = info.coverage || {}; books = info.books || {}; } catch { /* shown without the coverage notes */ }
    picking = null;
    if (disposed || active || (state.group && state.group !== r.group)) return;
    const now = (ctx.stores.status?.replays || []).find((x: any) => x.group === r.group) || r;
    active = { group: now.group, ids: now.ids, keys: now.keys, source: now.source, fromUs: now.fromUs, toUs: now.toUs, firstUs: now.firstUs, clockUs: now.clockUs, state: now.state, speed: Number(now.speed) || 1, coverage, books, links: now.keys.map((_: string, i: number) => GROUPS[i % GROUPS.length]) };
    state.speed = active.speed;
    renderActive(); void loadSaved();
  }
  // After the desk restarts, the saved replays (to reopen) are listed again as soon as the connection is back.
  let opened = false; const offConn = ctx.conn.onState(s => { if (s === 'open' && opened) void load(); if (s === 'open') opened = true; });
  renderOpen(); void load();
  return { element: root, kind: 'replay', state: () => ({ ...state, keys: [...chosen], range }), dispose: () => { disposed = true; offStatus(); offConn(); } };
}

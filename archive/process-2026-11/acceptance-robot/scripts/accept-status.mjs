#!/usr/bin/env node
// Acceptance bookkeeping (docs/handoff/2026-10-24-acceptance-status.md "Rule (applied by a script)"; the script itself was
// never committed — rewritten October 27, 2026). Read-only: it parses docs/ACCEPTANCE.md (the 220 rows: required check ids
// and the manual step), PROJECT.md (each row's state and whether its note says "Accepted on the desk October …"), STATUS.md
// (the "Accepted on the desk: N of 220" line) and the desk reports under runtime/acceptance (check id → PASS / SKIP / FAIL per
// run; a budgets report's verdicts count as checks), and prints what each row still needs. It changes nothing: a row's
// PROJECT note is written by Claude at the merge, after the evidence and an independent look review.
//
//   node scripts/acceptance/accept-status.mjs [--store runtime/acceptance] [--root .] [--since YYYY-MM-DD] [--json] [--check]
//
// --check exits 1 when the STATUS count does not equal the PROJECT notes, or a noted row's PROJECT state is not BUILT.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pushAll } from './lib/arrays.mjs'; // no call spread over a list (tests/acceptance-fullday.test.mjs guards scripts/acceptance)

const STUDY_GROUPS = { 'Conventional studies': 'Conventional', 'Auction and context studies': 'Context', 'Flow and inspection studies': 'Flow',
  'Exact DOM catalog names and variants': 'DOM', 'Additional named implementations retained': 'Named' };
const ACCEPTED = /\*\*Accepted on the desk [A-Z][a-z]+ \d{1,2}(?:, \d{4})?\*\*/; // any month ("Accepted on the desk November 3")

/** The 220 rows of docs/ACCEPTANCE.md: { id, kind, target, data, checks, manual, pass }. kind: feature | record | capability | study. */
export function parseAcceptance(text) {
  const m = text.indexOf('\n## Matrix'), s = text.indexOf('\n## Study inventory');
  if (m < 0 || s < 0) throw new Error('ACCEPTANCE.md: Matrix / Study inventory sections not found');
  const rows = (sec, study) => sec.split('\n').filter(l => /^\| /.test(l) && !/^\| Row \|/.test(l) && !/^\|---/.test(l)).map(l => {
    const c = l.split('|').slice(1, -1).map(x => x.trim());
    const id = c[0], checks = [...c[3].matchAll(/`([A-Z0-9-]+)`/g)].map(x => x[1]);
    const kind = study ? 'study' : /^F\d\d\.\d\d$/.test(id) ? 'feature' : /^E\d\d$/.test(id) ? 'record' : 'capability';
    return { id, kind, target: c[1], data: c[2], checks, manual: c[4], pass: c[5] };
  });
  return [...rows(text.slice(m, s), false), ...rows(text.slice(s), true)];
}

/**
 * PROJECT.md rows by acceptance key: { state, accepted, open: { live, kevin }, line }. Study rows are keyed "<Group>: <Name>" by
 * their section. `open`: the note's own open items — a live check still needed is marked "(C)", a step only Kevin can do "(D)"
 * (the October 24 rule: a row with an open C or D item is not accepted on evidence alone).
 */
export function parseProject(text) {
  const out = new Map(); let group = null, section = '';
  text.split('\n').forEach((l, i) => {
    const h = /^##+ (.*)$/.exec(l);
    if (h) { section = h[1].trim(); group = STUDY_GROUPS[section] ?? null; return; }
    if (!/^\| /.test(l) || /^\|---/.test(l)) return;
    const c = l.split('|').slice(1, -1).map(x => x.trim()); if (c.length < 3) return;
    // The state cell: the second column in most tables, the third in the feature checklist (id, title, state, notes).
    const first = c[0].replace(/\*\*/g, ''), si = [1, 2].find(i => /^(BUILT|PARTIAL|MISSING|BLOCKED|UNRESOLVED)$/.test((c[i] || '').replace(/\*\*/g, '')));
    if (si == null) return; const state = c[si].replace(/\*\*/g, '');
    let key = first;
    if (group) key = group + ': ' + first; // the study inventory's "<Group>: <Name>"
    else if (/^(F\d\d\.\d\d|E\d\d)\b/.test(first)) key = first.split(/\s/)[0];
    // "(C)" / "(D)", or inside a parenthesis "(live MBO check, C)".
    if (!out.has(key)) out.set(key, { state, accepted: ACCEPTED.test(l), open: { live: /\((?:[^()]*,\s*)?C\)/.test(l), kevin: /\((?:[^()]*,\s*)?D\)/.test(l) }, line: i + 1, section });
  });
  return out;
}

/** STATUS.md's "Accepted on the desk: N of 220" line with its per-kind figures, or null. */
export function parseStatusCount(text) {
  const m = /Accepted on the desk: (\d+) of (\d+)\.\*\* Features (\d+)\/(\d+), E records (\d+)\/(\d+), additional capabilities (\d+)\/(\d+), study inventory (\d+)\/(\d+)/.exec(text);
  return m ? { accepted: +m[1], total: +m[2], feature: +m[3], record: +m[5], capability: +m[7], study: +m[9] } : null;
}

/**
 * Every desk report under `store` (<date>/<run>/report.json; label "desk"; acceptance runs, platform-live runs and budgets):
 * check id → { pass: newest PASS { run, at }, last: newest result of any status { status, run, at } }. Reports before `since`
 * (YYYY-MM-DD, by folder date) are skipped.
 */
export function scanReports(store, { since = null } = {}) {
  const checks = new Map(), runs = [];
  if (!existsSync(store)) return { checks, runs };
  for (const day of readdirSync(store).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()) {
    if (since && day < since) continue;
    const dayDir = join(store, day);
    for (const run of readdirSync(dayDir).sort()) {
      const file = join(dayDir, run, 'report.json'); if (!existsSync(file)) continue;
      let r; try { r = JSON.parse(readFileSync(file, 'utf8')); } catch { runs.push({ day, run, error: 'unreadable' }); continue; }
      if (r.label !== 'desk') { runs.push({ day, run, skipped: 'not a desk report (' + (r.label || 'no label') + ')' }); continue; }
      const list = [...(r.checks || []), ...(r.verdicts || [])], at = r.startedAt || day, name = day + '/' + run;
      runs.push({ day, run, kind: r.kind || r.phase || 'report', checks: list.length });
      // One id can appear several times in one report (a budgets verdict per phase, a check per instrument): the run's result
      // for that id is PASS only when every one of them is PASS; otherwise the worst (FAIL before SKIP).
      const inRun = new Map();
      for (const c of list) { if (!c?.id || !c.status) continue; const s = inRun.get(c.id); inRun.set(c.id, s == null || s === 'PASS' ? c.status : s === 'FAIL' ? 'FAIL' : c.status === 'FAIL' ? 'FAIL' : s); }
      for (const [id, status] of inRun) {
        const e = checks.get(id) || { pass: null, last: null };
        if (!e.last || at >= e.last.at) e.last = { status, run: name, at };
        if (status === 'PASS' && (!e.pass || at >= e.pass.at)) e.pass = { run: name, at };
        checks.set(id, e);
      }
    }
  }
  return { checks, runs };
}

/** What a row's manual step needs: none | look | live | schwab | kevin | other. */
export function classifyManual(manual) {
  const t = String(manual || '');
  if (/^(None\b|Automated\b|—$|-$)/.test(t) || /nothing manual|^optional/i.test(t)) return 'none';
  if (/\bKevin\b/.test(t)) return 'kevin';
  if (/\bSchwab\b/.test(t)) return 'schwab';
  if (/\b[Ll]ive\b|market hours|\bRTH\b|Globex/.test(t)) return 'live';
  if (/screens\/looks-|\bLook at\b|LOOK-/.test(t)) return 'look';
  return 'other';
}

/**
 * One row judged: automated (PASS | incomplete | none), missing check ids, what it needs (the matrix's manual class, or the
 * PROJECT note's open live (C) / Kevin (D) item when the matrix step is none), PROJECT state / note, acceptable now — every
 * check PASS, nothing manual, no open item, state BUILT, as the October 24 rule says.
 */
export function judgeRow(row, project, checks) {
  const p = project.get(row.id) || null;
  const missing = row.checks.filter(id => !checks.get(id)?.pass);
  // A PASS that a newer run of the same check did not repeat (SKIP / FAIL after it) is stale: the newest evidence counts.
  const stale = row.checks.filter(id => { const e = checks.get(id); return e?.pass && e.last && e.last.status !== 'PASS' && e.last.at >= e.pass.at; }).map(id => { const e = checks.get(id); return id + ' ' + e.last.status + ' in ' + e.last.run + ' after PASS in ' + e.pass.run; });
  const passRuns = row.checks.filter(id => checks.get(id)?.pass).map(id => id + ' ' + checks.get(id).pass.run);
  const automated = row.checks.length ? (missing.length ? 'incomplete' : stale.length ? 'stale' : 'PASS') : 'none';
  const manualStep = classifyManual(row.manual), open = p?.open ?? { live: false, kevin: false };
  const manual = manualStep !== 'none' ? manualStep : open.kevin ? 'kevin' : open.live ? 'live' : 'none';
  const state = p?.state ?? 'not in PROJECT', accepted = p?.accepted ?? false;
  const acceptable = (automated === 'PASS' || automated === 'none') && manual === 'none' && state === 'BUILT';
  const needs = [...(manualStep !== 'none' ? ['manual step: ' + manualStep] : []), ...(open.live ? ['PROJECT note: open live item (C)'] : []), ...(open.kevin ? ['PROJECT note: open Kevin item (D)'] : []), ...stale.map(s => 'newest result not PASS: ' + s)];
  return { id: row.id, kind: row.kind, automated, missing, stale, passRuns, manual, needs, state, accepted, acceptable, projectLine: p?.line ?? null };
}

/** The whole picture: judged rows, counts by kind (noted accepted), the STATUS figures and the inconsistencies. */
export function acceptanceStatus({ acceptance, project, status, store, since = null }) {
  const rows = parseAcceptance(acceptance), proj = parseProject(project), st = parseStatusCount(status), { checks, runs } = scanReports(store, { since });
  const judged = rows.map(r => judgeRow(r, proj, checks));
  const kinds = ['feature', 'record', 'capability', 'study'], counts = {};
  for (const k of kinds) counts[k] = { total: judged.filter(j => j.kind === k).length, accepted: judged.filter(j => j.kind === k && j.accepted).length };
  const accepted = judged.filter(j => j.accepted).length;
  const problems = [];
  if (!st) problems.push('STATUS.md has no "Accepted on the desk: N of 220" line');
  else {
    if (st.accepted !== accepted) problems.push('STATUS says ' + st.accepted + ' accepted, PROJECT notes say ' + accepted);
    for (const k of kinds) if (st[k] !== counts[k].accepted) problems.push('STATUS ' + k + ' ' + st[k] + ' ≠ PROJECT notes ' + counts[k].accepted);
    if (st.total !== rows.length) problems.push('STATUS total ' + st.total + ' ≠ ' + rows.length + ' acceptance rows');
  }
  for (const j of judged) { if (j.state === 'not in PROJECT') problems.push(j.id + ': no PROJECT row found'); else if (j.accepted && j.state !== 'BUILT') problems.push(j.id + ': noted accepted but PROJECT state ' + j.state); }
  return { rows: judged, counts, accepted, total: rows.length, status: st, problems, runs, checksSeen: checks.size };
}

/** The report as Markdown. */
export function renderStatus(r) {
  const out = ['# Acceptance status (read-only; nothing changes)', '', 'Rows noted **Accepted on the desk** in PROJECT: **' + r.accepted + ' of ' + r.total + '**' +
    (r.status ? ' — STATUS says ' + r.status.accepted + ' of ' + r.status.total : '') + '. Desk reports read: ' + r.runs.filter(x => x.checks != null).length + ' (' + r.checksSeen + ' check ids seen).', ''];
  out.push('| Kind | Accepted | Total |', '|---|---|---|');
  for (const [k, c] of Object.entries(r.counts)) out.push('| ' + k + ' | ' + c.accepted + ' | ' + c.total + ' |');
  out.push('', '## Consistency', ''); pushAll(out, r.problems.length ? r.problems.map(p => '- **' + p + '**') : ['- STATUS and PROJECT agree; every noted row is BUILT.']);
  const cand = r.rows.filter(j => !j.accepted && j.acceptable);
  out.push('', '## Not noted, every automated check PASS on the desk, manual step none, no open item, state BUILT (' + cand.length + ')', '',
    'Candidates for a note at the next merge, each with the run its PASS comes from: whether that run is on a build at or after the row\'s code, inside the hours the matrix step names, and whether a look review is complete stays a human judgement (`--since` drops older runs).', '');
  pushAll(out, cand.length ? cand.map(j => '- ' + j.id + (j.automated === 'none' ? ' (no automated checks)' : ' — ' + j.passRuns.join(', '))) : ['- none']);
  out.push('', '## Pending rows by what they need', '');
  for (const cls of ['live', 'schwab', 'kevin', 'look', 'other', 'none']) {
    const list = r.rows.filter(j => !j.accepted && !j.acceptable && j.manual === cls);
    if (!list.length) continue;
    out.push('### ' + cls + ' (' + list.length + ')', '');
    pushAll(out, list.map(j => '- ' + j.id + ' — state ' + j.state + '; automated ' + j.automated + (j.missing.length ? ' (no PASS yet: ' + j.missing.join(', ') + ')' : '') + (j.needs.some(n => !n.startsWith('manual step')) ? '; ' + j.needs.filter(n => !n.startsWith('manual step')).join('; ') : '')));
    out.push('');
  }
  return out.join('\n');
}

function arg(name, dflt) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; }
if (process.argv[1] && /accept-status\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))) {
  const root = arg('--root', '.'), store = arg('--store', join(root, 'runtime', 'acceptance')), since = arg('--since', null);
  const read = f => readFileSync(join(root, f), 'utf8');
  const r = acceptanceStatus({ acceptance: read('docs/ACCEPTANCE.md'), project: read('archive/process-2026-11/PROJECT.md'), status: read('archive/process-2026-11/STATUS.md'), store, since });
  if (process.argv.includes('--json')) console.log(JSON.stringify({ ...r, rows: r.rows }, null, 1)); else console.log(renderStatus(r));
  if (process.argv.includes('--check') && r.problems.length) process.exit(1);
}

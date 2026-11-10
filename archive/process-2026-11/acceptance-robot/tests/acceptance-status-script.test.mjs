// scripts/acceptance/accept-status.mjs: the acceptance bookkeeping (October 24 rule, rewritten October 27, 2026). Synthetic
// documents and reports with hand-worked expectations, plus the real docs' row counts (93 / 28 / 16 / 88) and consistency.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAcceptance, parseProject, parseStatusCount, scanReports, classifyManual, judgeRow, acceptanceStatus, renderStatus } from '../scripts/acceptance/accept-status.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ACC = `# Acceptance

## Matrix

| Row | Target | Data | Automated | Manual step | Pass |
|---|---|---|---|---|---|
| F06.01 | Time bars | rec 2026-10-12, live RTH | \`CH-TIMEBARS\` \`CH-HISTWINDOW\` | Live RTH: Intraday history 5 days loads 5 days. | Bars equal. |
| F06.02 | Volume bars | rec 2026-10-12 | \`CH-VOLBARS\` | None beyond CH-VOLBARS. | Sums equal. |
| F06.03 | Range bars | rec 2026-10-12 | \`CH-VOLBARS\` | None beyond CH-VOLBARS. | Rows equal. |
| F06.04 | Daily bars | rec 2026-10-12 | — | None (automated elsewhere). | Equal. |
| E08 | Delta % | rec 2026-10-12 | \`ST-E08\` | Look at screens/looks-E08.png (\`--suite looks\`): glyphs on their bars. | Per DEFINITIONS. |
| Scanner | Scanner | live RTH | \`PLL-SCANNER\` | Live RTH: rows sort by volume. | Sorted. |
| Backup and recovery | Backup | rec | \`PL-BACKUP\` | Kevin names a backup folder. | Restores equal. |

## Study inventory

| Row | Target | Data | Automated | Manual step | Pass |
|---|---|---|---|---|---|
| Conventional: ADX | ADX | rec 2026-10-12 | \`ST-ADX\` | None beyond ST-ADX. | Per DEFINITIONS. |
| Flow: CVD | CVD | rec 2026-10-12 | \`ST-CVD\` | None beyond ST-CVD. | Per DEFINITIONS. |
| DOM: Important Levels | Important Levels | rec 2026-10-12 | \`ST-IMPORTANT\` \`BUD-SEEK-COLD\` | None (automated). | Per DEFINITIONS. |
`;
const PROJ = `# PROJECT

### F06 Chart construction and controls

| ID | State | Notes |
|---|---|---|
| F06.01 | BUILT | Step 4 (a live variable-tick check, C). |
| F06.02 | BUILT | Step 4; **Accepted on the desk October 23** (CH-VOLBARS PASS, run-191533). |
| F06.03 | BUILT | Step 4; a live check on a variable-tick instrument remains (C). |
| F06.04 | BUILT | Step 4; **Accepted on the desk November 3** (daily rows checked). |

### Proprietary and options study register

| ID and retained target | State | Notes |
|---|---|---|
| E08 — Delta % Highlight | BUILT | Own definition; **Accepted on the desk October 24** (ST-E08 PASS; look PASS). |

### Conventional studies

| Study | State | Notes |
|---|---|---|
| ADX | BUILT | Conventional. |

### Flow and inspection studies

| Study | State | Notes |
|---|---|---|
| CVD | BUILT | Flow. |

### Exact DOM catalog names and variants

| Name | State | Notes |
|---|---|---|
| Important Levels | PARTIAL | DOM Lvls column; **Accepted on the desk October 24** (noted wrongly: PARTIAL). |

## Additional retained capabilities

| Capability | State | Notes |
|---|---|---|
| Scanner | BUILT | Live. |
| Backup and recovery | BUILT | \`TradeDesk.cmd backup\`. |
`;
const STATUS = '**Accepted on the desk: 4 of 10.** Features 2/4, E records 1/1, additional capabilities 0/2, study inventory 1/3. Per-row evidence …';

async function reportsDir() {
  const dir = await mkdtemp(join(tmpdir(), 'td-accept-status-'));
  const put = async (day, run, body) => { await mkdir(join(dir, day, run), { recursive: true }); await writeFile(join(dir, day, run, 'report.json'), JSON.stringify(body)); };
  // Oct 23: CH-VOLBARS PASS, ST-ADX FAIL; Oct 24: ST-ADX PASS, ST-E08 PASS, CH-TIMEBARS PASS (CH-HISTWINDOW never run); a budgets run with BUD-SEEK-COLD PASS;
  // a container report (label "container") that must be ignored; a run with no report.json.
  await put('2026-10-23', 'run-191533', { label: 'desk', kind: 'acceptance-run', startedAt: '2026-10-23T20:00:00Z', checks: [{ id: 'CH-VOLBARS', status: 'PASS' }, { id: 'ST-ADX', status: 'FAIL' }, { id: 'ST-CVD', status: 'PASS' }] });
  await put('2026-10-24', 'run-081302', { label: 'desk', kind: 'acceptance-run', startedAt: '2026-10-24T13:13:02Z', checks: [{ id: 'ST-ADX', status: 'PASS' }, { id: 'ST-E08', status: 'PASS' }, { id: 'CH-TIMEBARS', status: 'PASS' }, { id: 'ST-IMPORTANT', status: 'SKIP' }, { id: 'ST-CVD', status: 'SKIP' }] });
  await put('2026-10-24', 'budgets-seeks-002327', { label: 'desk', phase: 'seeks', startedAt: '2026-10-24T05:23:27Z', verdicts: [{ id: 'BUD-SEEK-COLD', status: 'PASS' }, { id: 'BUD-FRAME', status: 'PASS' }, { id: 'BUD-FRAME', status: 'FAIL' }, { id: 'BUD-INPUT', status: 'SKIP' }, { id: 'BUD-INPUT', status: 'PASS' }] });
  await put('2026-10-22', 'run-000001', { label: 'container', checks: [{ id: 'CH-HISTWINDOW', status: 'PASS' }] });
  await mkdir(join(dir, '2026-10-25', 'run-empty'), { recursive: true });
  return dir;
}

test('parseAcceptance: rows, kinds, check ids and manual steps; parseProject: keys by section, state and the accepted note', () => {
  const rows = parseAcceptance(ACC);
  assert.deepEqual(rows.map(r => [r.id, r.kind]), [['F06.01', 'feature'], ['F06.02', 'feature'], ['F06.03', 'feature'], ['F06.04', 'feature'], ['E08', 'record'], ['Scanner', 'capability'], ['Backup and recovery', 'capability'], ['Conventional: ADX', 'study'], ['Flow: CVD', 'study'], ['DOM: Important Levels', 'study']]);
  assert.deepEqual(rows[0].checks, ['CH-TIMEBARS', 'CH-HISTWINDOW']); assert.deepEqual(rows[9].checks, ['ST-IMPORTANT', 'BUD-SEEK-COLD']); assert.deepEqual(rows[3].checks, []);
  const p = parseProject(PROJ);
  assert.deepEqual([...p.keys()], ['F06.01', 'F06.02', 'F06.03', 'F06.04', 'E08', 'Conventional: ADX', 'Flow: CVD', 'DOM: Important Levels', 'Scanner', 'Backup and recovery']);
  assert.deepEqual([p.get('F06.02').state, p.get('F06.02').accepted, p.get('F06.01').accepted, p.get('DOM: Important Levels').state, p.get('DOM: Important Levels').accepted], ['BUILT', true, false, 'PARTIAL', true]);
  // An open live item "(C)" and a Kevin item "(D)" in the note; a note dated in another month counts.
  assert.deepEqual([p.get('F06.03').open, p.get('F06.03').accepted, p.get('F06.04').accepted, p.get('F06.02').open], [{ live: true, kevin: false }, false, true, { live: false, kevin: false }]);
  assert.deepEqual(p.get('F06.01').open, { live: true, kevin: false }, '"(a live variable-tick check, C)" counts as an open live item');
  assert.deepEqual(parseStatusCount(STATUS), { accepted: 4, total: 10, feature: 2, record: 1, capability: 0, study: 1 });
  assert.equal(parseStatusCount('nothing here'), null);
});

test('classifyManual: none / look / live / schwab / kevin / other, in that priority', () => {
  assert.equal(classifyManual('None beyond CH-VOLBARS.'), 'none'); assert.equal(classifyManual('None (automated).'), 'none'); assert.equal(classifyManual('Automated by ST-X; nothing manual.'), 'none');
  assert.equal(classifyManual('Live RTH: Intraday history 5 days.'), 'live'); assert.equal(classifyManual('Schwab during market hours: the chain loads.'), 'schwab');
  assert.equal(classifyManual('Kevin hears the chime.'), 'kevin'); assert.equal(classifyManual('Look at screens/looks-E08.png (`--suite looks`).'), 'look');
  assert.equal(classifyManual('Record ESH7 beside ESZ6 first.'), 'other');
});

test('scanReports: newest PASS per check id over desk reports only; budgets verdicts count; container and empty runs skipped', async () => {
  const dir = await reportsDir();
  try {
    const { checks, runs } = scanReports(dir);
    assert.deepEqual(checks.get('ST-ADX'), { pass: { run: '2026-10-24/run-081302', at: '2026-10-24T13:13:02Z' }, last: { status: 'PASS', run: '2026-10-24/run-081302', at: '2026-10-24T13:13:02Z' } });
    assert.equal(checks.get('CH-HISTWINDOW'), undefined, 'the container report does not count');
    assert.deepEqual(checks.get('BUD-SEEK-COLD').pass.run, '2026-10-24/budgets-seeks-002327');
    assert.deepEqual(checks.get('ST-IMPORTANT'), { pass: null, last: { status: 'SKIP', run: '2026-10-24/run-081302', at: '2026-10-24T13:13:02Z' } });
    // One id twice in one report (a verdict per phase): PASS and FAIL → that run's result is FAIL; PASS and SKIP → SKIP.
    assert.deepEqual(checks.get('BUD-FRAME'), { pass: null, last: { status: 'FAIL', run: '2026-10-24/budgets-seeks-002327', at: '2026-10-24T05:23:27Z' } });
    assert.deepEqual(checks.get('BUD-INPUT').last.status, 'SKIP');
    assert.deepEqual(runs.filter(r => r.checks != null).map(r => r.run), ['run-191533', 'budgets-seeks-002327', 'run-081302']);
    assert.ok(runs.some(r => r.skipped?.startsWith('not a desk report')));
    // --since drops the October 23 run: CH-VOLBARS has no PASS any more.
    assert.equal(scanReports(dir, { since: '2026-10-24' }).checks.get('CH-VOLBARS'), undefined);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('judgeRow and acceptanceStatus: by hand — noted rows, candidates, pending groups and the consistency problems', async () => {
  const dir = await reportsDir();
  try {
    const r = acceptanceStatus({ acceptance: ACC, project: PROJ, status: STATUS, store: dir });
    const by = Object.fromEntries(r.rows.map(j => [j.id, j]));
    // F06.01: CH-TIMEBARS PASS, CH-HISTWINDOW never on the desk → incomplete; manual live; not acceptable.
    assert.deepEqual([by['F06.01'].automated, by['F06.01'].missing, by['F06.01'].manual, by['F06.01'].acceptable], ['incomplete', ['CH-HISTWINDOW'], 'live', false]);
    // F06.02: noted accepted; PASS; none. E08: noted; look. Scanner: PLL-SCANNER never run, live. Backup: PL-BACKUP never run, kevin.
    assert.deepEqual([by['F06.02'].accepted, by['F06.02'].acceptable, by['E08'].manual, by['Scanner'].automated, by['Backup and recovery'].manual], [true, true, 'look', 'incomplete', 'kevin']);
    // F06.03: CH-VOLBARS PASS and no matrix step, but the PROJECT note keeps an open live item (C): not a candidate, pending as live.
    assert.deepEqual([by['F06.03'].automated, by['F06.03'].manual, by['F06.03'].acceptable, by['F06.03'].needs], ['PASS', 'live', false, ['PROJECT note: open live item (C)']]);
    // F06.04: noted accepted in November, no automated checks.
    assert.deepEqual([by['F06.04'].accepted, by['F06.04'].automated], [true, 'none']);
    // CVD: ST-CVD PASS on Oct 23 but SKIP on Oct 24 — the newest result counts: stale, not a candidate, pending "none" with the reason.
    assert.deepEqual([by['Flow: CVD'].automated, by['Flow: CVD'].acceptable, by['Flow: CVD'].needs], ['stale', false, ['newest result not PASS: ST-CVD SKIP in 2026-10-24/run-081302 after PASS in 2026-10-23/run-191533']]);
    assert.deepEqual(by['Conventional: ADX'].passRuns, ['ST-ADX 2026-10-24/run-081302']);
    // ADX: ST-ADX PASS on Oct 24 (FAIL on Oct 23 does not matter), manual none, BUILT, not noted → the one candidate.
    assert.deepEqual([by['Conventional: ADX'].automated, by['Conventional: ADX'].acceptable, by['Conventional: ADX'].accepted], ['PASS', true, false]);
    // Important Levels: ST-IMPORTANT only SKIP → incomplete; PARTIAL; noted accepted → a consistency problem.
    assert.deepEqual([by['DOM: Important Levels'].automated, by['DOM: Important Levels'].state, by['DOM: Important Levels'].accepted], ['incomplete', 'PARTIAL', true]);
    assert.deepEqual(r.counts, { feature: { total: 4, accepted: 2 }, record: { total: 1, accepted: 1 }, capability: { total: 2, accepted: 0 }, study: { total: 3, accepted: 1 } });
    assert.equal(r.accepted, 4);
    assert.deepEqual(r.problems, ['DOM: Important Levels: noted accepted but PROJECT state PARTIAL']);
    const md = renderStatus(r);
    assert.match(md, /\*\*4 of 10\*\* — STATUS says 4 of 10/); assert.match(md, /## Not noted, every automated check PASS on the desk, manual step none, no open item, state BUILT \(1\)\n\n[^\n]+\n\n- Conventional: ADX — ST-ADX 2026-10-24\/run-081302\n/);
    assert.match(md, /### none \(1\)\n\n- Flow: CVD — state BUILT; automated stale; newest result not PASS: ST-CVD SKIP in 2026-10-24\/run-081302 after PASS in 2026-10-23\/run-191533/);
    assert.match(md, /### live \(3\)\n\n- F06.01 — state BUILT; automated incomplete \(no PASS yet: CH-HISTWINDOW\); PROJECT note: open live item \(C\)\n- F06.03 — state BUILT; automated PASS; PROJECT note: open live item \(C\)\n- Scanner — state BUILT; automated incomplete \(no PASS yet: PLL-SCANNER\)/);
    assert.match(md, /### kevin \(1\)\n\n- Backup and recovery/);
    // A STATUS line that disagrees is a problem too.
    const r2 = acceptanceStatus({ acceptance: ACC, project: PROJ, status: STATUS.replace('4 of 10', '5 of 10'), store: dir });
    assert.ok(r2.problems.includes('STATUS says 5 accepted, PROJECT notes say 4'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the real documents: 221 rows (89 / 28 / 16 / 88), every row has a PROJECT line, and STATUS agrees with the PROJECT notes', async () => {
  const [acceptance, project, status] = await Promise.all(['docs/ACCEPTANCE.md', 'archive/process-2026-11/PROJECT.md', 'archive/process-2026-11/STATUS.md'].map(f => readFile(join(ROOT, f), 'utf8')));
  const rows = parseAcceptance(acceptance);
  assert.deepEqual(['feature', 'record', 'capability', 'study'].map(k => rows.filter(r => r.kind === k).length), [89, 28, 16, 88]);
  const r = acceptanceStatus({ acceptance, project, status, store: join(ROOT, 'no-such-store') }); // no reports: the consistency checks only
  assert.deepEqual(r.problems.filter(p => /no PROJECT row/.test(p)), [], 'every acceptance row maps to a PROJECT row');
  assert.deepEqual(r.problems.filter(p => /STATUS/.test(p)), [], 'STATUS counts equal the PROJECT notes');
  assert.equal(r.total, 221);
});

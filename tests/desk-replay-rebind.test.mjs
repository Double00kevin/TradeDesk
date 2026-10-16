// Product-owned panel restoration after a saved replay is reopened (GPT rollout-v2 review, finding 1, Oct 13).
// A reopened replay gets a new group number; the panels of a restored layout still named the old one and showed nothing
// (the replay panel's link broadcast cycled 12 instruments through 6 colours and never reached directly bound panels).
// Server: each reopened replay reports the groups it replaced (status, reply, saved list across restarts), and those
// names are never handed out again. Client (src/desk/replay-rebind.ts): only panels naming a replaced group move, to the
// same instrument of the replay that replaced it; other sessions (same instruments too), live panels, open groups and
// instruments the replacement lacks are left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { H13, A, B, temp, trade, recordLines, deskFor, shutdown } from './helpers/replay-fixtures.mjs';
import { parseSavedReplays, REPLACED_MAX } from '../server/desk/service.mjs';
const { replacementMap, rebindId, planRebind } = await import('../src/desk/replay-rebind.ts');

const C = 'CME:6EZ6', MIN = 60e6;
const range = { source: 'sim', fromUs: H13, toUs: H13 + 3600e6 - 1 };
async function recording(root) {
  const lines = [];
  for (let m = 1; m < 50; m++) for (const [i, k] of [A, B, C].entries()) lines.push([H13 + m * MIN + i, trade(k, H13 + m * MIN + i, 6000 + m, 1 + i, 'B')]);
  await recordLines(join(root, 'live-store'), lines);
}

test('rebind plan: only panels naming a replaced group move, to the same instrument of the replay that replaced it', () => {
  const replays = [
    { group: 'replay-4', ids: ['replay-4|' + A, 'replay-4|' + B], replaced: ['replay-1'] }, // session X, reopened after a restart
    { group: 'replay-3', ids: ['replay-3|' + A, 'replay-3|' + C], replaced: [] }, // session Y (same ES), still open
    { group: 'replay-5', ids: ['replay-5|' + C], replaced: ['replay-3'] }, // a replay that claims an OPEN group: never applied
  ];
  const panels = [
    { id: 'es-x', marketId: 'replay-1|' + A }, { id: 'nq-x', marketId: 'replay-1|' + B }, { id: '6e-x', marketId: 'replay-1|' + C }, // C is not in replay-4
    { id: 'es-y', marketId: 'replay-3|' + A }, { id: '6e-y', marketId: 'replay-3|' + C },
    { id: 'live', marketId: 'rithmic|' + A }, { id: 'sim', marketId: 'sim|' + A }, { id: 'none', marketId: null }, { id: 'other', marketId: 'replay-9|' + A },
  ];
  assert.deepEqual(planRebind(panels, replays), [{ panel: 'es-x', from: 'replay-1|' + A, to: 'replay-4|' + A }, { panel: 'nq-x', from: 'replay-1|' + B, to: 'replay-4|' + B }]);
  const map = replacementMap(replays);
  assert.equal(map.has('replay-3'), false, 'an open group is never remapped');
  assert.equal(rebindId('replay-1|' + C, map), null, 'an instrument the replacement does not hold stays');
  assert.equal(rebindId('replay-1', map), null); assert.equal(rebindId('rithmic|' + A, map), null);
  // A chain of restarts: replay-7 replaced replay-4, which replaced replay-1 — a layout saved before both still follows.
  assert.deepEqual(planRebind([{ id: 'p', marketId: 'replay-1|' + B }], [{ group: 'replay-7', ids: ['replay-7|' + A, 'replay-7|' + B], replaced: ['replay-4', 'replay-1'] }]), [{ panel: 'p', from: 'replay-1|' + B, to: 'replay-7|' + B }]);
  assert.deepEqual(planRebind(panels, []), []); assert.deepEqual(planRebind(panels, undefined), []);
});

test('reopen reports the replaced groups (reply, status, saved list) across restarts; those names are never reused; other sessions untouched', async () => {
  const runtime = await temp();
  try {
    await recording(runtime);
    // Desk 1: two sessions with an overlapping instrument (A), both left at a position.
    const d1 = deskFor(runtime);
    const x = await d1.openReplay({ ...range, keys: [A, B] }), y = await d1.openReplay({ ...range, keys: [A, C] });
    assert.deepEqual([x.group, y.group, x.replaced, y.replaced], ['replay-1', 'replay-2', [], []]);
    await d1.controlReplay({ id: x.id, action: 'seek', value: H13 + 20 * MIN }); await d1.controlReplay({ id: y.id, action: 'seek', value: H13 + 30 * MIN });
    await d1.persistReplays(); await shutdown(d1);
    // Desk 2 (restart): reopen X only.
    const d2 = deskFor(runtime), savedX = (await d2.savedReplays()).find(s => s.group === 'replay-1');
    assert.equal(savedX.replaced, undefined, 'a never-reopened session has no lineage');
    const x2 = await d2.reopenReplay(savedX);
    assert.equal(x2.group, 'replay-3'); assert.deepEqual(x2.replaced, ['replay-1']);
    const st = d2.status().replays.find(r => r.group === 'replay-3');
    assert.deepEqual(st.replaced, ['replay-1']); assert.deepEqual(st.ids, ['replay-3|' + A, 'replay-3|' + B]);
    const saved2 = await d2.savedReplays();
    assert.deepEqual(saved2.map(s => [s.group, s.replaced ?? null]).sort(), [['replay-2', null], ['replay-3', ['replay-1']]], 'session Y is unchanged; X is saved under its new group with its lineage');
    // Client plan against desk 2's status: X panels follow, Y panels (same ES) do not.
    const plan = planRebind([{ id: 'xa', marketId: 'replay-1|' + A }, { id: 'ya', marketId: 'replay-2|' + A }, { id: 'yc', marketId: 'replay-2|' + C }], d2.status().replays);
    assert.deepEqual(plan, [{ panel: 'xa', from: 'replay-1|' + A, to: 'replay-3|' + A }]);
    // A new replay never reuses a replaced name (layouts may still name it).
    const fresh = await d2.openReplay({ ...range, keys: [B] }); assert.equal(fresh.group, 'replay-4');
    await d2.controlReplay({ id: fresh.id, action: 'close' });
    await d2.persistReplays(); await shutdown(d2);
    // Desk 3 (second restart): reopen X again — the lineage grows, newest first; Y still untouched.
    const d3 = deskFor(runtime), x3 = await d3.reopenReplay((await d3.savedReplays()).find(s => s.group === 'replay-3'));
    assert.deepEqual(x3.replaced, ['replay-3', 'replay-1']); assert.ok(!['replay-1', 'replay-2', 'replay-3'].includes(x3.group), x3.group + ' must not reuse a saved or replaced name');
    assert.deepEqual(planRebind([{ id: 'xa', marketId: 'replay-1|' + A }, { id: 'xb', marketId: 'replay-3|' + B }], d3.status().replays).map(p => p.to), [x3.group + '|' + A, x3.group + '|' + B]);
    assert.equal(x3.clockUs, H13 + 20 * MIN, 'reopened at its own saved position');
    await shutdown(d3);
    const file = JSON.parse(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8'));
    assert.deepEqual(file.sessions.find(s => s.group === x3.group).replaced, ['replay-3', 'replay-1']);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('saved-list lineage is validated; entries without it (production format) parse exactly as before', () => {
  const base = { group: 'replay-3', source: 'sim', keys: [A], fromUs: 1, toUs: 2e6, clockUs: 1, speed: 1, lines: 0, lastUs: 0, nextGridUs: 0, savedAt: 5 };
  const doc = s => JSON.stringify({ version: 2, sessions: [s] });
  assert.deepEqual(parseSavedReplays(doc(base))[0], { group: 'replay-3', source: 'sim', keys: [A], fromUs: 1, toUs: 2e6, clockUs: 1, speed: 1, savedAt: 5, lines: 0, lastUs: 0, nextGridUs: 0 });
  assert.deepEqual(parseSavedReplays(doc({ ...base, replaced: ['replay-1'] }))[0].replaced, ['replay-1']);
  for (const bad of [['replay-3'], ['x'], 'replay-1', Array.from({ length: REPLACED_MAX + 1 }, (_, i) => 'replay-' + (100 + i))]) assert.throws(() => parseSavedReplays(doc({ ...base, replaced: bad })), /replaced/, JSON.stringify(bad));
});

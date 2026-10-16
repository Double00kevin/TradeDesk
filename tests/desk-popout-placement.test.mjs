// Restored pop-out placement (GPT FIX3 review, Oct 12). Gap 1: with the permission denied, the clamped position
// (-1294 instead of +1273) was saved by the next autosave, so a later restore with the permission granted had
// nothing to move back to. Gap 2: a moveTo that returned normally was counted as a move without reading the
// position again. These tests drive the placement logic with stand-in windows, permission and screens.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
const { PopoutPlacement, NEAR_PX } = await import('../src/desk/popout-placement.ts');

/** A browser pop-out stand-in: the browser applies a move only when `applies` (and clamps when it is told to). */
function fakeWindow(x, y, { applies = true } = {}) {
  const w = { screenX: x, screenY: y, closed: false, moves: [], applies, moveTo(nx, ny) { w.moves.push([nx, ny]); if (w.applies) { w.screenX = nx; w.screenY = ny; } } };
  return w;
}
function env({ windows, permission = 'denied', screens = null }) {
  const e = { windows, perm: permission, scr: screens, timers: [], notes: [], logs: [], asked: 0,
    windowOf: panels => panels.map(p => e.windows[p]).find(Boolean) || null,
    permission: async ask => { if (ask) e.asked++; return e.perm; },
    screens: async () => e.scr,
    sleep: async () => {},
    schedule: (fn, ms) => { const t = { fn, ms, cancelled: false }; e.timers.push(t); return t; },
    cancel: t => { t.cancelled = true; },
    notify: (text, kind) => e.notes.push([kind, text]),
    log: d => e.logs.push(d),
    fire: () => { for (const t of e.timers.splice(0)) if (!t.cancelled) t.fn(); },
  };
  return e;
}
/** A saved Dockview layout with pop-out groups (panel ids p1…) at the given positions. */
const layout = positions => ({ grid: {}, panels: {}, popoutGroups: positions.map(([left, top], i) => ({ data: { id: 'g' + i, views: ['p' + (i + 1)], activeView: 'p' + (i + 1) }, gridReferenceGroup: 'g', position: { left, top, width: 800, height: 600 }, url: '/desk-popout.html' })) });
/** What toJSON reports after the browser opened the windows: their actual positions. */
const actual = (e, n) => ({ ...layout([]), popoutGroups: Array.from({ length: n }, (_, i) => { const w = e.windows['p' + (i + 1)]; return { ...layout([[w.screenX, w.screenY]]).popoutGroups[0], data: { id: 'g' + i, views: ['p' + (i + 1)] } }; }) });
const positions = l => l.popoutGroups.map(p => [p.position.left, p.position.top]);
const settle = () => new Promise(r => setImmediate(r));

test('denied → clamped → autosave keeps the intended positions → restart with the permission granted moves both back (confirmed by reading the positions again)', async () => {
  const e = env({ windows: { p1: fakeWindow(-1294, 120), p2: fakeWindow(-600, 400) } });
  const pl = new PopoutPlacement(e);
  pl.restore(layout([[1273, 120], [2600, 400]]));
  assert.deepEqual(positions(pl.preserve(actual(e, 2))), [[1273, 120], [2600, 400]], 'an autosave before the check (800 ms) keeps the intent');
  e.fire(); await settle();
  assert.equal(pl.unresolved, 2); assert.match(e.notes[0][1], /2 pop-out window\(s\) are not where the layout put them\. To restore them to other monitors, use Window → Allow pop-outs on all monitors\./);
  assert.deepEqual(e.windows.p1.moves, []); // nothing is attempted without the permission
  const saved = pl.preserve(actual(e, 2)); // autosave / before-unload after the failed restore
  assert.deepEqual(positions(saved), [[1273, 120], [2600, 400]], 'the clamped positions are not saved');
  // Desk closed and reopened later; the permission is granted now.
  const e2 = env({ windows: { p1: fakeWindow(-1294, 120), p2: fakeWindow(-600, 400) }, permission: 'granted' }), pl2 = new PopoutPlacement(e2);
  pl2.restore(saved); e2.fire(); await settle();
  assert.deepEqual([e2.windows.p1.moves, e2.windows.p2.moves], [[[1273, 120]], [[2600, 400]]]);
  assert.equal(pl2.unresolved, 0); assert.deepEqual(e2.notes, []);
  const r = e2.logs.at(-1); assert.deepEqual([r.attempted, r.moved, r.confirmed, r.unresolved], [2, 2, 2, 0]);
  assert.deepEqual(positions(pl2.preserve(actual(e2, 2))), [[1273, 120], [2600, 400]]);
});

test('a move the browser does not apply is not counted: it stays unresolved, visible, and the intent is still saved', async () => {
  const e = env({ windows: { p1: fakeWindow(-1294, 120, { applies: false }) }, permission: 'granted' });
  const pl = new PopoutPlacement(e); pl.restore(layout([[1273, 120]])); e.fire(); await settle();
  const r = e.logs.at(-1);
  assert.deepEqual([r.attempted, r.moved, r.confirmed, r.unresolved, r.reasons], [1, 0, 0, 1, ['move not applied']]);
  assert.equal(pl.unresolved, 1); assert.match(e.notes[0][1], /not where the layout put them\. The browser did not move them; the saved arrangement is kept\./);
  assert.deepEqual(positions(pl.preserve(actual(e, 1))), [[1273, 120]]);
  // A move that lands somewhere else (more than NEAR_PX away) is not a success either.
  const w = fakeWindow(-1294, 120); w.moveTo = (x, y) => { w.moves.push([x, y]); w.screenX = x - NEAR_PX - 1; w.screenY = y; };
  const e2 = env({ windows: { p1: w }, permission: 'granted' }), pl2 = new PopoutPlacement(e2); pl2.restore(layout([[1273, 120]])); e2.fire(); await settle();
  assert.deepEqual([e2.logs.at(-1).moved, pl2.unresolved], [0, 1]);
});

test('the saved monitor is not connected: no move, unresolved with that reason, intent kept; placed once it is connected again', async () => {
  const left = { left: -1920, top: 0, width: 1920, height: 1080 }, right = { left: 0, top: 0, width: 2560, height: 1440 };
  const e = env({ windows: { p1: fakeWindow(-1294, 120) }, permission: 'granted', screens: [left] });
  const pl = new PopoutPlacement(e); pl.restore(layout([[1273, 120]])); e.fire(); await settle();
  assert.deepEqual([e.windows.p1.moves, e.logs.at(-1).reasons, pl.unresolved], [[], ['monitor not connected'], 1]);
  assert.match(e.notes[0][1], /The monitor they were on is not connected/);
  assert.deepEqual(positions(pl.preserve(actual(e, 1))), [[1273, 120]]);
  e.scr = [left, right]; await pl.check(true);
  assert.deepEqual([e.windows.p1.moves, pl.unresolved, e.asked], [[[1273, 120]], 0, 1]);
  assert.deepEqual(e.notes.at(-1), ['info', '1 pop-out window(s) are where the layout put them.']);
});

test('the user moving a not-restored window is their arrangement: saved as moved, never moved back', async () => {
  const e = env({ windows: { p1: fakeWindow(-1294, 120), p2: fakeWindow(-600, 400) } });
  const pl = new PopoutPlacement(e); pl.restore(layout([[1273, 120], [2600, 400]])); e.fire(); await settle();
  e.windows.p1.screenX = -300; e.windows.p1.screenY = 500; // dragged by the user
  assert.deepEqual(positions(pl.preserve(actual(e, 2))), [[-300, 500], [2600, 400]]);
  e.windows.p2.screenX = 200; // also dragged, and no save happens before the next check
  e.perm = 'granted'; await pl.check(true);
  assert.deepEqual([e.windows.p1.moves, e.windows.p2.moves, pl.unresolved, e.logs.at(-1).userMoved], [[], [], 0, 1]);
  assert.deepEqual(e.notes.at(-1), ['info', '1 you moved yourself were left where you put them.']); // not a placement success
  assert.deepEqual(positions(pl.preserve(actual(e, 2))), [[-300, 500], [200, 400]]);
  // Already where the layout put it: confirmed with no move.
  const e2 = env({ windows: { p1: fakeWindow(1280, 110) } }), pl2 = new PopoutPlacement(e2); pl2.restore(layout([[1273, 120]])); e2.fire(); await settle();
  assert.deepEqual([e2.windows.p1.moves, pl2.unresolved, e2.notes, e2.logs.at(-1).confirmed], [[], 0, [], 1]);
});

test('another workspace loaded while a placement check is pending or running: the old check does nothing', async () => {
  const e = env({ windows: { p1: fakeWindow(-1294, 120), p2: fakeWindow(10, 10) }, permission: 'granted' });
  const pl = new PopoutPlacement(e);
  pl.restore(layout([[1273, 120]])); const oldTimer = e.timers[0];
  pl.restore({ popoutGroups: [] }); // the other workspace has no pop-outs
  assert.equal(oldTimer.cancelled, true); oldTimer.fn(); await settle();
  assert.deepEqual([e.windows.p1.moves, e.notes, e.logs, pl.intents], [[], [], [], []]);
  assert.deepEqual(positions(pl.preserve(actual(e, 1))), [[-1294, 120]], 'the new workspace saves what is there');
  // A check already waiting for a move to settle when the workspace changes: no report, no notice.
  let release; e.sleep = () => new Promise(r => { release = r; });
  e.windows.p1.applies = false; pl.restore(layout([[1273, 120]])); const running = pl.check(false); await settle();
  pl.reset(); release(); assert.equal(await running, null);
  assert.deepEqual([e.notes, e.logs], [[], []]);
});

test('autosave while a programmatic move is settling keeps the intent; a move that lands elsewhere stays unresolved and is never reported as success (GPT FIX4 review)', async () => {
  // GPT's exact case: intended 1273, denied first (found at -1294), then granted; moveTo lands at 200; autosave runs during the settle.
  const w = fakeWindow(-1294, 120); w.moveTo = (x, y) => { w.moves.push([x, y]); w.screenX = 200; };
  const e = env({ windows: { p1: w } }), pl = new PopoutPlacement(e);
  let release; e.sleep = () => new Promise(r => { release = r; });
  pl.restore(layout([[1273, 120]])); e.fire(); await settle();
  e.perm = 'granted'; const running = pl.check(true); await settle();
  assert.equal(w.screenX, 200); assert.ok(release, 'the move is settling');
  assert.deepEqual(positions(pl.preserve(actual(e, 1))), [[1273, 120]], 'the autosave during the settle keeps the intent');
  assert.equal(pl.intents.length, 1);
  release(); const report = await running;
  assert.deepEqual([report.attempted, report.moved, report.confirmed, report.unresolved, report.reasons], [1, 0, 0, 1, ['move not applied']]);
  assert.match(e.notes.at(-1)[1], /1 pop-out window\(s\) are not where the layout put them\. The browser did not move them/);
  assert.ok(!e.notes.some(n => n[0] === 'info'), 'no success notice');
  assert.deepEqual(positions(pl.preserve(actual(e, 1))), [[1273, 120]], 'still the intent after the failed move');
  // The window stays at 200 (where the move left it): not a user move. A later real drag is.
  w.screenX = 640; assert.deepEqual(positions(pl.preserve(actual(e, 1))), [[640, 120]]);
});

test('several windows: autosave while the first is settling keeps every intent; the second is moved after the first is read back', async () => {
  const a = fakeWindow(-1294, 120), b = fakeWindow(-600, 400, { applies: false });
  const e = env({ windows: { p1: a, p2: b }, permission: 'granted' }), pl = new PopoutPlacement(e);
  const releases = []; e.sleep = () => new Promise(r => releases.push(r));
  pl.restore(layout([[1273, 120], [2600, 400]])); e.fire(); await settle();
  assert.deepEqual([a.moves, b.moves, releases.length], [[[1273, 120]], [], 1]); // one move at a time
  assert.deepEqual(positions(pl.preserve(actual(e, 2))), [[1273, 120], [2600, 400]]);
  releases[0](); await settle();
  assert.deepEqual([b.moves, releases.length], [[[2600, 400]], 2]);
  assert.deepEqual(positions(pl.preserve(actual(e, 2))), [[1273, 120], [2600, 400]], 'b is moving: intent kept; a is confirmed there');
  releases[1](); await settle();
  const r = e.logs.at(-1); assert.deepEqual([r.attempted, r.moved, r.confirmed, r.unresolved], [2, 1, 1, 1]);
  assert.deepEqual(positions(pl.preserve(actual(e, 2))), [[1273, 120], [2600, 400]]);
});

test('concurrent checks run one after the other (no double move, one report each); a layout replaced during a move settles nothing', async () => {
  const w = fakeWindow(-1294, 120), e = env({ windows: { p1: w }, permission: 'granted' }), pl = new PopoutPlacement(e);
  const releases = []; e.sleep = () => new Promise(r => releases.push(r));
  pl.restore(layout([[1273, 120]]));
  const first = pl.check(true), second = pl.check(true); await settle();
  assert.deepEqual([w.moves.length, releases.length], [1, 1]);
  releases[0](); const [r1, r2] = await Promise.all([first, second]);
  assert.deepEqual([r1.moved, r1.confirmed, r2.attempted, r2.confirmed, w.moves.length], [1, 1, 0, 0, 1]); // the second finds it confirmed: nothing to do
  assert.deepEqual(e.notes, [['info', '1 pop-out window(s) are where the layout put them.'], ['info', '1 pop-out window(s) are where the layout put them.']]);
  // Layout replaced (another workspace) while a move is settling: no report, no notice, the new layout saved as it is.
  const v = fakeWindow(-1294, 120, { applies: false }), e2 = env({ windows: { p1: v }, permission: 'granted' }), pl2 = new PopoutPlacement(e2);
  const rel2 = []; e2.sleep = () => new Promise(r => rel2.push(r));
  pl2.restore(layout([[1273, 120]])); const run = pl2.check(false); await settle();
  pl2.restore({ popoutGroups: [] }); rel2[0](); assert.equal(await run, null);
  assert.deepEqual([e2.notes, e2.logs, pl2.intents], [[], [], []]);
});

test('a request queued for a replaced layout is dropped before any prompt, move, log or notice; a new request for the new layout works (GPT FIX5 review)', async () => {
  for (const replace of ['load', 'default layout']) {
    const p1 = fakeWindow(-1294, 0), p2 = fakeWindow(10, 0);
    const e = env({ windows: { p1, p2 }, permission: 'granted' }), pl = new PopoutPlacement(e);
    const releases = []; e.sleep = () => new Promise(r => releases.push(r));
    let asked = 0; const perm = e.permission; e.permission = async ask => { asked++; return perm(ask); };
    pl.restore(layout([[1273, 0]])); // layout A: p1
    const running = pl.check(false); await settle(); assert.equal(releases.length, 1, replace + ': A\'s check is settling its move');
    const queuedTimer = pl.check(false), queuedMenu = pl.check(true), queuedAgain = pl.check(false); // timer and menu requests for A, queued
    const promptsBefore = asked;
    if (replace === 'load') pl.restore({ popoutGroups: [{ position: { left: 2600, top: 0, width: 800, height: 600 }, data: { views: ['p2'] } }] }); // layout B: p2
    else { pl.reset(); }
    releases[0]();
    assert.deepEqual(await Promise.all([running, queuedTimer, queuedMenu, queuedAgain]), [null, null, null, null], replace);
    assert.deepEqual([p2.moves, asked - promptsBefore, e.logs, e.notes], [[], 0, [], []], replace + ': B untouched; no prompt, log or notice from A');
    if (replace === 'load') { // a request made for B works
      const fresh = pl.check(true); await settle(); releases.at(-1)();
      const r = await fresh; assert.deepEqual([p2.moves, r.moved, r.confirmed], [[[2600, 0]], 1, 1]);
    }
  }
});

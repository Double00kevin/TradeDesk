// Pop-out window size across reloads (GPT FIX11 Windows checkpoint, Oct 13). The saved layout records each pop-out's
// CONTENT size (Dockview PopoutWindow.dimensions: innerWidth/innerHeight) and Dockview reopens it with
// window.open(url, name, "width=W,height=H"). In Kevin's Chrome app windows those numbers became the OUTER size, so each
// F5 lost the window frame: all three windows −16 px wide and −39 px high per reload (864×1321 saved → outer 864×1321,
// content 848×1282). The fix (popout-placement.ts fitSize) measures the content size the browser gave and corrects it
// once by the measured difference; a browser that already gives the content size is left alone; a refused correction
// keeps the requested size in saved layouts; a size the user sets wins. These tests drive the placement logic with
// stand-in browsers (no frame size is assumed by the code under test; the stand-ins differ in how they apply sizes).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
const { PopoutPlacement } = await import('../src/desk/popout-placement.ts');

/**
 * A browser window stand-in. mode 'outer': window.open's width/height become the OUTER size (frame fw×fh added around
 * the content) — the measured Windows Chrome app-window behaviour. mode 'inner': they become the content size.
 * resizeBy changes the outer size (as browsers do); `refuses` makes it a no-op; `maxOuter` clamps like a small screen.
 */
function browser({ mode, fw = 16, fh = 39, refuses = false, maxOuter = null }) {
  return {
    open(width, height) {
      const clamp = (w, h) => maxOuter ? [Math.min(w, maxOuter[0]), Math.min(h, maxOuter[1])] : [w, h];
      let [ow, oh] = clamp(mode === 'outer' ? width : width + fw, mode === 'outer' ? height : height + fh);
      const win = { closed: false, resizes: [],
        get innerWidth() { return ow - fw; }, get innerHeight() { return oh - fh; }, get outerWidth() { return ow; }, get outerHeight() { return oh; },
        resizeBy(dx, dy) { win.resizes.push([dx, dy]); if (refuses) return; [ow, oh] = clamp(ow + dx, oh + dy); },
        userResize(w, h) { [ow, oh] = [w + fw, h + fh]; } };
      return win;
    },
  };
}
const env = () => ({ logs: [], win: null, windowOf() { return this.win; }, permission: async () => 'granted', screens: async () => null, sleep: async () => {}, schedule: () => null, cancel() {}, notify() {}, log(d) { this.logs.push(d); } });
/** A saved layout with one pop-out group holding panel p1 at a content size. */
const layoutOf = (width, height) => ({ grid: {}, panels: {}, popoutGroups: [{ data: { id: 'g1', views: ['p1'], activeView: 'p1' }, gridReferenceGroup: 'g', position: { left: 1139, top: 0, width, height }, url: '/desk-popout.html' }] });
/** What Dockview's toJSON reports for an open window: its position and CONTENT size (PopoutWindow.dimensions). */
const reported = win => layoutOf(win.innerWidth, win.innerHeight);
const size = l => [l.popoutGroups[0].position.width, l.popoutGroups[0].position.height];

/**
 * One page load as in the checkpoint: restore the saved layout, the browser opens the window (at its saved position,
 * permission granted), the desk's own steps run — the size fit where it exists, then the position check, which confirms
 * the window is where it belongs — and the layout is saved (Dockview's report, through the desk's preserve).
 */
async function reload(pl, b, saved) {
  pl.restore(saved);
  const [w, h] = size(saved), win = Object.assign(b.open(w, h), { screenX: 1139, screenY: 0, moveTo() {} });
  pl.env.win = win;
  const result = pl.fitSize ? await pl.fitSize(['p1'], win) : null; // (FIX11 has no fit: the same steps without it)
  await pl.check(false);
  return { win, result, saved: pl.preserve(reported(win)) };
}

test('the stand-in reproduces the checkpoint values: Dockview alone (open with the saved content size, save the content size) loses 16×39 px per reload', () => {
  const b = browser({ mode: 'outer' }); let saved = layoutOf(864, 1321); const seen = [];
  for (let i = 0; i < 3; i++) { const win = b.open(...size(saved)); saved = reported(win); seen.push([win.outerWidth, win.outerHeight, ...size(saved)]); }
  assert.deepEqual(seen, [[864, 1321, 848, 1282], [848, 1282, 832, 1243], [832, 1243, 816, 1204]]); // checkpoint: saved 864×1321 → outer 864×1321, content 848×1282
});

test('with the fit, three reloads keep the content size exactly (all three checkpoint windows), corrected by the measured difference', async () => {
  for (const [w, h] of [[864, 1321], [514, 1321], [1128, 625]]) {
    const b = browser({ mode: 'outer' }), pl = new PopoutPlacement(env());
    let saved = layoutOf(w, h);
    for (let i = 0; i < 3; i++) {
      const r = await reload(pl, b, saved);
      assert.deepEqual([r.win.innerWidth, r.win.innerHeight], [w, h], 'content size after reload ' + (i + 1));
      assert.deepEqual(size(r.saved), [w, h], 'saved content size after reload ' + (i + 1));
      assert.deepEqual(r.win.resizes, [[16, 39]], 'one correction, by the difference the browser actually left');
      assert.equal(r.result.ok, true); assert.equal(pl.intents[0].state, 'confirmed', 'the position check still confirms the window');
      saved = r.saved;
    }
  }
});

test('a browser that already gives the content size is left alone', async () => {
  const b = browser({ mode: 'inner' }), pl = new PopoutPlacement(env());
  let saved = layoutOf(864, 1321);
  for (let i = 0; i < 3; i++) { const r = await reload(pl, b, saved); assert.deepEqual(r.win.resizes, []); assert.equal(r.result.resized, false); assert.deepEqual(size(r.saved), [864, 1321]); saved = r.saved; }
});

test('a refused or clamped correction is reported and the saved layout keeps the requested size (no progressive shrink)', async () => {
  for (const b of [browser({ mode: 'outer', refuses: true }), browser({ mode: 'outer', maxOuter: [2560, 1300] })]) {
    const pl = new PopoutPlacement(env());
    let saved = layoutOf(864, 1321);
    for (let i = 0; i < 3; i++) {
      const r = await reload(pl, b, saved);
      assert.equal(r.result.ok, false); assert.equal(pl.sizes[0].state, 'unresolved');
      assert.deepEqual(size(r.saved), [864, 1321], 'the requested size is saved, not the smaller one the browser gave');
      saved = r.saved;
    }
  }
});

test('a size the user sets by resizing the window is kept through reloads; the position logic no longer writes an old size over it', async () => {
  const b = browser({ mode: 'outer' }), e = env(), pl = new PopoutPlacement(e);
  let r = await reload(pl, b, layoutOf(864, 1321));
  pl.sizeChanged(['p1'], 864, 1321); // the event for our own correction: ignored
  assert.equal(pl.sizes.length, 1);
  r.win.userResize(1000, 700); pl.sizeChanged(['p1'], 1000, 700);
  assert.equal(pl.sizes.length, 0, 'the user\'s size replaces the requested one');
  let saved = pl.preserve(reported(r.win)); assert.deepEqual(size(saved), [1000, 700]);
  for (let i = 0; i < 2; i++) { r = await reload(pl, b, saved); assert.deepEqual([r.win.innerWidth, r.win.innerHeight], [1000, 700]); saved = r.saved; }
  assert.deepEqual(size(saved), [1000, 700]);
  // A restored window not yet at its position (permission denied) keeps its intended POSITION; its size is the user's.
  pl.restore(layoutOf(1000, 700)); const win = b.open(1000, 700); win.userResize(1200, 800); pl.sizes = [];
  const l = pl.preserve(reported(win)); assert.deepEqual([l.popoutGroups[0].position.left, ...size(l)], [1139, 1200, 800]);
});

test('a panel the user pops out gets the size it had in the main window', async () => {
  const b = browser({ mode: 'outer' }), pl = new PopoutPlacement(env());
  pl.expectSize(['p1'], 640.4, 480.6);
  const win = b.open(640, 481), r = await pl.fitSize(['p1'], win);
  assert.deepEqual([win.innerWidth, win.innerHeight], [640, 481]); assert.equal(r.ok, true);
  assert.equal(await pl.fitSize(['p1'], win), null, 'fitted once');
  assert.equal(await pl.fitSize(['p9'], b.open(300, 300)), null, 'a window nobody asked a size for is left alone');
});

test('a layout replaced while a fit waits does nothing to the old window', async () => {
  const b = browser({ mode: 'outer' }); let release; const e = { ...env(), sleep: () => new Promise(r => { release = r; }) };
  const pl = new PopoutPlacement(e); pl.restore(layoutOf(864, 1321));
  const win = b.open(864, 1321), p = pl.fitSize(['p1'], win);
  pl.reset(); release(); assert.equal(await p, null); assert.deepEqual(win.resizes, []);
});

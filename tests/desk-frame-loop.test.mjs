// Frame loop that follows its panel between windows (Oct 12 checkpoint: a DOM returned from a pop-out
// stayed blank — its pending frame was in the child window that closed). Fake windows, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
const { frameLoop } = await import('../src/desk/frame.ts');

function fakeWindow(name) {
  const w = { name, closed: false, queue: new Map(), next: 1, intervals: [] };
  w.requestAnimationFrame = fn => { const id = w.next++; w.queue.set(id, fn); return id; };
  w.cancelAnimationFrame = id => { w.queue.delete(id); };
  w.setInterval = fn => { w.intervals.push(fn); return w.intervals.length; };
  w.clearInterval = i => { w.intervals[i - 1] = null; };
  w.frame = () => { const q = [...w.queue.values()]; w.queue.clear(); if (!w.closed) for (const f of q) f(); }; // a closed window never runs its frames
  w.check = () => { for (const f of w.intervals) f?.(); };
  return w;
}
const element = win => ({ ownerDocument: { defaultView: win } });

test('a panel returned from a child window that closes with a frame pending keeps drawing in the main window', () => {
  const main = fakeWindow('main'), child = fakeWindow('child'), el = element(main); let draws = 0;
  const stop = frameLoop(el, () => draws++, { home: main });
  main.frame(); assert.equal(draws, 1);
  el.ownerDocument.defaultView = child; // popped out: the frame already requested in main runs once, then the loop follows
  main.frame(); assert.equal(draws, 2); child.frame(); assert.equal(draws, 3);
  el.ownerDocument.defaultView = main; child.closed = true; // returned; the child closes before its pending frame runs
  child.frame(); main.frame(); assert.equal(draws, 3, 'nothing runs yet: the only pending frame was in the closed child');
  main.check(); // the watchdog re-arms in the element's window
  main.frame(); main.frame(); assert.equal(draws, 5);
  stop(); main.frame(); assert.equal(draws, 5);
});

test('moving windows never leaves two loops running, and a hidden window holding the element is not overridden', () => {
  const main = fakeWindow('main'), child = fakeWindow('child'), el = element(child); let draws = 0;
  frameLoop(el, () => draws++, { home: main });
  main.check(); assert.equal(child.queue.size, 1); assert.equal(main.queue.size, 0); // child minimized: frame stays pending there
  el.ownerDocument.defaultView = main; main.check(); // returned while the child is still open
  assert.equal(child.queue.size, 0, 'the child frame is cancelled'); assert.equal(main.queue.size, 1);
  child.frame(); main.frame(); main.frame(); assert.equal(draws, 2); assert.equal(main.queue.size, 1);
});

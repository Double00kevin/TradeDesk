// Replay speed shown by the Replay controls (GPT FIX11 Windows checkpoint, Oct 13): two controls of replay-2 showed 1×
// while the session reported and played at 5× — the speed selector was each panel's own remembered value, never the
// session's. Now every control of a session shows the session's speed (status.replays[].speed), a change made in one
// control reaches the session and then every other control of it, a stale status sent just before the change does not
// flip the control back, controls of other sessions (same instruments) are untouched, and a control that adopts a
// reopened session shows that session's speed. Runs the actual replay panel on a minimal DOM (tests/helpers/fake-dom.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';

const { doc } = installFakeDom();
const { createReplayPanel } = await import('../src/desk/panels/replay-panel.ts');

const A = 'CME:ESZ6', B = 'CME:NQZ6', T0 = 1791822000000000;
const replay = (group, speed, extra = {}) => ({ group, ids: [group + '|' + A, group + '|' + B], keys: [A, B], source: 'sim', fromUs: T0, toUs: T0 + 3600e6, firstUs: T0 + 1e6, clockUs: T0 + 60e6, state: 'paused', speed, replaced: [], ...extra });
const tick = () => new Promise(r => setImmediate(r));

function deskContext(replays, saved = []) {
  const listeners = new Set(), requests = [];
  const ctx = {
    requests, linked: [],
    stores: { status: { replays }, onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); } },
    conn: {
      onState() { return () => {}; },
      async request(cmd, body) {
        requests.push({ cmd, ...body });
        if (cmd === 'replay-saved') return { saved };
        if (cmd === 'replay-catalog') return { catalog: [] };
        if (cmd === 'replay-info') return { coverage: {} };
        if (cmd === 'replay') return { clockUs: T0 + 60e6, state: 'paused' }; // the desk's reply carries no speed (status does)
        if (cmd === 'replay-reopen') return { ...ctx.reopenReply };
        throw Error('unexpected ' + cmd);
      },
    },
    setLinked(...a) { ctx.linked.push(a); }, openPanel() {},
    emit(replays) { ctx.stores.status = { replays }; for (const fn of listeners) fn(ctx.stores.status); },
  };
  return ctx;
}
function mount(ctx, state) {
  const p = createReplayPanel(ctx, state, doc, () => {}); doc.body.append(p.element);
  const sel = () => p.element.querySelector('.replay-speed');
  return { p, sel, speed: () => sel()?.value ?? null, head: () => p.element.querySelector('.replay-section-head')?.textContent || '' };
}
const change = (c, v) => { const s = c.sel(); s.value = String(v); s.dispatchEvent({ type: 'change' }); };

test('controls of a session show the session\'s speed, not their own remembered one (checkpoint: 1× shown, 5× running)', async () => {
  const ctx = deskContext([replay('replay-2', 5), replay('replay-3', 2)]);
  const c1 = mount(ctx, { group: 'replay-2' }), c2 = mount(ctx, { group: 'replay-2', speed: 1 }), cy = mount(ctx, { group: 'replay-3', speed: 25 });
  await tick(); await tick();
  assert.deepEqual([c1.speed(), c2.speed(), cy.speed()], ['5', '5', '2']);
  assert.equal(c2.p.state().speed, 5, 'the panel\'s saved state follows the session too');
  for (const c of [c1, c2, cy]) c.p.dispose();
});

test('a speed changed in one control reaches the session, then every control of it; other sessions untouched; no flip-back', async () => {
  const ctx = deskContext([replay('replay-2', 5), replay('replay-3', 5)]);
  const c1 = mount(ctx, { group: 'replay-2' }), c2 = mount(ctx, { group: 'replay-2' }), cy = mount(ctx, { group: 'replay-3' });
  await tick(); await tick();
  const n = ctx.requests.length;
  change(c1, 10); await tick();
  assert.deepEqual(ctx.requests.slice(n).filter(r => r.cmd === 'replay').map(r => [r.id, r.action, r.value]), [['replay-2|' + A, 'speed', 10]]);
  ctx.emit([replay('replay-2', 5), replay('replay-3', 5)]); // a status sent before the desk applied it
  assert.deepEqual([c1.speed(), c2.speed(), cy.speed()], ['10', '5', '5'], 'the changing control is not flipped back by a stale status');
  ctx.emit([replay('replay-2', 10), replay('replay-3', 5)]);
  assert.deepEqual([c1.speed(), c2.speed(), cy.speed()], ['10', '10', '5'], 'the other control of the session follows; the other session does not');
  ctx.emit([replay('replay-2', 60), replay('replay-3', 5)]); // changed elsewhere (another window)
  assert.deepEqual([c1.speed(), c2.speed()], ['60', '60']);
  ctx.emit([replay('replay-2', 3), replay('replay-3', 5)]); // a speed with no menu entry is shown as it is
  assert.deepEqual([c1.speed(), c2.speed()], ['3', '3']);
  for (const c of [c1, c2, cy]) c.p.dispose();
});

test('after a reopen: the control that reopened and the controls that adopt the replacement show its speed', async () => {
  const ctx = deskContext([replay('replay-1', 5)], [{ group: 'replay-1', source: 'sim', keys: [A, B], clockUs: T0 + 60e6, speed: 5 }]);
  const c1 = mount(ctx, { group: 'replay-1', speed: 1 }), c2 = mount(ctx, { group: 'replay-1', speed: 1 });
  await tick(); await tick();
  assert.deepEqual([c1.speed(), c2.speed()], ['5', '5']);
  ctx.emit([]); // the desk restarts: replay-1 is saved, not open
  const X2 = replay('replay-2', 5, { replaced: ['replay-1'] });
  ctx.reopenReply = { ...X2, speed: undefined };
  ctx.stores.status = { replays: [] };
  await c1.p.element.querySelector('.replay-reopen')?.dispatchEvent({ type: 'click' });
  ctx.emit([X2]); await tick(); await tick();
  assert.match(c1.head(), /replay-2/); assert.match(c2.head(), /replay-2/);
  assert.deepEqual([c1.speed(), c2.speed()], ['5', '5']);
  for (const c of [c1, c2]) c.p.dispose();
});

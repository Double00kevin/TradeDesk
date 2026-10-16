// Saved pattern rules (revisions, references, safe persistence) and server-side pattern alerts
// (completed bars only, never past bars, history back-fill, cooldown) — G1-S4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine, normaliseRule } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';
import { PATTERN_VERSION } from '../src/core/pattern.mjs';

const temp = () => mkdtemp(join(tmpdir(), 'td-pattern-'));
const green = { version: PATTERN_VERSION, trigger: 'every', expr: { k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'field', f: 'open' } } };
const ref = id => ({ version: PATTERN_VERSION, trigger: 'every', expr: { k: 'and', args: [{ k: 'rule', id }, { k: 'cmp', op: '>', a: { k: 'field', f: 'volume' }, b: { k: 'num', v: 1 } }] } });

test('saved rules: revisions and trail, no-op saves, validation with paths, references, cycles, delete protection', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const a = await store.save({ name: 'Green bar', rule: green }, 1000);
    assert.deepEqual([a.revision, a.history.length, a.created, a.updated], [1, 0, 1000, 1000]);
    const same = await store.save({ id: a.id, name: 'Green bar', rule: green }, 2000);
    assert.equal(same.revision, 1); // nothing changed: no new revision
    const a2 = await store.save({ id: a.id, name: 'Green bar', rule: { ...green, trigger: 'edge' } }, 3000);
    assert.deepEqual([a2.revision, a2.history.length, a2.history[0].revision, a2.history[0].trigger, a2.updated], [2, 1, 1, 'every', 3000]);
    await assert.rejects(store.save({ name: 'Bad', rule: { ...green, expr: { k: 'cmp', op: '>', a: { k: 'field', f: 'closee' }, b: { k: 'num', v: 1 } } } }), /Rule not saved: \$\.expr\.a\.f unknown bar value closee/);
    await assert.rejects(store.save({ name: '', rule: green }), /needs a name/);
    await assert.rejects(store.save({ id: 'nope', name: 'x', rule: green }), /Unknown rule nope/);
    const b = await store.save({ name: 'Green with volume', rule: ref(a.id) });
    await assert.rejects(store.save({ id: a.id, name: 'Green bar', rule: ref(b.id) }), /cycle through/); // a → b → a
    await assert.rejects(store.save({ id: a.id, name: 'Green bar', rule: ref(a.id) }), /refers to itself/);
    await assert.rejects(store.remove(a.id), /Used by rule "Green with volume"/);
    await assert.rejects(store.remove(b.id, [{ id: 'alert1' }]), /Used by 1 alert/);
    await store.remove(b.id); await store.remove(a.id);
    assert.deepEqual(store.list(), []);
    // Reloaded from disk: what was saved.
    const c = await store.save({ name: 'Kept', rule: green }, 5000);
    await store.markOosSeen(c.id, 6000);
    const again = new PatternStore(runtime); await again.load();
    assert.deepEqual(again.list().map(e => [e.id, e.name, e.revision, e.oosSeenAt]), [[c.id, 'Kept', 1, 6000]]);
    // Overlapping saves are applied one after the other: nothing is lost.
    const [x, y] = await Promise.all([again.save({ name: 'X', rule: green }), again.save({ name: 'Y', rule: green })]);
    const [u1, u2] = await Promise.all([again.save({ id: c.id, name: 'Kept 2', rule: green }), again.save({ id: c.id, name: 'Kept 3', rule: green })]);
    assert.deepEqual([u1.revision, u2.revision], [2, 3]);
    const third = new PatternStore(runtime); await third.load();
    assert.deepEqual(third.list().map(e => e.name).sort(), ['Kept 3', 'X', 'Y']); void x; void y;
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('saved rules file: damaged or unreadable is reported and never written over; a failing disk is reported', async () => {
  const runtime = await temp();
  try {
    await mkdir(join(runtime, 'desk'), { recursive: true });
    const path = join(runtime, 'desk', 'patterns.json');
    for (const text of ['{"version":1,"rules":[{"id":"r1"', JSON.stringify({ version: 1, rules: [{ id: 'bad id!', name: 'x', revision: 1, rule: green, created: 1, updated: 1, history: [] }] }), JSON.stringify({ version: 7, rules: [] })]) {
      await writeFile(path, text);
      const store = new PatternStore(runtime); await store.load();
      assert.match(store.error, /damaged .* left unchanged/);
      assert.throws(() => store.list(), /damaged/);
      await assert.rejects(store.save({ name: 'New', rule: green }), /damaged/);
      assert.equal(await readFile(path, 'utf8'), text);
    }
    await rm(path); await mkdir(path);
    const dir = new PatternStore(runtime); await dir.load(); assert.match(dir.error, /could not be read \(EISDIR\)/);
    await rm(path, { recursive: true });
    const ok = new PatternStore(runtime); await ok.load(); assert.equal(ok.error, null);
    const saved = await ok.save({ name: 'One', rule: green }), before = await readFile(path, 'utf8');
    ok.writeFile = async () => { throw Object.assign(Error('full'), { code: 'ENOSPC' }); };
    await assert.rejects(ok.save({ name: 'Two', rule: green }), /could not be saved \(ENOSPC\)/);
    assert.equal(await readFile(path, 'utf8'), before); assert.deepEqual(ok.list().map(e => e.id), [saved.id]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// A 1-minute market fed by hand: trade(time, price, size, side).
const MIN = 60e6, T = Date.UTC(2026, 9, 6, 15) * 1000; // 15:00 UTC
function feed(m, time, price, size = 1, side = 'B') { m.apply(['T', 'CME:ESZ6', 'U', time, price, size, side, '', '', '', time, 0, 0, 0]); }
/** One bar from open to close (two trades) inside minute `k` after 15:00. */
function minute(m, k, open, close) { feed(m, T + k * MIN + 1e6, open); feed(m, T + k * MIN + 30e6, close); }

test('pattern alert: fires once per completed matching bar after arming — never the past, never the forming bar', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const rule = await store.save({ name: 'Green bar', rule: green });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    minute(m, 0, 6000, 6001); minute(m, 1, 6001, 6002); // two green bars before the alert exists
    await engine.upsert({ id: 'p1', market: m.id, kind: 'pattern', params: { ruleId: rule.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1); // arms at the data time (15:01:30): bar 0 is past, bar 1 is still forming
    engine.evaluate(markets, 1); assert.equal(fired.length, 0, 'bar 1 still forming; bar 0 is in the past');
    minute(m, 2, 6002, 6003);    // green; bar 1 (green) is now complete — it completed after arming, so it fires
    engine.evaluate(markets, 2);
    assert.deepEqual(fired.map(e => e.message), ['ESZ6 pattern "Green bar" (rev 1) on the 60s bar 15:01:00 UTC, close 6002.00']);
    minute(m, 3, 6003, 6002);    // red; bar 2 (green) is now complete
    engine.evaluate(markets, 3); engine.evaluate(markets, 4);
    assert.deepEqual(fired.map(e => e.time), [T + MIN, T + 2 * MIN], 'each bar once');
    minute(m, 4, 6002, 6005);    // green; completes by the clock (a quote after its end) without another trade
    m.apply(['BB', 'CME:ESZ6', 'B', 6004.75, 3, 1, 0, T + 5 * MIN + 1e6, 'U']);
    engine.evaluate(markets, 5);
    assert.deepEqual(fired.map(e => e.time), [T + MIN, T + 2 * MIN, T + 4 * MIN]); // bar 3 (red) never fired
    // History back-fill: while loading nothing is evaluated; afterwards past bars still never fire.
    m.openHistoryWindow(0);
    for (let k = -30; k < 0; k++) { m.apply(['T', 'CME:ESZ6', 'H', T + k * MIN + 1e6, 5990, 1, 'B', '', '', '', 0, 0, 0, 0]); m.apply(['T', 'CME:ESZ6', 'H', T + k * MIN + 2e6, 5991, 1, 'B', '', '', '', 0, 0, 0, 0]); }
    minute(m, 5, 6005, 6006); minute(m, 6, 6006, 6006);
    engine.evaluate(markets, 6); assert.equal(fired.length, 3, 'nothing while history is loading');
    m.mergeHistory(); assert.ok(m.insertSeq > 0);
    engine.evaluate(markets, 7);
    assert.deepEqual(fired.map(e => e.time), [T + MIN, T + 2 * MIN, T + 4 * MIN, T + 5 * MIN]); // 30 green history bars are in the past: not alerted
    // A rule that becomes invalid (deleted) stops the alert quietly.
    store.entries = []; minute(m, 7, 6006, 6010); minute(m, 8, 6010, 6011); engine.evaluate(markets, 8);
    assert.equal(fired.length, 4);
    await engine.idle(); // the alert log append runs in the background: finish it before the folder is removed
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('pattern alert: cooldown marks bars seen instead of alerting them later; settings validated; replay markets refused', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const rule = await store.save({ name: 'Green bar', rule: green });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    minute(m, 0, 6000, 6000);
    await engine.upsert({ id: 'p1', market: m.id, kind: 'pattern', params: { ruleId: rule.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 120 });
    engine.evaluate(markets, 0);
    minute(m, 1, 6000, 6001); minute(m, 2, 6001, 6002); engine.evaluate(markets, 1000);      // bar 1 fires; cooldown until 121000 ms
    minute(m, 3, 6002, 6003); engine.evaluate(markets, 2000);                                // bar 2 completes during the cooldown: seen
    minute(m, 4, 6003, 6003); engine.evaluate(markets, 200000);                              // after the cooldown: bar 3 (green) fires; bar 2 never does
    assert.deepEqual(fired.map(e => e.time), [T + MIN, T + 3 * MIN]);
    for (const [params, re] of [[{ ruleId: rule.id, seconds: 5 }, /whole seconds from 10/], [{ ruleId: rule.id, seconds: 60.5 }, /whole seconds/], [{ seconds: 60 }, /Choose a saved pattern rule/]]) assert.throws(() => normaliseRule({ market: m.id, kind: 'pattern', params }), re);
    assert.throws(() => normaliseRule({ market: 'replay-1|CME:ESZ6', kind: 'pattern', params: { ruleId: rule.id, seconds: 60 } }), /live or simulated instrument/);
    await assert.rejects(engine.upsert({ market: m.id, kind: 'pattern', params: { ruleId: 'missing', seconds: 60 } }), /Unknown pattern rule/);
    await engine.idle(); // the alert log append runs in the background: finish it before the folder is removed
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

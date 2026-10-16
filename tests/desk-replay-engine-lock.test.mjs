// Replay engine lock (item 4, test 8): persisted keyframes are only used by the engine version that wrote them. This test
// fails when a file (or DeskService method) that determines replay state changes without a new REPLAY_ENGINE_VERSION, so
// changed engine code can never resume from state built by older code. To fix a failure after an intended engine change:
// add REPLAY_ENGINE_VERSION + 1 with the fingerprint printed below to REPLAY_ENGINE_HISTORY in server/desk/keyframes.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { REPLAY_ENGINE_VERSION, REPLAY_ENGINE_HISTORY, REPLAY_ENGINE_SOURCES, REPLAY_ENGINE_METHODS } from '../server/desk/keyframes.mjs';
import { DeskService } from '../server/desk/service.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const normalize = text => text.replace(/\r\n/g, '\n');

export async function engineFingerprint() {
  const h = createHash('sha256');
  for (const f of REPLAY_ENGINE_SOURCES) h.update(f + '\n').update(normalize(await readFile(join(ROOT, f), 'utf8'))).update('\n');
  for (const m of REPLAY_ENGINE_METHODS) h.update('DeskService.' + m + '\n').update(normalize(DeskService.prototype[m].toString())).update('\n');
  return h.digest('hex');
}

test('replay engine sources match the fingerprint recorded for REPLAY_ENGINE_VERSION', async () => {
  const now = await engineFingerprint();
  assert.equal(REPLAY_ENGINE_HISTORY[REPLAY_ENGINE_VERSION], now,
    'replay-state code changed: add REPLAY_ENGINE_VERSION ' + (REPLAY_ENGINE_VERSION + 1) + " with fingerprint '" + now + "' to REPLAY_ENGINE_HISTORY (server/desk/keyframes.mjs)");
});

test('every engine version has its own fingerprint', () => {
  const versions = Object.keys(REPLAY_ENGINE_HISTORY).map(Number).sort((a, b) => a - b);
  assert.deepEqual(versions, Array.from({ length: REPLAY_ENGINE_VERSION }, (_, i) => i + 1));
  assert.equal(new Set(Object.values(REPLAY_ENGINE_HISTORY)).size, versions.length);
  for (const f of Object.values(REPLAY_ENGINE_HISTORY)) assert.match(f, /^[0-9a-f]{64}$/);
});

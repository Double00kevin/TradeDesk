// Persistent evidence for every counted recorder failure. No provider data or arbitrary IPC fields are logged.
import { redact } from './observability.mjs';

const text = (value, limit) => redact(value).slice(0, limit);
// Redact opaque path components individually; '/' must not turn the entire ordinary POSIX path into a token.
const pathText = value => value.split(/([\\/])/).map(part => redact(part)).join('').slice(0, 1024);
export function recorderFailureRecord(error) {
  if (!error || !Number.isFinite(error.time) || typeof error.op !== 'string' || typeof error.file !== 'string' || typeof error.message !== 'string') return null;
  return { time: error.time, op: text(error.op, 64), file: pathText(error.file),
    code: error.code == null ? null : text(String(error.code), 64), message: text(error.message, 1024) };
}

export function recorderFailureLine(error) {
  const record = recorderFailureRecord(error);
  if (!record) return null;
  const action = record.op === 'recover' || record.op === 'recover-list' ? 'recording recovery skipped' : 'recorder failure';
  return '[desk] ' + action + ': ' + JSON.stringify(record);
}

/** Best effort on both independent sinks. A closed IPC channel or failed logger must not break recording/recovery. */
export function reportRecorderFailure(error, { log = line => console.log(line), proc = process } = {}) {
  const record = recorderFailureRecord(error);
  if (!record) return;
  try { log(recorderFailureLine(record)); } catch { /* the supervisor sink is still attempted */ }
  try {
    if (typeof proc.send === 'function' && proc.connected !== false) proc.send({ t: 'recorder-failure', error: record }, () => {});
  } catch { /* no supervisor, or it exited: the server log remains the other sink */ }
}

// One shared queue of event-loop turns for work done in pieces (history merges, large snapshots). Each piece of work
// awaits fairTurn(); exactly one waiting piece resumes per event-loop iteration, so timers (the bridge heartbeat, the
// flush) and I/O (the bridge's lines) run between any two pieces however many jobs are running. (With a plain
// setImmediate per job, every waiting job's piece ran in the same check phase: twelve back-fills at a desk start
// lined up into one 0.5 s stall.)

const waiting = [];
let scheduled = false;
function next() {
  scheduled = false;
  const resume = waiting.shift();
  if (waiting.length) { scheduled = true; setImmediate(next); }
  resume?.();
}
/** Resolves on a later event-loop iteration, after the pieces that asked before it (one per iteration). */
export function fairTurn() {
  return new Promise(resolve => { waiting.push(resolve); if (!scheduled) { scheduled = true; setImmediate(next); } });
}

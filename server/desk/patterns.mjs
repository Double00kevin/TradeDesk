// Saved Pattern Builder rules (runtime/desk/patterns.json), reusable across panels, other rules
// and pattern alerts. Every save is validated (types, inputs, references, cycles) and keeps a
// revision trail; a file that cannot be read or is not valid is reported and never written over.
//
// File: { version: 1, rules: [{ id, name, revision, rule, created, updated, oosSeenAt, history }] }
//   rule     { version, name, trigger, expr, costs? } (src/core/pattern.mjs; costs: docs/BACKTEST.md)
//   history  previous revisions (newest last, at most 20): { revision, updated, name, trigger, expr, costs? }
//   oosSeenAt when out-of-sample results were last shown for this rule (hindsight flag)

import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateRule, normalizeCosts, PATTERN_VERSION } from '../../src/core/pattern.mjs';

const ID = /^[A-Za-z0-9_-]{1,40}$/;
export const MAX_RULES = 300, MAX_HISTORY = 20;

/** Validate a stored entry (throws with the reason). */
function checkEntry(x, i) {
  const bad = what => { throw Error('entry ' + (i + 1) + ': ' + what); };
  if (!x || typeof x !== 'object') bad('not an object');
  if (typeof x.id !== 'string' || !ID.test(x.id)) bad('id');
  if (typeof x.name !== 'string' || !x.name.trim() || x.name.length > 80) bad('name');
  if (!Number.isInteger(x.revision) || x.revision < 1) bad('revision');
  if (!x.rule || x.rule.version !== PATTERN_VERSION) bad('rule');
  if (!Number.isFinite(x.created) || !Number.isFinite(x.updated)) bad('dates');
  if (!Array.isArray(x.history)) bad('history');
}

export class PatternStore {
  constructor(runtime) { this.path = join(runtime, 'desk', 'patterns.json'); this.entries = []; this.error = null; this.ops = Promise.resolve(); }
  /** Changes run one at a time (each reads the current list, writes the whole file, then updates the list). */
  serial(fn) { const run = this.ops.then(fn); this.ops = run.catch(() => {}); return run; }
  /** Load the saved rules. A missing file is an empty list; a damaged one is reported in `error` and left untouched. */
  async load() {
    let text;
    try { text = await readFile(this.path, 'utf8'); } catch (e) { if (e.code === 'ENOENT') { this.entries = []; this.error = null; return; } this.error = 'Saved pattern rules could not be read (' + (e.code || e.message) + '); the file was left unchanged: ' + this.path; return; }
    try {
      const doc = JSON.parse(text);
      if (!doc || doc.version !== 1 || !Array.isArray(doc.rules) || doc.rules.length > MAX_RULES) throw Error('not a saved-pattern list');
      doc.rules.forEach(checkEntry);
      if (new Set(doc.rules.map(r => r.id)).size !== doc.rules.length) throw Error('duplicate rule ids');
      this.entries = doc.rules; this.error = null;
      for (const e of this.entries) { const v = validateRule({ id: e.id, ...e.rule }, id => this.ruleOf(id)); if (!v.ok) e.invalid = v.errors.map(x => x.path + ' ' + x.message).join('; '); }
    } catch (e) { this.entries = []; this.error = 'Saved pattern rules file is damaged (' + e.message + '); it was left unchanged: ' + this.path; }
  }
  /** Check every saved rule again (an installed study module appeared or went: DEFINITIONS B2). Rules are never changed or removed. */
  recheck() {
    for (const e of this.entries) { const v = validateRule({ id: e.id, ...e.rule }, id => this.ruleOf(id)); if (v.ok) delete e.invalid; else e.invalid = v.errors.map(x => x.path + ' ' + x.message).join('; '); }
  }
  list() { if (this.error) throw Error(this.error); return this.entries; }
  get(id) { return this.entries.find(e => e.id === id) || null; }
  /** The rule of a saved entry, for {k:'rule'} references. */
  ruleOf(id) { const e = this.get(id); return e ? { id: e.id, name: e.name, ...e.rule } : null; }
  /** Create (no id) or update a rule. Returns the saved entry. */
  save(input, now = Date.now()) { return this.serial(() => this.saveNow(input, now)); }
  async saveNow({ id, name, rule }, now) {
    if (this.error) throw Error(this.error);
    if (typeof name !== 'string' || !name.trim() || name.length > 80) throw Error('A rule needs a name (at most 80 characters)');
    if (id !== undefined && (typeof id !== 'string' || !ID.test(id))) throw Error('Invalid rule id');
    const entryId = id || 'r' + randomUUID().replace(/-/g, '').slice(0, 16);
    const clean = { version: rule?.version, name: name.trim(), trigger: rule?.trigger === 'edge' ? 'edge' : 'every', expr: rule?.expr };
    if (rule?.costs != null) clean.costs = rule.costs; // simulated-cost settings (docs/BACKTEST.md), validated with the rule
    const check = validateRule({ id: entryId, ...clean }, ref => ref === entryId ? { id: entryId, ...clean } : this.ruleOf(ref));
    if (!check.ok) throw Error('Rule not saved: ' + check.errors.map(e => e.path + ' ' + e.message).join('; '));
    if (clean.costs) clean.costs = normalizeCosts(clean.costs);
    const i = this.entries.findIndex(e => e.id === entryId);
    if (i < 0 && id) throw Error('Unknown rule ' + id);
    if (i < 0 && this.entries.length >= MAX_RULES) throw Error('At most ' + MAX_RULES + ' saved rules');
    let entry;
    if (i >= 0) {
      const old = this.entries[i];
      if (JSON.stringify(old.rule) === JSON.stringify(clean) && old.name === clean.name) return old; // nothing changed: no new revision
      entry = { ...old, name: clean.name, rule: clean, revision: old.revision + 1, updated: now,
        history: [...old.history, { revision: old.revision, updated: old.updated, name: old.name, trigger: old.rule.trigger, expr: old.rule.expr, ...(old.rule.costs ? { costs: old.rule.costs } : {}) }].slice(-MAX_HISTORY) };
    } else entry = { id: entryId, name: clean.name, revision: 1, rule: clean, created: now, updated: now, oosSeenAt: null, history: [] };
    const next = i >= 0 ? this.entries.map((e, k) => (k === i ? entry : e)) : [...this.entries, entry];
    await this.write(next); this.entries = next;
    return entry;
  }
  /** Delete a rule; refused while another rule uses it (`usedBy` lists alerts using it, checked by the caller). */
  remove(id, usedByAlerts = []) { return this.serial(() => this.removeNow(id, usedByAlerts)); }
  async removeNow(id, usedByAlerts) {
    if (this.error) throw Error(this.error);
    if (!this.get(id)) throw Error('Unknown rule ' + id);
    const users = this.entries.filter(e => e.id !== id && validateRule({ id: e.id, ...e.rule }, ref => this.ruleOf(ref)).refs.has(id));
    if (users.length) throw Error('Used by rule ' + users.map(u => '"' + u.name + '"').join(', ') + ': remove it from there first');
    if (usedByAlerts.length) throw Error('Used by ' + usedByAlerts.length + ' alert(s): delete them first');
    const next = this.entries.filter(e => e.id !== id);
    await this.write(next); this.entries = next;
  }
  /** Record that out-of-sample results were shown (a later edit is then flagged as hindsight). */
  markOosSeen(id, now = Date.now()) { return this.serial(() => this.markNow(id, now)); }
  async markNow(id, now) {
    if (this.error) throw Error(this.error);
    const e = this.get(id); if (!e) throw Error('Unknown rule ' + id);
    const next = this.entries.map(x => (x.id === id ? { ...x, oosSeenAt: now } : x));
    await this.write(next); this.entries = next;
    return this.get(id);
  }
  async write(rules) {
    const temp = this.path + '.' + randomUUID() + '.tmp';
    try { await mkdir(join(this.path, '..'), { recursive: true }); await this.writeFile(temp, JSON.stringify({ version: 1, rules }, null, 1)); await rename(temp, this.path); }
    catch (e) { await unlink(temp).catch(() => {}); throw Error('Pattern rules could not be saved (' + (e.code || e.message) + ')'); }
  }
  writeFile(path, text) { return writeFile(path, text); } // (separate so tests can simulate a failing disk)
}

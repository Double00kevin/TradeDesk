// TradeDesk's saved logins in Windows Credential Manager, through the small helper
// runtime/desk/bin/TradeDesk.CredStore.exe (built by the launcher from scripts/desk/CredStore.cs).
// Values pass only through the helper's stdin/stdout pipes, never files or environment variables.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

export class WindowsCredStore {
  constructor(exe) { this.exe = exe; }
  available() { return process.platform === 'win32' && existsSync(this.exe); }
  read(target) {
    return new Promise((resolve, reject) => {
      if (!this.available()) { resolve(null); return; }
      execFile(this.exe, ['read', target], { windowsHide: true, encoding: 'utf8', maxBuffer: 16384, timeout: 15000 }, (error, stdout) => {
        if (!error) resolve(stdout);
        else if (error.code === 1) resolve(null); // not saved
        else reject(Error('credential-read-failed'));
      });
    });
  }
  write(target, value) {
    return new Promise((resolve, reject) => {
      if (!this.available()) { reject(Error('credential-helper-unavailable')); return; }
      const child = execFile(this.exe, ['write', target], { windowsHide: true, timeout: 15000 }, error => error ? reject(Error('credential-write-failed')) : resolve());
      child.stdin.end(Buffer.from(value, 'utf8'));
    });
  }
}

/** In-memory store for tests and non-Windows development. */
export class MemoryCredStore {
  constructor(values = {}) { this.values = new Map(Object.entries(values)); }
  available() { return true; }
  async read(target) { return this.values.get(target) ?? null; }
  async write(target, value) { this.values.set(target, value); }
}

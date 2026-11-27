import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Create a unique temp dir. Caller removes it. */
export function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `aio-${prefix}-`));
}

export function rm(dir: string): void {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* windows file locks */ }
}

export const FIXTURES = path.resolve(import.meta.dirname, '..', '..', '..', 'fixtures');

export function readFixture(rel: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, rel), 'utf-8'));
}

export function waitFor(cond: () => boolean, timeoutMs = 5000, stepMs = 25): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (cond()) { resolve(); return; }
      if (Date.now() - start > timeoutMs) { reject(new Error('waitFor timeout')); return; }
      setTimeout(tick, stepMs);
    };
    tick();
  });
}

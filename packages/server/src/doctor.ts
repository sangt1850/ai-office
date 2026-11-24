import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { DoctorCheck } from '@ai-office/shared';
import { getDataDir, loadConfig } from './config.js';

function check(name: string, fn: () => string): DoctorCheck {
  try {
    const detail = fn();
    return { name, ok: true, detail };
  } catch (e) {
    return { name, ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

export function runDoctor(): DoctorCheck[] {
  const checks: DoctorCheck[] = [];

  checks.push(check('claude', () => {
    const config = loadConfig();
    const bin = process.env['CLAUDE_BIN'] ?? config.claude.bin;
    const version = execSync(`${bin} --version`, { encoding: 'utf-8', timeout: 10000 }).trim();
    return version;
  }));

  checks.push(check('git', () => {
    const version = execSync('git --version', { encoding: 'utf-8', timeout: 5000 }).trim();
    return version;
  }));

  checks.push(check('node', () => {
    return `Node.js ${process.version}`;
  }));

  checks.push(check('dataDir', () => {
    const dataDir = getDataDir();
    const testFile = path.join(dataDir, '.write-test');
    fs.writeFileSync(testFile, 'ok', 'utf-8');
    fs.unlinkSync(testFile);
    return `writable: ${dataDir}`;
  }));

  checks.push(check('port', () => {
    const config = loadConfig();
    return `configured: ${config.server.port}`;
  }));

  return checks;
}

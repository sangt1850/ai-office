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

/** Claude Code versions whose hook/transcript formats were verified (docs/poc.md). */
export const VERIFIED_CLAUDE = { major: 2, minor: 1, patch: 332 };

export function hookCompat(versionText: string): string {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(versionText);
  if (!m) return `버전을 읽을 수 없음 (${versionText}) · 주의`;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  const verified = `${VERIFIED_CLAUDE.major}.${VERIFIED_CLAUDE.minor}.${VERIFIED_CLAUDE.patch}`;
  if (maj === VERIFIED_CLAUDE.major && min === VERIFIED_CLAUDE.minor) return `호환 (확인된 버전 ${verified})`;
  return `확인된 버전(${verified})과 다름: ${m[0]} · 주의`;
}

export function runDoctor(): DoctorCheck[] {
  const checks: DoctorCheck[] = [];

  checks.push(check('claude', () => {
    const config = loadConfig();
    const bin = process.env['CLAUDE_BIN'] ?? config.claude.bin;
    const version = execSync(`${bin} --version`, { encoding: 'utf-8', timeout: 10000 }).trim();
    return version;
  }));

  checks.push(check('hook-format', () => {
    const config = loadConfig();
    const bin = process.env['CLAUDE_BIN'] ?? config.claude.bin;
    const raw = execSync(`${bin} --version`, { encoding: 'utf-8', timeout: 10000 }).trim();
    return hookCompat(raw);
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

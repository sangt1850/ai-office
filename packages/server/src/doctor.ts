import fs from 'node:fs';
import path from 'node:path';
import type { DoctorCheck } from '@ai-office/shared';
import { getDataDir, loadConfig } from './config.js';
import { spawnClaude } from './platform/index.js';
import { execFileText } from './platform/process.js';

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

/** `claude --version` through the platform launcher (handles claude.cmd, CLAUDE_BIN). Never blocks the event loop. */
function claudeVersion(timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawnClaude>['process'];
    try {
      child = spawnClaude(['--version'], { configBin: loadConfig().claude.bin }).process;
    } catch (e) { reject(e instanceof Error ? e : new Error(String(e))); return; }
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* gone */ }
      reject(new Error(`claude --version timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.setEncoding('utf-8');
    child.stderr?.setEncoding('utf-8');
    child.stdout?.on('data', (d: string) => { out += d; });
    child.stderr?.on('data', (d: string) => { err += d; });
    child.stdin?.end();
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error((err || out).trim() || `claude --version exited with code ${code ?? 'null'}`));
    });
  });
}

async function checkAsync(name: string, fn: () => Promise<string>): Promise<DoctorCheck> {
  try {
    return { name, ok: true, detail: await fn() };
  } catch (e) {
    return { name, ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

export async function runDoctor(): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];

  // One `claude --version` call feeds both checks
  const version = claudeVersion();
  version.catch(() => { /* reported by the checks below */ });
  const [claudeCheck, hookCheck, gitCheck] = await Promise.all([
    checkAsync('claude', () => version),
    checkAsync('hook-format', async () => hookCompat(await version)),
    checkAsync('git', async () => {
      const r = await execFileText('git', ['--version'], { timeoutMs: 5000 });
      if (r.code !== 0 || r.error) throw new Error((r.stderr || r.error?.message || 'git not found').trim());
      return r.stdout.trim();
    }),
  ]);
  checks.push(claudeCheck, hookCheck, gitCheck);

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

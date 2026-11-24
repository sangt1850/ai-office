import { spawn as cpSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

export function normalizePath(p: string): string {
  return path.resolve(p).replace(/\\/g, '/');
}

function findClaudeBin(configBin: string): string {
  if (process.env['CLAUDE_BIN']) return process.env['CLAUDE_BIN'];

  if (process.platform === 'win32') {
    // On Windows, try .cmd extension
    const cmdBin = configBin.endsWith('.cmd') ? configBin : `${configBin}.cmd`;

    // Check common locations
    const npmGlobal = process.env['APPDATA']
      ? path.join(process.env['APPDATA'], 'npm', cmdBin)
      : null;

    if (npmGlobal && fs.existsSync(npmGlobal)) return npmGlobal;

    // Try PATH as-is (which on Windows resolves .cmd)
    return cmdBin;
  }

  return configBin;
}

export interface SpawnResult {
  process: ChildProcess;
  bin: string;
}

export function spawnClaude(
  args: string[],
  opts: { cwd?: string; env?: Record<string, string>; configBin?: string } = {},
): SpawnResult {
  const bin = findClaudeBin(opts.configBin ?? 'claude');

  const spawnOpts: SpawnOptions = {
    cwd: opts.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...opts.env,
      LANG: 'en_US.UTF-8',
      PYTHONIOENCODING: 'utf-8',
    },
    // On Windows, use shell for .cmd files
    shell: process.platform === 'win32',
    windowsHide: true,
  };

  const child = cpSpawn(bin, args, spawnOpts);
  return { process: child, bin };
}

export async function killProcessTree(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    try {
      cpSpawn('taskkill', ['/F', '/T', '/PID', String(pid)], {
        stdio: 'ignore',
        shell: true,
      });
    } catch { /* best effort */ }
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try { process.kill(pid, 'SIGTERM'); } catch { /* already dead */ }
    }
  }
}

export function getShellForPty(): string {
  if (process.platform === 'win32') {
    // Find Git Bash
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    if (fs.existsSync(gitBash)) return gitBash;
    return process.env['COMSPEC'] ?? 'cmd.exe';
  }
  return process.env['SHELL'] ?? '/bin/bash';
}

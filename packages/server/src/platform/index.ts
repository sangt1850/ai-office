import { spawn as cpSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

export function normalizePath(p: string): string {
  return path.resolve(p).replace(/\\/g, '/');
}

/** Resolve the .cmd wrapper to its underlying node + cli.js to avoid shell:true. */
function resolveClaudeCliJs(cmdPath: string): string | null {
  try {
    const content = fs.readFileSync(cmdPath, 'utf-8');
    // claude.cmd pattern: "%_prog%" "%dp0%\node_modules\@anthropic-ai\claude-code\cli.js" %*
    const match = /"%dp0%\\([^"]+\.js)"/.exec(content);
    if (match?.[1]) {
      const cliJs = path.join(path.dirname(cmdPath), match[1]);
      if (fs.existsSync(cliJs)) return cliJs;
    }
  } catch { /* fall through */ }
  return null;
}

interface ResolvedBin {
  bin: string;
  args: string[];  // prepended args (e.g. [cli.js] when using node directly)
  needsShell: boolean;
}

function findClaudeBin(configBin: string): ResolvedBin {
  if (process.env['CLAUDE_BIN']) {
    // CLAUDE_BIN may be "node --import tsx/esm /path/to/script" — split into bin + args
    const parts = process.env['CLAUDE_BIN'].split(/\s+/);
    return { bin: parts[0]!, args: parts.slice(1), needsShell: false };
  }

  if (process.platform === 'win32') {
    const cmdBin = configBin.endsWith('.cmd') ? configBin : `${configBin}.cmd`;

    // Check common locations
    const npmGlobal = process.env['APPDATA']
      ? path.join(process.env['APPDATA'], 'npm', cmdBin)
      : null;

    const cmdPath = npmGlobal && fs.existsSync(npmGlobal) ? npmGlobal : null;

    if (cmdPath) {
      // Try to resolve underlying cli.js to avoid shell:true entirely
      const cliJs = resolveClaudeCliJs(cmdPath);
      if (cliJs) {
        return { bin: process.execPath, args: [cliJs], needsShell: false };
      }
      return { bin: cmdPath, args: [], needsShell: true };
    }

    return { bin: cmdBin, args: [], needsShell: true };
  }

  return { bin: configBin, args: [], needsShell: false };
}

export interface SpawnResult {
  process: ChildProcess;
  bin: string;
}

export function spawnClaude(
  args: string[],
  opts: { cwd?: string; env?: Record<string, string>; configBin?: string } = {},
): SpawnResult {
  const resolved = findClaudeBin(opts.configBin ?? 'claude');

  const spawnOpts: SpawnOptions = {
    cwd: opts.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...opts.env,
      LANG: 'en_US.UTF-8',
      PYTHONIOENCODING: 'utf-8',
    },
    windowsHide: true,
  };

  // Prefer direct node invocation (no shell) for clean arg passing & encoding.
  // Fall back to shell:true only when we must run a .cmd wrapper.
  let finalArgs = [...resolved.args, ...args];

  if (resolved.needsShell) {
    spawnOpts.shell = true;
    spawnOpts.windowsVerbatimArguments = true;
    // Manually quote args containing spaces/special chars for cmd.exe
    finalArgs = finalArgs.map(a => /[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  }

  const child = cpSpawn(resolved.bin, finalArgs, spawnOpts);
  return { process: child, bin: resolved.bin };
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

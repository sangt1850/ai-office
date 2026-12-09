import { spawn as cpSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import pty from 'node-pty';
import type { IPty } from 'node-pty';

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

/** Split a command line on whitespace, honoring double quotes: `"C:/Program Files/node.exe" a "b c"`. */
export function splitCommandLine(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let has = false;
  for (const ch of s) {
    if (ch === '"') { quoted = !quoted; has = true; continue; }
    if (!quoted && /\s/.test(ch)) {
      if (has) { out.push(cur); cur = ''; has = false; }
      continue;
    }
    cur += ch;
    has = true;
  }
  if (has) out.push(cur);
  return out;
}

interface ResolvedBin {
  bin: string;
  args: string[];  // prepended args (e.g. [cli.js] when using node directly)
  needsShell: boolean;
}

function findClaudeBin(configBin: string): ResolvedBin {
  if (process.env['CLAUDE_BIN']) {
    // CLAUDE_BIN may be "node --import tsx/esm /path/to/script"; quote parts that contain spaces.
    const parts = splitCommandLine(process.env['CLAUDE_BIN']);
    if (parts.length > 0) return { bin: parts[0]!, args: parts.slice(1), needsShell: false };
  }

  if (process.platform === 'win32') {
    // 1. Native installer: ~/.local/bin/claude (PE binary, no shell needed)
    const home = process.env['USERPROFILE'] ?? process.env['HOME'] ?? '';
    const nativeBin = path.join(home, '.local', 'bin', 'claude.exe');
    if (fs.existsSync(nativeBin)) {
      return { bin: nativeBin, args: [], needsShell: false };
    }
    // Also check without .exe (Git Bash resolves it)
    const nativeBinNoExt = path.join(home, '.local', 'bin', 'claude');
    if (fs.existsSync(nativeBinNoExt)) {
      return { bin: nativeBinNoExt, args: [], needsShell: false };
    }

    // 2. npm global: %APPDATA%/npm/claude.cmd
    const cmdBin = configBin.endsWith('.cmd') ? configBin : `${configBin}.cmd`;
    const npmGlobal = process.env['APPDATA']
      ? path.join(process.env['APPDATA'], 'npm', cmdBin)
      : null;

    const cmdPath = npmGlobal && fs.existsSync(npmGlobal) ? npmGlobal : null;

    if (cmdPath) {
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

/**
 * Environment variables that mark "running inside another Claude Code session".
 * If the AI Office server itself was started from a Claude Code terminal, these
 * leak into child terminals and make Claude Code treat them as child sessions
 * (e.g. "Transcript saving is off"). User configuration such as
 * CLAUDE_CODE_GIT_BASH_PATH or CLAUDE_CONFIG_DIR is kept.
 */
const SESSION_MARKER_VARS = new Set([
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_PID', 'CLAUDE_EFFORT',
  'CLAUDE_PLUGIN_DATA', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PROJECT_DIR', 'CLAUDE_ENV_FILE',
]);

/** Build a clean child environment: parent env minus session markers and stale AIOFFICE_* vars, plus extra. */
export function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (SESSION_MARKER_VARS.has(k) || k.startsWith('AIOFFICE_')) continue;
    out[k] = v;
  }
  return { ...UTF8_TOOL_DEFAULTS, ...out, LANG: 'en_US.UTF-8', PYTHONIOENCODING: 'utf-8', ...extra };
}

/**
 * UTF-8 defaults for common CLI tools Claude runs (DB clients, Python), so Korean text is neither
 * garbled nor rejected. Applied to every terminal and oneshot; a value the user already set wins.
 * (The Windows console code page is handled in spawnClaudePty.)
 */
const UTF8_TOOL_DEFAULTS: Record<string, string> = {
  PYTHONUTF8: '1',              // Python: open()/stdio default to UTF-8 instead of cp949
  PGCLIENTENCODING: 'UTF8',     // PostgreSQL psql / libpq clients
  NLS_LANG: '.AL32UTF8',        // Oracle sqlplus / OCI clients
  LESSCHARSET: 'utf-8',         // less (git log, psql pager)
};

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
    env: childEnv(opts.env),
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
  // pid 0 = not started yet (or unknown): never pass it to taskkill / kill(-0)
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      // taskkill.exe needs no shell; shell:true only adds a cmd.exe hop and a DEP0190 warning
      const p = cpSpawn('taskkill', ['/F', '/T', '/PID', String(pid)], {
        stdio: 'ignore',
        windowsHide: true,
      });
      p.on('error', () => { /* best effort */ });
    } catch { /* best effort */ }
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try { process.kill(pid, 'SIGTERM'); } catch { /* already dead */ }
    }
  }
}

/**
 * Run by `node -e` inside the pty: set the console code page to UTF-8, then run argv[1..] in the same
 * console and exit with its code. The code page belongs to the console, so chcp here applies to claude
 * and everything it starts. Ctrl+C is ignored here (claude reads it as input in raw mode anyway).
 * No double quotes, so the command line stays simple.
 */
export const UTF8_CONSOLE_LAUNCHER = [
  "const cp = require('node:child_process');",
  "try { cp.spawnSync('chcp.com', ['65001'], { stdio: 'ignore' }); } catch {}",
  "process.on('SIGINT', () => {});",
  "const [bin, ...args] = process.argv.slice(1);",
  "const child = cp.spawn(bin, args, { stdio: 'inherit' });",
  "child.on('error', (e) => { console.error(String(e)); process.exit(1); });",
  "child.on('exit', (code) => process.exit(code ?? 1));",
].join(' ');

export function spawnClaudePty(
  args: string[],
  opts: { cwd: string; cols: number; rows: number; configBin?: string; env?: Record<string, string> },
): IPty {
  const resolved = findClaudeBin(opts.configBin ?? 'claude');
  let bin = resolved.bin;
  let finalArgs = [...resolved.args, ...args];
  // Windows: a new pseudo console starts in the OEM code page (CP949 on Korean Windows), and every
  // tool Claude runs (psql, sqlcmd, PowerShell, chcp...) inherits it, so Korean output reaches Claude
  // garbled. Start through a tiny launcher that switches this console to UTF-8 (65001) first.
  // A .cmd wrapper needs a shell (node refuses it otherwise), so that rare fallback keeps the direct spawn.
  if (process.platform === 'win32' && !resolved.needsShell) {
    finalArgs = ['-e', UTF8_CONSOLE_LAUNCHER, bin, ...finalArgs];
    bin = process.execPath;
  }

  return pty.spawn(bin, finalArgs, {
    name: 'xterm-256color',
    cols: opts.cols,
    rows: opts.rows,
    cwd: opts.cwd,
    env: ptyEnv(opts.env),
  });
}

/**
 * The pty is rendered by xterm.js, a full-color terminal. The server may have been launched from a
 * shell that disables color (NO_COLOR=1, TERM=dumb, an agent's sandbox) or describes another terminal
 * (TERM_PROGRAM=mintty); none of that applies to the pty, so drop it and describe xterm.js instead.
 */
const PTY_DROP_VARS = ['NO_COLOR', 'FORCE_COLOR', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION'];

export function ptyEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env = childEnv();
  for (const k of PTY_DROP_VARS) delete env[k];
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', ...extra };
}

export type { IPty } from 'node-pty';

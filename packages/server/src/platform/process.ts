/**
 * Generic child processes for dev servers (ARCHITECTURE 16).
 * Linux/macOS: `sh -c` in its own process group so the whole tree can be stopped.
 * Windows: cmd.exe with UTF-8 code page; stopped with taskkill /T.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { childEnv, killProcessTree } from './index.js';
import { IS_WIN } from './sysinfo.js';

export interface SpawnedProcess {
  child: ChildProcess;
  pid: number;
}

export function spawnProcess(command: string, opts: { cwd: string; env?: Record<string, string> }): SpawnedProcess {
  const env = { ...childEnv(), FORCE_COLOR: '0', ...opts.env };
  const child = IS_WIN
    ? spawn('cmd.exe', ['/d', '/s', '/c', `chcp 65001>nul & ${command}`], {
        cwd: opts.cwd, env, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn('sh', ['-c', command], { cwd: opts.cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return { child, pid: child.pid ?? 0 };
}

export function stopProcess(pid: number): Promise<void> {
  return killProcessTree(pid);
}

/** Is a process still alive? */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** How to call a build wrapper script that sits in the project folder. */
export function wrapperCommand(name: 'mvnw' | 'gradlew'): string {
  return IS_WIN ? `${name}.cmd`.replace('gradlew.cmd', 'gradlew.bat') : `./${name}`;
}

/** Decode one output line. Windows tools sometimes print in the ANSI code page (CP949) instead of UTF-8. */
const utf8 = new TextDecoder('utf-8', { fatal: true });
let legacy: TextDecoder | null = null;
export function decodeLine(buf: Buffer): string {
  try { return utf8.decode(buf); } catch { /* not UTF-8 */ }
  if (IS_WIN) {
    try { legacy ??= new TextDecoder('euc-kr'); return legacy.decode(buf); } catch { /* no ICU */ }
  }
  return buf.toString('latin1');
}

export interface RunFileResult { code: number; stdout: Buffer; stderr: string }

/**
 * Run an executable with an argument list (no shell), feed `input` on stdin, collect output.
 * Resolves with the exit code; rejects only when it cannot start or times out.
 */
export function runFile(file: string, args: string[], opts: { cwd: string; env?: Record<string, string>; input?: string; timeoutMs?: number; maxBytes?: number }): Promise<RunFileResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: opts.cwd, env: childEnv(opts.env ?? {}), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const max = opts.maxBytes ?? 32 * 1024 * 1024;
    let tooBig = false;
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* gone */ }
      reject(new Error(`${file} ${args[0] ?? ''} timed out`));
    }, opts.timeoutMs ?? 30_000);
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > max) { if (!tooBig) { tooBig = true; try { child.kill(); } catch { /* gone */ } } return; }
      out.push(d);
    });
    child.stderr.on('data', (d: Buffer) => { err.push(d); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (tooBig) { reject(Object.assign(new Error('output too large'), { tooLarge: true })); return; }
      resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf-8') });
    });
    child.stdin.on('error', () => { /* process exited early */ });
    child.stdin.end(opts.input ?? '');
  });
}

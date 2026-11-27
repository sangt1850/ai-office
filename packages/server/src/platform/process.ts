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

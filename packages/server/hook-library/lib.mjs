// Shared helpers for AI Office library hooks. No dependencies; runs on Windows/macOS/Linux.
import { spawnSync } from 'node:child_process';

/** Read the hook payload from stdin. Resolves {} on bad input. */
export function readInput() {
  return new Promise((resolve) => {
    let buf = '';
    const t = setTimeout(() => resolve({}), 5000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { buf += d; });
    process.stdin.on('error', () => { clearTimeout(t); resolve({}); });
    process.stdin.on('end', () => {
      clearTimeout(t);
      try { resolve(JSON.parse(buf)); } catch { resolve({}); }
    });
  });
}

/** Tell AI Office that a library hook acted (best effort, only inside AI Office). */
export async function report(id, detail) {
  const url = process.env.AIOFFICE_URL;
  const terminalId = process.env.AIOFFICE_TERMINAL_ID;
  if (!url || !terminalId) return;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    await fetch(`${url.replace(/\/$/, '')}/api/hooks/library`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ terminalId, projectId: process.env.AIOFFICE_PROJECT_ID, hookId: id, detail: String(detail).slice(0, 500) }),
      signal: ctrl.signal,
    }).catch(() => {});
    clearTimeout(t);
  } catch { /* ignore */ }
}

/** Block the action: exit code 2, reason on stderr (shown to Claude). */
export async function block(id, reason) {
  await report(id, reason);
  process.stderr.write(reason + '\n');
  process.exit(2);
}

export function allow() {
  process.exit(0);
}

/**
 * The command after `--` in argv (configured per project at install time).
 * Stored as `b64:<base64>` so shell quoting can never split or strip it.
 */
export function configuredCommand(argv = process.argv) {
  const i = argv.indexOf('--');
  if (i < 0) return '';
  const raw = argv.slice(i + 1).join(' ').trim();
  if (raw.startsWith('b64:')) {
    try { return Buffer.from(raw.slice(4), 'base64').toString('utf8'); } catch { return ''; }
  }
  return raw;
}

/** Run a shell command; returns {code, output}. */
export function run(cmd, cwd, timeoutMs = 120000) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.error && r.error.code === 'ETIMEDOUT') return { code: 124, output: output + '\n(timed out)' };
  return { code: r.status ?? 1, output };
}

export function tail(text, lines = 30) {
  const all = String(text).trimEnd().split(/\r?\n/);
  return all.slice(-lines).join('\n');
}

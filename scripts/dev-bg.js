#!/usr/bin/env node
// Start (or restart) the dev server (4000) and web (5173) in the background.
// - Stops processes from the previous run (pid file), then frees the ports as a fallback.
// - Runs detached with no console window; output goes to logs/dev-*.log.
// Exit code: 0 = ready/stopped, 2 = ports did not come up within the timeout.
// Usage: node scripts/dev-bg.js [--stop]

import { execSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logDir = path.join(root, 'logs');
const pidFile = path.join(logDir, 'dev.pids.json');
const isWin = process.platform === 'win32';
const PORTS = [4000, 5173];

mkdirSync(logDir, { recursive: true });

function killTree(pid) {
  try {
    if (isWin) execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore', windowsHide: true });
    else process.kill(-pid, 'SIGTERM');
  } catch {
    /* already gone */
  }
}

function stopPrevious() {
  if (existsSync(pidFile)) {
    try {
      const pids = JSON.parse(readFileSync(pidFile, 'utf-8'));
      for (const pid of Object.values(pids)) if (Number.isInteger(pid) && pid > 0) killTree(pid);
    } catch {
      /* corrupt pid file — ignore */
    }
    rmSync(pidFile, { force: true });
  }
  // Fallback: anything still listening on our ports (e.g. started by `pnpm dev`).
  execSync(`node scripts/kill-ports.js ${PORTS.join(' ')}`, { cwd: root, stdio: 'ignore', windowsHide: true });
}

function startDetached(name, command) {
  const out = openSync(path.join(logDir, `dev-${name}.log`), 'w');
  const child = spawn(command, {
    cwd: root,
    shell: true,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
  });
  child.unref();
  closeSync(out);
  return child.pid;
}

function canConnect(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: 'localhost' });
    sock.once('connect', () => (sock.destroy(), resolve(true)));
    sock.once('error', () => resolve(false));
  });
}

async function waitForPorts(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await Promise.all(PORTS.map(canConnect));
    if (ok.every(Boolean)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

stopPrevious();
if (process.argv.includes('--stop')) {
  console.log('[dev-bg] stopped');
  process.exit(0);
}

execSync('pnpm --filter shared build', { cwd: root, stdio: 'ignore', windowsHide: true });

const pids = {
  server: startDetached('server', 'pnpm --filter server dev'),
  web: startDetached('web', 'pnpm --filter web dev'),
};
writeFileSync(pidFile, JSON.stringify(pids));
console.log(`[dev-bg] started server(pid ${pids.server}) web(pid ${pids.web}) — logs: ${logDir}`);
process.exit((await waitForPorts(60_000)) ? 0 : 2);

#!/usr/bin/env node
// Kill processes listening on the given ports before dev server starts.
// Usage: node scripts/kill-ports.js 4000 5173

import { execSync } from 'node:child_process';

const ports = process.argv.slice(2).map(Number).filter(Boolean);
if (ports.length === 0) process.exit(0);

for (const port of ports) {
  try {
    if (process.platform === 'win32') {
      const out = execSync(`netstat -ano | findstr ":${port}" | findstr "LISTEN"`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
      const pids = new Set(
        out.split('\n').map(line => line.trim().split(/\s+/).pop()).filter(Boolean).filter(p => p !== '0')
      );
      for (const pid of pids) {
        try {
          execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' });
          console.log(`[kill-ports] port ${port} → killed PID ${pid}`);
        } catch { /* already dead */ }
      }
    } else {
      const out = execSync(`lsof -ti tcp:${port}`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
      const pids = out.trim().split('\n').filter(Boolean);
      for (const pid of pids) {
        try {
          process.kill(Number(pid), 'SIGTERM');
          console.log(`[kill-ports] port ${port} → killed PID ${pid}`);
        } catch { /* already dead */ }
      }
    }
  } catch {
    // No process on this port — fine
  }
}

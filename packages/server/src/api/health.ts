import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runDoctor } from '../doctor.js';

const startTime = Date.now();

export function registerHealthRoutes(app: FastifyInstance): void {
  app.get('/api/health', async () => {
    return {
      status: 'ok' as const,
      uptime: Math.floor((Date.now() - startTime) / 1000),
      startedAt: new Date(startTime).toISOString(),
      version: '0.0.1',
      nodeVersion: process.version,
      platform: process.platform,
    };
  });

  app.get('/api/doctor', async () => {
    const checks = await runDoctor();
    return {
      ok: checks.every(c => c.ok),
      checks,
    };
  });

  // Directory browser for project root path selection
  app.get('/api/fs/browse', async (req) => {
    const query = req.query as { dir?: string };
    const dir = query.dir?.trim();

    // No dir → return drives (Windows) or root entries
    if (!dir) {
      if (process.platform === 'win32') {
        // List available drives
        const drives: Array<{ name: string; path: string; type: 'drive' }> = [];
        for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
          const drivePath = `${letter}:\\`;
          try {
            fs.accessSync(drivePath, fs.constants.R_OK);
            drives.push({ name: `${letter}:`, path: drivePath, type: 'drive' });
          } catch { /* skip inaccessible */ }
        }
        return { current: '', entries: drives, home: os.homedir() };
      }
      // Unix: list root
      return listDir('/');
    }

    return listDir(dir);
  });
}

function listDir(dir: string) {
  const resolved = path.resolve(dir);
  const entries: Array<{ name: string; path: string; type: 'dir' | 'git' }> = [];

  try {
    const items = fs.readdirSync(resolved, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory()) continue;
      if (item.name.startsWith('.') && item.name !== '.git') continue;
      if (['node_modules', 'dist', 'build', '__pycache__', '.gradle', 'Pods'].includes(item.name)) continue;

      const fullPath = path.join(resolved, item.name);

      // Check if this dir contains .git (is a repo)
      if (item.name === '.git') continue; // skip .git itself
      const isGit = fs.existsSync(path.join(fullPath, '.git'));

      entries.push({
        name: item.name,
        path: fullPath.replace(/\\/g, '/'),
        type: isGit ? 'git' : 'dir',
      });
    }
  } catch { /* permission denied etc */ }

  entries.sort((a, b) => {
    if (a.type === 'git' && b.type !== 'git') return -1;
    if (a.type !== 'git' && b.type === 'git') return 1;
    return a.name.localeCompare(b.name);
  });

  return {
    current: resolved.replace(/\\/g, '/'),
    parent: path.dirname(resolved).replace(/\\/g, '/'),
    entries,
    home: os.homedir().replace(/\\/g, '/'),
  };
}

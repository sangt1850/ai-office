/**
 * Serve the built web UI (packages/web/dist) from the API server so a deployed
 * instance (e.g. a Linux mini PC) needs only one port. Dev keeps using Vite.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../config.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

export function resolveWebDir(): string | null {
  const configured = loadConfig().server.webDir;
  const dir = configured && configured.length > 0
    ? path.resolve(configured)
    : path.resolve(import.meta.dirname, '..', '..', '..', 'web', 'dist');
  return fs.existsSync(path.join(dir, 'index.html')) ? dir : null;
}

export function registerStaticRoutes(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    let urlPath: string;
    try { urlPath = decodeURIComponent(request.url.split('?')[0] ?? '/'); }
    catch { return reply.code(400).send({ error: 'Bad path' }); }
    if (request.method !== 'GET' || urlPath.startsWith('/api/') || urlPath === '/ws') {
      return reply.code(404).send({ error: 'Not found' });
    }
    const root = resolveWebDir();
    if (!root) return reply.code(404).send({ error: 'Web UI is not built (pnpm build)' });

    const target = path.resolve(root, '.' + urlPath);
    const inside = target === root || target.startsWith(root + path.sep);
    let file = inside && fs.existsSync(target) && fs.statSync(target).isFile() ? target : null;
    // SPA: unknown paths without an extension fall back to index.html
    if (!file && !path.extname(urlPath)) file = path.join(root, 'index.html');
    if (!file) return reply.code(404).send({ error: 'Not found' });

    const ext = path.extname(file).toLowerCase();
    reply.header('content-type', TYPES[ext] ?? 'application/octet-stream');
    // Hashed assets can be cached; index.html must always be fresh.
    reply.header('cache-control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    return reply.send(fs.createReadStream(file));
  });
}

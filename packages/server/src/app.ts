import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { loadConfig } from './config.js';
import { registerHealthRoutes } from './api/health.js';
import { registerWsRoutes } from './api/ws.js';
import { registerProjectRoutes } from './api/projects.js';
import { registerUnitRoutes } from './api/units.js';
import { registerTerminalRoutes } from './api/terminals.js';
import { registerAccountRoutes } from './api/accounts.js';
import { registerHookRoutes } from './api/hooks.js';
import { registerConfigRoutes } from './api/config.js';
import { registerHarnessRoutes } from './api/harness.js';
import { registerHookLibraryRoutes } from './api/hook-library.js';
import { registerRunsRoutes } from './api/runs.js';
import { registerRatchetRoutes } from './api/ratchet.js';
import { registerHealthLibraryRoutes } from './api/health-library.js';

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Build the Fastify app without listening (used by index.ts and tests). */
export async function buildApp(): Promise<FastifyInstance> {
  const config = loadConfig();
  const app = Fastify({
    logger: false,
    bodyLimit: 20 * 1024 * 1024,
    ajv: { customOptions: { coerceTypes: true } },
  });

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const str = (body as string).trim();
    if (!str) { done(null, undefined); return; }
    try { done(null, JSON.parse(str)); }
    catch (err) {
      const e = err as Error & { statusCode?: number };
      e.statusCode = 400;
      done(e, undefined);
    }
  });

  // Only the local web UI may call the API from a browser.
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) { cb(null, true); return; }
      cb(null, /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
    },
  });
  await app.register(websocket);

  app.addHook('onRequest', async (request, reply) => {
    const url = request.url;
    if (url === '/api/health' || url === '/api/doctor' || url === '/ws') return;
    if (!url.startsWith('/api/')) return;
    if (LOCAL.has(request.ip)) return;
    const token = request.headers['authorization']?.replace('Bearer ', '');
    if (token !== config.server.token) {
      reply.code(401).send({ error: 'Unauthorized' });
    }
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    const ct = reply.getHeader('content-type');
    if (typeof ct === 'string' && ct.includes('application/json') && !ct.includes('charset')) {
      reply.header('content-type', 'application/json; charset=utf-8');
    }
    return payload;
  });

  registerHealthRoutes(app);
  registerWsRoutes(app);
  registerProjectRoutes(app);
  registerUnitRoutes(app);
  registerTerminalRoutes(app);
  registerAccountRoutes(app);
  registerHookRoutes(app);
  registerConfigRoutes(app);
  registerHarnessRoutes(app);
  registerHookLibraryRoutes(app);
  registerRunsRoutes(app);
  registerRatchetRoutes(app);
  registerHealthLibraryRoutes(app);

  return app;
}

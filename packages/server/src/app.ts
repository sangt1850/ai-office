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
import { registerSkillStoreRoutes } from './api/skill-store.js';
import { registerHookLibraryRoutes } from './api/hook-library.js';
import { registerRunsRoutes } from './api/runs.js';
import { registerRatchetRoutes } from './api/ratchet.js';
import { registerHealthLibraryRoutes } from './api/health-library.js';
import { registerAuthRoutes } from './api/auth.js';
import { registerStaticRoutes } from './api/static.js';
import { registerOpsRoutes } from './api/ops.js';
import { registerDevServerRoutes } from './api/ops-devservers.js';
import { registerProbeGitRoutes } from './api/ops-probes-git.js';
import { registerGitBranchRoutes } from './api/ops-git-branch.js';
import { registerIssueRoutes } from './api/ops-issues.js';
import { registerDocRoutes } from './api/docs.js';
import { authorize, loopbackUiOrigin, originAllowed } from './core/auth.js';

/** Build the Fastify app without listening (used by index.ts and tests). */
export async function buildApp(): Promise<FastifyInstance> {
  loadConfig();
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

  // Only our own web UI (server port or the configured dev web port on loopback) may call the API cross-origin.
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) { cb(null, true); return; }
      cb(null, loopbackUiOrigin(origin));
    },
  });
  await app.register(websocket);

  // Access control (ARCHITECTURE 19): allowed IPs → local → session cookie / Bearer token.
  // The WebSocket carries terminal input, so it gets the same check plus an Origin check.
  app.addHook('onRequest', async (request, reply) => {
    const urlPath = request.url.split('?')[0] ?? '';
    const isWs = urlPath === '/ws';
    if (!isWs && !urlPath.startsWith('/api/')) return; // static web files
    if (isWs && !originAllowed(request.headers.origin, request.headers.host)) {
      reply.code(403).send({ error: 'Origin not allowed' });
      return reply;
    }
    const decision = authorize({ socketIp: request.socket.remoteAddress, headers: request.headers, path: urlPath });
    if (!decision.ok) {
      reply.code(decision.status).send({ error: decision.error });
      return reply;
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
  registerSkillStoreRoutes(app);
  registerHookLibraryRoutes(app);
  registerRunsRoutes(app);
  registerRatchetRoutes(app);
  registerHealthLibraryRoutes(app);
  registerAuthRoutes(app);
  registerOpsRoutes(app);
  registerDevServerRoutes(app);
  registerProbeGitRoutes(app);
  registerGitBranchRoutes(app);
  registerIssueRoutes(app);
  registerDocRoutes(app);
  registerStaticRoutes(app);

  return app;
}

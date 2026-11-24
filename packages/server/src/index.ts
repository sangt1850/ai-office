import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { loadConfig, getDataDir } from './config.js';
import { getDb, closeDb } from './db/index.js';
import { registerHealthRoutes } from './api/health.js';
import { registerWsRoutes } from './api/ws.js';
import { registerProjectRoutes } from './api/projects.js';
import { registerThreadRoutes } from './api/threads.js';
import { registerTaskRoutes } from './api/tasks.js';
import { registerUnitRoutes } from './api/units.js';
import { registerMcpRoutes } from './mcp/register.js';
import { sessionManager } from './claude/session-manager.js';
import { recoverTasks } from './core/recovery.js';

async function main() {
  const config = loadConfig();
  const dataDir = getDataDir();

  console.log(`[ai-office] dataDir: ${dataDir}`);
  console.log(`[ai-office] starting on ${config.server.host}:${config.server.port}`);

  // Initialize DB
  const db = getDb();
  console.log('[ai-office] database initialized');

  // Recover in-flight tasks from previous run
  try {
    await recoverTasks();
  } catch (err) {
    console.error('[ai-office] recovery error (non-fatal):', err);
  }

  const app = Fastify({
    logger: false,
    // Allow empty body with Content-Type: application/json (DELETE, POST without body)
    ajv: { customOptions: { coerceTypes: true } },
  });

  // Accept empty body for JSON content-type (browsers/clients may send it on DELETE/POST)
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const str = (body as string).trim();
    if (!str) { done(null, undefined); return; }
    try { done(null, JSON.parse(str)); }
    catch (err) { done(err as Error, undefined); }
  });

  await app.register(cors, { origin: true });
  await app.register(websocket);

  // Token auth for API routes
  // localhost(127.0.0.1) 접근은 인증 면제 (로컬 1인용 도구)
  app.addHook('onRequest', async (request, reply) => {
    const url = request.url;
    if (url === '/api/health' || url === '/api/doctor' || url === '/ws') return;
    if (!url.startsWith('/api/')) return;

    // Allow localhost without token
    const remoteAddr = request.ip;
    if (remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1') return;

    const token = request.headers['authorization']?.replace('Bearer ', '');
    if (token !== config.server.token) {
      reply.code(401).send({ error: 'Unauthorized' });
    }
  });

  // Ensure all JSON responses include charset=utf-8 for proper Korean rendering
  app.addHook('onSend', async (request, reply, payload) => {
    const ct = reply.getHeader('content-type');
    if (typeof ct === 'string' && ct.includes('application/json') && !ct.includes('charset')) {
      reply.header('content-type', 'application/json; charset=utf-8');
    }
    return payload;
  });

  registerHealthRoutes(app);
  registerWsRoutes(app);
  registerProjectRoutes(app);
  registerThreadRoutes(app);
  registerTaskRoutes(app);
  registerUnitRoutes(app);
  registerMcpRoutes(app);

  // Graceful shutdown
  const shutdown = async () => {
    console.log('[ai-office] shutting down...');
    await sessionManager.stopAll();
    closeDb();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.server.host, port: config.server.port });
  console.log(`[ai-office] server ready at http://${config.server.host}:${config.server.port}`);
}

main().catch((err) => {
  console.error('[ai-office] fatal:', err);
  process.exit(1);
});

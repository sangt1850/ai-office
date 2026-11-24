import type { FastifyInstance } from 'fastify';
import { runDoctor } from '../doctor.js';

const startTime = Date.now();

export function registerHealthRoutes(app: FastifyInstance): void {
  app.get('/api/health', async () => {
    return {
      status: 'ok' as const,
      uptime: Math.floor((Date.now() - startTime) / 1000),
      startedAt: new Date(startTime).toISOString(),
      version: '0.0.1',
    };
  });

  app.get('/api/doctor', async () => {
    const checks = runDoctor();
    return {
      ok: checks.every(c => c.ok),
      checks,
    };
  });
}

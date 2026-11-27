import type { FastifyInstance, FastifyReply } from 'fastify';
import { runsOverview, runDetail, toolDetail, harnessUsage } from '../core/runs-service.js';

function fail(reply: FastifyReply, err: unknown) {
  const status = (err as { status?: number }).status ?? 500;
  if (status === 500) console.error('[runs]', err);
  return reply.code(status).send({ error: (err as Error).message });
}

export function registerRunsRoutes(app: FastifyInstance): void {
  app.get('/api/projects/:id/runs', async (req, reply) => {
    const q = req.query as { days?: string };
    const days = Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 365);
    try { return await runsOverview((req.params as { id: string }).id, { days }); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/projects/:id/runs/:sid', async (req, reply) => {
    const { id, sid } = req.params as { id: string; sid: string };
    try { return await runDetail(id, sid); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/projects/:id/runs/:sid/tool/:tid', async (req, reply) => {
    const { id, sid, tid } = req.params as { id: string; sid: string; tid: string };
    try { return await toolDetail(id, sid, tid); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/projects/:id/usage', async (req, reply) => {
    try { return await harnessUsage((req.params as { id: string }).id); } catch (e) { return fail(reply, e); }
  });
}

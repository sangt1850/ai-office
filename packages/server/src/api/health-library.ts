import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { healthReport, ignore, proposeFinding, findConflicts, type Finding } from '../core/health.js';
import { openCounts } from '../core/ratchet.js';
import { eventBus } from '../event-bus.js';

function fail(reply: FastifyReply, err: unknown) {
  const status = (err as { status?: number }).status ?? 500;
  if (status === 500) console.error('[health]', err);
  return reply.code(status).send({ error: (err as Error).message });
}

export function registerHealthLibraryRoutes(app: FastifyInstance): void {
  /** findings from the last run (incl. conflicts found on demand) */
  const conflictCache = new Map<string, Finding[]>();

  app.get('/api/health/report', async (_req, reply) => {
    try {
      const findings = await healthReport();
      const conflicts = [...conflictCache.values()].flat();
      return [...findings, ...conflicts];
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/health/conflicts', async (req, reply) => {
    const b = z.object({ projectId: z.string() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'projectId is required' });
    try {
      const found = await findConflicts(b.data.projectId);
      conflictCache.set(b.data.projectId, found);
      return found;
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/health/ignore', async (req, reply) => {
    const b = z.object({ fingerprint: z.string().min(1).max(1000) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'fingerprint is required' });
    ignore(b.data.fingerprint);
    for (const [k, list] of conflictCache) conflictCache.set(k, list.filter((f) => f.fingerprint !== b.data.fingerprint));
    return { ok: true };
  });

  app.post('/api/health/propose', async (req, reply) => {
    const b = z.object({ fingerprint: z.string().min(1).max(1000) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'fingerprint is required' });
    try {
      const all = [...(await healthReport()), ...[...conflictCache.values()].flat()];
      const f = all.find((x) => x.fingerprint === b.data.fingerprint);
      if (!f) return reply.code(404).send({ error: 'Finding not found' });
      const c = proposeFinding(f);
      eventBus.emit('ws:broadcast', { type: 'ratchet.changed', counts: openCounts() });
      return c;
    } catch (e) { return fail(reply, e); }
  });
}

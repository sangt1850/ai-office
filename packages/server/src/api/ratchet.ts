import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  listCandidates, getCandidate, openCounts, scanProject, scanAll, draftFor, saveDraft, reject, markApplied, classifyWithModel, promote, proposeFromScene,
} from '../core/ratchet.js';
import { eventBus } from '../event-bus.js';

function fail(reply: FastifyReply, err: unknown) {
  const status = (err as { status?: number }).status ?? 500;
  if (status === 500) console.error('[ratchet]', err);
  return reply.code(status).send({ error: (err as Error).message });
}

const id = (req: { params: unknown }) => Number((req.params as { id: string }).id);
const changed = () => eventBus.emit('ws:broadcast', { type: 'ratchet.changed', counts: openCounts() });

export function registerRatchetRoutes(app: FastifyInstance): void {
  app.get('/api/ratchet', async (req, reply) => {
    const q = z.object({ projectId: z.string().optional(), status: z.enum(['open', 'applied', 'rejected', 'pattern']).optional() }).safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: 'Invalid query' });
    return listCandidates(q.data.projectId, q.data.status);
  });

  app.get('/api/ratchet/summary', async () => openCounts());

  app.post('/api/ratchet/scan', async (req, reply) => {
    const b = z.object({ projectId: z.string().optional(), days: z.number().int().min(1).max(90).default(7) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      const r = b.data.projectId ? await scanProject(b.data.projectId, b.data.days) : await scanAll(b.data.days);
      changed();
      return r;
    } catch (e) { return fail(reply, e); }
  });

  // "이 장면을 규칙으로": the user picked a moment in the run log
  app.post('/api/ratchet/manual', async (req, reply) => {
    const b = z.object({
      projectId: z.string().min(1),
      sessionId: z.string().min(1).max(200),
      at: z.string().max(60).nullable().default(null),
      text: z.string().min(1).max(5000),
      toolUseId: z.string().max(200).nullable().default(null),
      note: z.string().max(1000).nullable().default(null),
    }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      const c = proposeFromScene(b.data);
      changed();
      return c;
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ratchet/:id/promote', async (req, reply) => {
    try {
      const c = promote(id(req));
      changed();
      return c;
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/ratchet/:id', async (req, reply) => {
    try {
      const c = getCandidate(id(req));
      return { candidate: c, draft: draftFor(c) };
    } catch (e) { return fail(reply, e); }
  });

  app.patch('/api/ratchet/:id', async (req, reply) => {
    const b = z.object({ draft: z.string().max(500_000).nullable() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      const c = saveDraft(id(req), b.data.draft);
      return { candidate: c, draft: draftFor(c) };
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ratchet/:id/classify', async (req, reply) => {
    const b = z.object({ model: z.string().regex(/^[A-Za-z0-9._-]{1,60}$/).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      const c = await classifyWithModel(id(req), b.data.model);
      return { candidate: c, draft: draftFor(c) };
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ratchet/:id/reject', async (req, reply) => {
    const b = z.object({ reason: z.string().max(500).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      const c = reject(id(req), b.data.reason?.trim() || null);
      changed();
      return c;
    } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ratchet/:id/applied', async (req, reply) => {
    const b = z.object({ changeId: z.number().int().nullable().default(null) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      const c = markApplied(id(req), b.data.changeId);
      changed();
      return c;
    } catch (e) { return fail(reply, e); }
  });
}

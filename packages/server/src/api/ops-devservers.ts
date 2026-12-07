import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  ProfileInputSchema, clearOutput, createProfile, deleteProfile, listProfiles, output, restart, start, status, stop,
  suggestProfiles, updateProfile, getProfile, statusesWithExternal,
} from '../core/ops/devserver.js';
import { killPortProcess, listPorts } from '../core/ops/ports.js';

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { status?: number; data?: Record<string, unknown> };
  return reply.code(x.status ?? 500).send({ error: x.message, ...(x.data ?? {}) });
}

function withStatus(p: ReturnType<typeof listProfiles>[number]) {
  return { ...p, status: status(p.id) };
}

export function registerDevServerRoutes(app: FastifyInstance): void {
  app.get('/api/ops/devservers', async () => {
    const profiles = listProfiles();
    const statuses = await statusesWithExternal(profiles);
    return { profiles: profiles.map((p) => ({ ...p, status: statuses.get(p.id) ?? status(p.id) })) };
  });

  app.get('/api/ops/devservers/suggest', async (request, reply) => {
    const q = z.object({ projectId: z.string().min(1) }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'projectId required' });
    try { return { suggestions: suggestProfiles(q.data.projectId) }; } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ops/devservers', async (request, reply) => {
    const parsed = ProfileInputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ') });
    try { return reply.code(201).send(withStatus(createProfile(parsed.data))); } catch (e) { return fail(reply, e); }
  });

  app.put('/api/ops/devservers/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = ProfileInputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ') });
    try { return withStatus(updateProfile(id, parsed.data)); } catch (e) { return fail(reply, e); }
  });

  app.delete('/api/ops/devservers/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try { await deleteProfile(id); return reply.code(204).send(); } catch (e) { return fail(reply, e); }
  });

  for (const action of ['start', 'stop', 'restart'] as const) {
    app.post(`/api/ops/devservers/:id/${action}`, async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!getProfile(id)) return reply.code(404).send({ error: 'Profile not found' });
      try {
        const st = action === 'start' ? await start(id) : action === 'stop' ? await stop(id) : await restart(id);
        return { status: st };
      } catch (e) { return fail(reply, e); }
    });
  }

  app.get('/api/ops/devservers/:id/output', async (request, reply) => {
    const { id } = request.params as { id: string };
    const q = z.object({ after: z.coerce.number().int().min(0).default(0) }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'Invalid query' });
    return { ...output(id, q.data.after), status: status(id) };
  });
  app.delete('/api/ops/devservers/:id/output', async (request) => {
    clearOutput((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/ops/ports', async () => ({ ports: await listPorts() }));
  app.post('/api/ops/ports/kill', async (request, reply) => {
    const parsed = z.object({ port: z.number().int().min(1).max(65535), pid: z.number().int().min(1) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid body' });
    try { return await killPortProcess(parsed.data.port, parsed.data.pid); } catch (e) { return fail(reply, e); }
  });
}

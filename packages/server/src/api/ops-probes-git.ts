import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  ProbeInputSchema, checkNow, createProbe, deleteProbe, getProbe, listProbes, probeView, suggestProbes, updateProbe,
} from '../core/ops/probes.js';
import { allStatus, fetchRepo } from '../core/ops/git-status.js';

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { status?: number };
  return reply.code(x.status ?? 500).send({ error: x.message });
}

function issues(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ');
}

export function registerProbeGitRoutes(app: FastifyInstance): void {
  app.get('/api/ops/probes', async () => ({ probes: listProbes().map(probeView), suggestions: suggestProbes() }));

  app.post('/api/ops/probes', async (request, reply) => {
    const parsed = ProbeInputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: issues(parsed.error) });
    try { return reply.code(201).send(probeView(createProbe(parsed.data))); } catch (e) { return fail(reply, e); }
  });

  app.put('/api/ops/probes/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = ProbeInputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: issues(parsed.error) });
    try { return probeView(updateProbe(id, parsed.data)); } catch (e) { return fail(reply, e); }
  });

  app.delete('/api/ops/probes/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!getProbe(id)) return reply.code(404).send({ error: 'Probe not found' });
    deleteProbe(id);
    return reply.code(204).send();
  });

  app.post('/api/ops/probes/:id/check', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      await checkNow(id);
      return probeView(getProbe(id)!);
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/ops/git', async (request) => {
    const q = z.object({ refresh: z.string().optional() }).safeParse(request.query);
    const repos = await allStatus(q.success && q.data.refresh === '1');
    return { repos };
  });

  app.post('/api/ops/git/fetch', async (request, reply) => {
    const parsed = z.object({ path: z.string().min(1) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'path required' });
    try { return { repo: await fetchRepo(parsed.data.path) }; } catch (e) { return fail(reply, e); }
  });
}

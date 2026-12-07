import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  ProbeInputSchema, checkNow, createProbe, deleteProbe, getProbe, listProbes, probeView, suggestProbes, updateProbe,
} from '../core/ops/probes.js';
import { allStatus, fetchRepo } from '../core/ops/git-status.js';
import * as gitOps from '../core/ops/git-ops.js';

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { status?: number; code?: string };
  return reply.code(x.status ?? 500).send({ error: x.message, ...(typeof x.code === 'string' ? { code: x.code } : {}) });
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

  // --- Git work on one repository (user-pressed; see core/ops/git-ops.ts) ---
  const RepoQuery = z.object({ path: z.string().min(1) });

  app.get('/api/ops/git/changes', async (request, reply) => {
    const q = RepoQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'path required' });
    try { return await gitOps.changes(q.data.path); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/ops/git/file', async (request, reply) => {
    const q = RepoQuery.extend({ file: z.string().min(1), commit: z.string().optional() }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'path and file required' });
    try {
      return q.data.commit ? await gitOps.commitFile(q.data.path, q.data.commit, q.data.file) : await gitOps.workingFile(q.data.path, q.data.file);
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/ops/git/log', async (request, reply) => {
    const q = RepoQuery.extend({
      limit: z.coerce.number().int().min(1).max(500).default(100),
      skip: z.coerce.number().int().min(0).default(0),
      all: z.enum(['0', '1']).default('1'),
      ref: z.string().max(200).optional(),
      search: z.string().max(200).optional(),
      author: z.string().max(100).optional(),
    }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: issues(q.error) });
    try { return await gitOps.log(q.data.path, { limit: q.data.limit, skip: q.data.skip, all: q.data.all === '1', ref: q.data.ref || undefined, search: q.data.search || undefined, author: q.data.author || undefined }); } catch (e) { return fail(reply, e); }
  });

  app.get('/api/ops/git/commit', async (request, reply) => {
    const q = RepoQuery.extend({ hash: z.string().min(4).max(64) }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'path and hash required' });
    try { return await gitOps.commitDetail(q.data.path, q.data.hash); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ops/git/commit', async (request, reply) => {
    const b = RepoQuery.extend({
      files: z.array(z.string().min(1)).max(5000),
      message: z.string().min(1).max(20_000),
      push: z.boolean().default(false),
    }).safeParse(request.body);
    if (!b.success) return reply.code(400).send({ error: issues(b.error) });
    try { return await gitOps.commit(b.data.path, b.data); } catch (e) {
      const x = e as Error & { status?: number; result?: unknown };
      return reply.code(x.status ?? 500).send({ error: x.message, ...(x.result ? { result: x.result } : {}) });
    }
  });

  app.post('/api/ops/git/pull', async (request, reply) => {
    const b = RepoQuery.extend({
      remote: z.string().max(100).optional(),
      branch: z.string().max(200).optional(),
      mode: z.enum(['ff-only', 'merge', 'rebase']).default('ff-only'),
    }).safeParse(request.body);
    if (!b.success) return reply.code(400).send({ error: 'path required' });
    try { return await gitOps.pull(b.data.path, b.data); } catch (e) { return failResult(reply, e); }
  });

  app.post('/api/ops/git/push', async (request, reply) => {
    const b = RepoQuery.extend({
      setUpstream: z.boolean().default(false),
      remote: z.string().max(100).optional(),
      branch: z.string().max(200).optional(),
      force: z.boolean().default(false),
    }).safeParse(request.body);
    if (!b.success) return reply.code(400).send({ error: 'path required' });
    try { return await gitOps.push(b.data.path, b.data); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ops/git/operation', async (request, reply) => {
    const b = RepoQuery.extend({ action: z.enum(['abort', 'continue']) }).safeParse(request.body);
    if (!b.success) return reply.code(400).send({ error: 'path and action required' });
    try { return await gitOps.operation(b.data.path, b.data.action); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/ops/git/resolve', async (request, reply) => {
    const b = RepoQuery.extend({ file: z.string().min(1), side: z.enum(['ours', 'theirs', 'mark']) }).safeParse(request.body);
    if (!b.success) return reply.code(400).send({ error: 'path, file and side required' });
    try { return await gitOps.resolve(b.data.path, b.data.file, b.data.side); } catch (e) { return fail(reply, e); }
  });
}

function failResult(reply: FastifyReply, e: unknown) {
  const x = e as Error & { status?: number; code?: string; result?: unknown };
  return reply.code(x.status ?? 500).send({ error: x.message, ...(typeof x.code === 'string' ? { code: x.code } : {}), ...(x.result ? { result: x.result } : {}) });
}

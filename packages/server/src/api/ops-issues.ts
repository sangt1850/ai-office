import type { FastifyInstance, FastifyReply } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getIssue, hourlyCounts, issueEvents, listIssues, setStatus, summaryByProject } from '../core/ops/issues/store.js';
import { SourceInputSchema, addSource, deleteSource, listSources, suggestSources, updateSource } from '../core/ops/issues/tailer.js';
import { buildPreview, clearIssueThread, issueAssistTurn, issueThread, prepareTerminalPrompt } from '../core/ops/issues/assist.js';
import { terminalService } from '../core/terminal-service.js';

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { status?: number };
  return reply.code(x.status ?? 500).send({ error: x.message });
}

const IdParam = z.object({ id: z.coerce.number().int().positive() });

export function registerIssueRoutes(app: FastifyInstance): void {
  // ── log sources ──
  app.get('/api/ops/log-sources', async (request) => {
    const q = z.object({ projectId: z.string().optional() }).safeParse(request.query);
    return { sources: listSources(q.success ? q.data.projectId : undefined) };
  });
  app.get('/api/ops/log-sources/suggest', async (request, reply) => {
    const q = z.object({ projectId: z.string().min(1) }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'projectId required' });
    try { return { suggestions: suggestSources(q.data.projectId) }; } catch (e) { return fail(reply, e); }
  });
  app.post('/api/ops/log-sources', async (request, reply) => {
    const parsed = SourceInputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid body' });
    try { return reply.code(201).send(addSource(parsed.data)); } catch (e) { return fail(reply, e); }
  });
  app.patch('/api/ops/log-sources/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = z.object({ enabled: z.boolean().optional(), kind: z.enum(['error', 'app', 'jdbc']).optional() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid body' });
    try { return updateSource(id, parsed.data); } catch (e) { return fail(reply, e); }
  });
  app.delete('/api/ops/log-sources/:id', async (request, reply) => {
    deleteSource((request.params as { id: string }).id);
    return reply.code(204).send();
  });

  // ── issues ──
  app.get('/api/ops/issues/summary', async () => ({ byProject: summaryByProject() }));
  app.get('/api/ops/issues', async (request, reply) => {
    const q = z.object({
      projectId: z.string().optional(),
      kind: z.enum(['app', 'sql', 'startup', 'other']).optional(),
      status: z.enum(['open', 'resolved', 'ignored']).optional(),
      q: z.string().max(200).optional(),
    }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'Invalid query' });
    return { issues: listIssues(q.data) };
  });
  app.get('/api/ops/issues/:id', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    if (!p.success) return reply.code(400).send({ error: 'Invalid id' });
    const issue = getIssue(p.data.id);
    if (!issue) return reply.code(404).send({ error: 'Issue not found' });
    return { issue, events: issueEvents(issue.id), hourly: hourlyCounts(issue.id) };
  });
  app.patch('/api/ops/issues/:id', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    const b = z.object({ status: z.enum(['open', 'resolved', 'ignored']) }).safeParse(request.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: 'Invalid request' });
    const issue = setStatus(p.data.id, b.data.status);
    return issue ? { issue } : reply.code(404).send({ error: 'Issue not found' });
  });

  // ── Claude ──
  app.post('/api/ops/issues/:id/preview', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    const b = z.object({ maskLiterals: z.boolean().default(true) }).safeParse(request.body ?? {});
    if (!p.success || !b.success) return reply.code(400).send({ error: 'Invalid request' });
    try { return buildPreview(p.data.id, b.data); } catch (e) { return fail(reply, e); }
  });
  app.get('/api/ops/issues/:id/assist', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    if (!p.success) return reply.code(400).send({ error: 'Invalid id' });
    return { messages: issueThread(p.data.id) };
  });
  app.delete('/api/ops/issues/:id/assist', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    if (!p.success) return reply.code(400).send({ error: 'Invalid id' });
    clearIssueThread(p.data.id);
    return { ok: true };
  });
  app.post('/api/ops/issues/:id/assist', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    const b = z.object({
      message: z.string().trim().min(1).max(4000),
      model: z.enum(['haiku', 'sonnet']).optional(),
      maskLiterals: z.boolean().default(true),
      readDirs: z.array(z.string()).max(10).optional(),
    }).safeParse(request.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: 'Invalid request' });
    let readDirs: string[] | undefined;
    if (b.data.readDirs) {
      readDirs = [];
      for (const d of b.data.readDirs) {
        if (!path.isAbsolute(d) || !fs.existsSync(d) || !fs.statSync(d).isDirectory()) return reply.code(400).send({ error: `폴더가 아닙니다: ${d}` });
        readDirs.push(fs.realpathSync.native(d));
      }
    }
    try { return await issueAssistTurn(p.data.id, { ...b.data, readDirs }); } catch (e) { return fail(reply, e); }
  });
  app.post('/api/ops/issues/:id/terminal', async (request, reply) => {
    const p = IdParam.safeParse(request.params);
    const b = z.object({ maskLiterals: z.boolean().default(true), open: z.boolean().default(true) }).safeParse(request.body ?? {});
    if (!p.success || !b.success) return reply.code(400).send({ error: 'Invalid request' });
    try {
      const prep = prepareTerminalPrompt(p.data.id, { maskLiterals: b.data.maskLiterals });
      if (!b.data.open) return { ...prep, terminal: null };
      const issue = getIssue(p.data.id)!;
      const terminal = terminalService.create(issue.projectId, { cols: 120, rows: 30, initialPrompt: prep.prompt });
      return { ...prep, terminal, projectId: issue.projectId };
    } catch (e) { return fail(reply, e); }
  });
}

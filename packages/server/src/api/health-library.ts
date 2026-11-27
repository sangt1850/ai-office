import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { healthReport, ignore, proposeFinding, findConflicts, type Finding } from '../core/health.js';
import { listLibrary, saveItem, deleteItem, previewCopy, type LibraryKind } from '../core/library.js';
import { contextFor, readFile } from '../core/harness/service.js';
import { openCounts } from '../core/ratchet.js';
import { eventBus } from '../event-bus.js';

function fail(reply: FastifyReply, err: unknown) {
  const status = (err as { status?: number }).status ?? 500;
  if (status === 500) console.error('[health]', err);
  return reply.code(status).send({ error: (err as Error).message });
}

const Kind = z.enum(['skill', 'rule']);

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

  app.get('/api/library', async () => listLibrary());

  app.post('/api/library', async (req, reply) => {
    const b = z.object({
      kind: Kind,
      name: z.string(),
      text: z.string().max(200_000).optional(),
      fromKey: z.string().optional(),
      projectId: z.string().optional(),
      overwrite: z.boolean().default(false),
    }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      let text = b.data.text;
      if (b.data.fromKey) text = readFile(contextFor({ projectId: b.data.projectId }), b.data.fromKey).text;
      if (text === undefined) return reply.code(400).send({ error: 'text or fromKey is required' });
      return reply.code(201).send(saveItem(b.data.kind as LibraryKind, b.data.name, text, b.data.overwrite));
    } catch (e) { return fail(reply, e); }
  });

  app.delete('/api/library/:kind/:name', async (req, reply) => {
    const { kind, name } = req.params as { kind: string; name: string };
    const k = Kind.safeParse(kind);
    if (!k.success) return reply.code(400).send({ error: 'Unknown kind' });
    try { deleteItem(k.data, name); return reply.code(204).send(); } catch (e) { return fail(reply, e); }
  });

  app.post('/api/library/:kind/:name/preview', async (req, reply) => {
    const { kind, name } = req.params as { kind: string; name: string };
    const k = Kind.safeParse(kind);
    const b = z.object({ projectId: z.string() }).safeParse(req.body ?? {});
    if (!k.success || !b.success) return reply.code(400).send({ error: 'Invalid request' });
    try { return previewCopy(k.data, name, b.data.projectId); } catch (e) { return fail(reply, e); }
  });
}

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getProject } from '../core/project-service.js';
import { libraryStatus, previewLibraryToggle, recordLibraryFire, CATALOG, type LibraryHookId } from '../core/hook-library.js';
import { buildPlan } from '../core/bootstrap.js';
import { eventBus } from '../event-bus.js';

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const HookId = z.enum(CATALOG.map((h) => h.id) as [LibraryHookId, ...LibraryHookId[]]);

export function registerHookLibraryRoutes(app: FastifyInstance): void {
  app.get('/api/projects/:id/hook-library', async (req, reply) => {
    const p = getProject((req.params as { id: string }).id);
    if (!p) return reply.code(404).send({ error: 'Project not found' });
    return libraryStatus(p.id, p.rootPath);
  });

  app.post('/api/projects/:id/hook-library/:hookId/preview', async (req, reply) => {
    const { id, hookId } = req.params as { id: string; hookId: string };
    const p = getProject(id);
    if (!p) return reply.code(404).send({ error: 'Project not found' });
    const hid = HookId.safeParse(hookId);
    if (!hid.success) return reply.code(404).send({ error: 'Unknown hook' });
    const b = z.object({ enabled: z.boolean(), command: z.string().max(500).optional(), exts: z.string().max(100).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid body' });
    try {
      return previewLibraryToggle(p.rootPath, hid.data, b.data.enabled, b.data);
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
  });

  /** Library hook scripts report when they block or fail a check. */
  app.post('/api/hooks/library', async (req, reply) => {
    if (!LOCAL.has(req.ip)) return reply.code(403).send({ error: 'localhost only' });
    const b = z.object({ terminalId: z.string().min(1), projectId: z.string().optional(), hookId: HookId, detail: z.string().max(1000).default('') }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Invalid report' });
    recordLibraryFire(b.data.projectId ?? null, b.data.terminalId, b.data.hookId, b.data.detail);
    eventBus.emit('ws:broadcast', { type: 'hook.fired', projectId: b.data.projectId ?? null, hookId: b.data.hookId, detail: b.data.detail });
    return { ok: true };
  });

  app.get('/api/projects/:id/bootstrap', async (req, reply) => {
    const p = getProject((req.params as { id: string }).id);
    if (!p) return reply.code(404).send({ error: 'Project not found' });
    return buildPlan(p.id);
  });
}
